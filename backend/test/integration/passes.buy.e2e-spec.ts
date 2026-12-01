import { randomUUID } from 'node:crypto';
import { SeatEventsService } from '../../src/seating/seat-events.service';
import { asAdmin, type Client } from '../setup/authed-request';
import { HOLDER, customer, orderWithTickets, sellSeats } from '../setup/fixtures';
import { resetDb } from '../setup/reset-db';
import { passHoldFor, seasonWithSoldPass, type SeasonFixture } from '../setup/season-fixtures';
import { createTestApp, TestContext } from '../setup/test-app';
import { subFor } from '../setup/tokens';

/**
 * Spec 042 FR-011 to FR-015, FR-017 (research R2, R6, R10, R12): buying a pass in one transaction,
 * one order and ticket per event not cancelled, priced by the exact split; the name rule before
 * any lock; the pass hold required for a seat (`RESERVATION_REQUIRED`, `expired`); the `requestId`
 * replay before every other rule; general admission by ticket type name with each event's
 * capacity; both limits; the Season's state; the caller's orders and passes.
 */
describe('buying a pass (042 FR-011 to FR-017)', () => {
  let ctx: TestContext;
  let f: SeasonFixture;
  let c2: Client;
  let c3: Client;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    f = await seasonWithSoldPass(ctx, { sold: false });
    c2 = await customer(ctx, 2);
    c3 = await customer(ctx, 3);
  });
  afterEach(() => jest.restoreAllMocks());

  const choice = (row: number, seat: number, fx: SeasonFixture = f) => ({
    sectionId: fx.layout!.sections['101'],
    row,
    seat,
  });
  const hold = (c: Client, row: number, seat: number, fx: SeasonFixture = f) =>
    c.post(`/seasons/${fx.seasonId}/pass-hold`).send({ seat: choice(row, seat, fx) });
  const buy = (c: Client, body: Record<string, unknown> = {}, id = f.seasonId) =>
    c.post(`/seasons/${id}/passes`).send({ holderName: HOLDER, ...body });
  const cancelEvent = (id: string) => asAdmin(ctx).post(`/events/${id}/cancel`).expect(200);

  describe('seated', () => {
    it('writes the pass, one order and ticket per event priced by the split, and ends the hold BOUGHT', async () => {
      const held = (await hold(c2, 2, 3).expect(201)).body;
      const publish = jest.spyOn(ctx.app.get(SeatEventsService), 'publish');
      const requestId = randomUUID();
      const res = await buy(c2, { requestId }).expect(201);
      const pass = res.body;
      expect(pass).toMatchObject({
        seasonId: f.seasonId,
        seasonName: expect.stringMatching(/^Fixture Season \d+$/),
        holderName: HOLDER,
        seat: { section: '101', row: 2, seat: 3, rowLabel: '2', seatLabel: '3' },
        levelName: 'Lower',
        tierName: null,
        totalPrice: '100.00',
        status: 'ACTIVE',
        refundedAt: null,
      });
      expect(pass.orders.map((o: { eventId: string }) => o.eventId)).toEqual(f.eventIds);
      expect(pass.orders.map((o: { totalPrice: string }) => o.totalPrice)).toEqual([
        '33.34',
        '33.33',
        '33.33',
      ]);
      for (const o of pass.orders) {
        expect(o).toMatchObject({
          quantity: 1,
          unitPrice: o.totalPrice,
          holderName: HOLDER,
          tierId: null,
          status: 'CONFIRMED',
          seasonPass: { id: pass.id, seasonId: f.seasonId, seasonName: pass.seasonName },
        });
        expect(o.tickets).toHaveLength(1);
        expect(o.tickets[0]).toMatchObject({
          status: 'VALID',
          price: o.totalPrice,
          levelName: 'Lower',
          seat: { section: '101', row: 2, seat: 3, rowLabel: '2', seatLabel: '3' },
        });
      }
      const rows = await ctx.prisma.order.findMany({ where: { seasonPassId: pass.id } });
      expect(rows).toHaveLength(3);
      expect(rows.every((o) => o.requestId === null)).toBe(true);
      const stored = await ctx.prisma.seasonPass.findUniqueOrThrow({ where: { id: pass.id } });
      expect(stored).toMatchObject({
        requestId,
        seatId: f.layout!.seat('101', 2, 3),
        levelId: f.layout!.levels.Lower,
        customerSub: subFor('customer2'),
      });

      const passHold = await ctx.prisma.seasonPassHold.findUniqueOrThrow({
        where: { id: held.id },
        include: { reservations: { include: { holds: true } } },
      });
      expect(passHold.endedAt).not.toBeNull();
      expect(passHold.reservations.flatMap((r) => r.holds).map((h) => h.endReason)).toEqual([
        'BOUGHT',
        'BOUGHT',
        'BOUGHT',
      ]);
      await c2.get(`/seasons/${f.seasonId}/pass-hold`).expect(404);

      const byEvent = new Map(publish.mock.calls.map(([eventId, changes]) => [eventId, changes]));
      for (const eventId of f.eventIds) {
        expect(byEvent.get(eventId)?.changes).toEqual([
          expect.objectContaining({ row: 2, seat: 3, state: 'sold', from: 'reserved' }),
        ]);
      }
      const section = await c3
        .get(`/seasons/${f.seasonId}/venue-map/sections/${f.layout!.sections['101']}`)
        .expect(200);
      expect(section.body.rows[1].seats[2].state).toBe('sold');
    });

    it('sells no order for a cancelled event, and splits over the rest', async () => {
      await cancelEvent(f.eventIds[1]);
      await hold(c2, 1, 1).expect(201);
      const pass = (await buy(c2).expect(201)).body;
      expect(pass.orders.map((o: { eventId: string }) => o.eventId)).toEqual([
        f.eventIds[0],
        f.eventIds[2],
      ]);
      expect(pass.orders.map((o: { totalPrice: string }) => o.totalPrice)).toEqual([
        '50.00',
        '50.00',
      ]);
    });

    it('refuses an invalid name before any lock or rule (400 HOLDER_NAME_INVALID)', async () => {
      for (const [holderName, reason] of [
        ['', 'MISSING'],
        ['   ', 'MISSING'],
        ['x'.repeat(101), 'TOO_LONG'],
      ] as const) {
        const res = await buy(c2, { holderName }).expect(400);
        expect(res.body.error).toMatchObject({ code: 'HOLDER_NAME_INVALID', details: { reason } });
      }
      const missing = await c2.post(`/seasons/${f.seasonId}/passes`).send({}).expect(400);
      expect(missing.body.error.code).toBe('HOLDER_NAME_INVALID');
      // Before the Season is even looked up.
      await buy(c2, { holderName: '' }, randomUUID()).expect(400);
      expect(await ctx.prisma.seasonPass.count()).toBe(0);
    });

    it('is 409 RESERVATION_REQUIRED without a live pass hold, saying whether it ran out', async () => {
      const none = await buy(c2).expect(409);
      expect(none.body.error).toEqual({
        code: 'RESERVATION_REQUIRED',
        message: expect.any(String),
        details: { expired: false },
      });

      await passHoldFor(
        ctx,
        f,
        'customer2',
        { section: '101', row: 1, seat: 1 },
        { secondsAgo: 400 },
      );
      const ran = await buy(c2).expect(409);
      expect(ran.body.error).toMatchObject({
        code: 'RESERVATION_REQUIRED',
        details: { expired: true },
      });
      expect(ran.body.error.message).toBe(
        'Your seat hold for this pass ran out. Pick a seat again to buy the pass.',
      );

      // Ended by an admin's change (as cancelEvent or updateSeason end it).
      const p = await passHoldFor(ctx, f, 'customer3', { section: '101', row: 1, seat: 2 });
      await ctx.prisma.$executeRaw`
        UPDATE "SeatHold" SET "releasedAt" = now(), "endReason" = 'CLOSED'
        WHERE "id" = ANY(${p.holdIds}::uuid[])`;
      await ctx.prisma.$executeRaw`
        UPDATE "SeatReservation" SET "endedAt" = greatest(now(), "createdAt")
        WHERE "passHoldId" = ${p.passHoldId}::uuid`;
      await ctx.prisma.$executeRaw`
        UPDATE "SeasonPassHold" SET "endedAt" = greatest(now(), "createdAt")
        WHERE "id" = ${p.passHoldId}::uuid`;
      const ended = await buy(c3).expect(409);
      expect(ended.body.error).toMatchObject({
        code: 'RESERVATION_REQUIRED',
        details: { expired: false },
      });
      expect(await ctx.prisma.seasonPass.count()).toBe(0);
    });

    it('returns the same pass for a repeated requestId (200), also after the sales end and an event cancel', async () => {
      await hold(c2, 3, 1).expect(201);
      const requestId = randomUUID();
      const first = (await buy(c2, { requestId }).expect(201)).body;
      const again = await buy(c2, { requestId }).expect(200);
      expect(again.body.id).toBe(first.id);

      await ctx.prisma.season.update({
        where: { id: f.seasonId },
        data: { salesEndAt: new Date(Date.now() - 60_000) },
      });
      expect((await buy(c2, { requestId }).expect(200)).body.id).toBe(first.id);
      await cancelEvent(f.eventIds[2]);
      const after = (await buy(c2, { requestId }).expect(200)).body;
      expect(after.id).toBe(first.id);
      expect(after.orders[2].status).toBe('REFUNDED');
      expect(await ctx.prisma.seasonPass.count()).toBe(1);
    });

    it('refuses the requestId used for another Season, ticket type or name (409 REQUEST_ID_REUSED)', async () => {
      await hold(c2, 3, 2).expect(201);
      const requestId = randomUUID();
      await buy(c2, { requestId }).expect(201);
      const name = await buy(c2, { requestId, holderName: 'Someone Else' }).expect(409);
      expect(name.body.error.code).toBe('REQUEST_ID_REUSED');
      expect((await buy(c2, { requestId, tierName: 'General' }).expect(409)).body.error.code).toBe(
        'REQUEST_ID_REUSED',
      );
      const other = await seasonWithSoldPass(ctx, { sold: false });
      await hold(c2, 1, 1, other).expect(201);
      const res = await buy(c2, { requestId }, other.seasonId).expect(409);
      expect(res.body.error.code).toBe('REQUEST_ID_REUSED');
    });

    it('is 400 with a tierName for a seated Season', async () => {
      await hold(c2, 1, 1).expect(201);
      await buy(c2, { tierName: 'General' }).expect(400);
    });

    it("checks each event's 016 limit at buy, naming the event", async () => {
      await hold(c2, 1, 1).expect(201);
      await ctx.prisma.event.update({
        where: { id: f.eventIds[2] },
        data: { maxTicketsPerCustomer: 1 },
      });
      await sellSeats(
        ctx,
        f.eventIds[2],
        f.layout!,
        [{ section: '101', row: 3, seat: 4, levelName: 'Lower', price: '40.00' }],
        { customer: 2 },
      );
      const res = await buy(c2).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'TICKET_LIMIT_REACHED',
        details: { eventId: f.eventIds[2], limit: 1, held: 1, remaining: 0, requested: 1 },
      });
    });

    it('is 409 SEASON_NOT_ON_SALE for a cancelled Season and SEASON_SALES_CLOSED past its sales end', async () => {
      await hold(c2, 1, 1).expect(201);
      await ctx.prisma.season.update({
        where: { id: f.seasonId },
        data: { salesEndAt: new Date(Date.now() - 60_000) },
      });
      expect((await buy(c2).expect(409)).body.error.code).toBe('SEASON_SALES_CLOSED');
      await asAdmin(ctx).post(`/seasons/${f.seasonId}/cancel`).expect(200);
      expect((await buy(c2).expect(409)).body.error.code).toBe('SEASON_NOT_ON_SALE');
      const draft = await seasonWithSoldPass(ctx, { status: 'DRAFT' });
      await buy(c2, {}, draft.seasonId).expect(404);
    });
  });

  describe('general admission', () => {
    let ga: SeasonFixture;
    beforeEach(async () => {
      ga = await seasonWithSoldPass(ctx, { kind: 'ga', sold: false });
    });
    const buyGa = (c: Client, body: Record<string, unknown> = {}) =>
      buy(c, { tierName: 'general', ...body }, ga.seasonId);

    it('buys one ticket of the named type per event, the name matched ignoring case', async () => {
      const pass = (await buyGa(c2).expect(201)).body;
      expect(pass).toMatchObject({
        seat: null,
        levelName: null,
        tierName: 'General',
        totalPrice: '100.00',
      });
      expect(pass.orders.map((o: { tierId: string }) => o.tierId)).toEqual(ga.tierIds);
      expect(pass.orders.map((o: { tierName: string }) => o.tierName)).toEqual([
        'General',
        'General',
        'General',
      ]);
      for (const o of pass.orders) expect(o.tickets[0].seat).toBeNull();
    });

    it('is SOLD_OUT naming the event when one is full, and nothing is bought', async () => {
      // Its 50 places sold (orders hold at most 10 tickets).
      for (let i = 0; i < 5; i++) await orderWithTickets(ctx, ga.eventIds[1], { quantity: 10 });
      const res = await buyGa(c2).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'SOLD_OUT',
        details: { eventId: ga.eventIds[1], available: 0, requested: 1 },
      });
      expect(res.body.error.message).toContain('Season show 2');
      expect(await ctx.prisma.seasonPass.count()).toBe(0);
    });

    it('is 400 for a name the Season does not price, or no name', async () => {
      await buyGa(c2, { tierName: 'VIP' }).expect(400);
      await buy(c2, {}, ga.seasonId).expect(400);
    });

    it('caps active passes per customer at buy (409 PASS_LIMIT_REACHED)', async () => {
      await ctx.prisma.season.update({
        where: { id: ga.seasonId },
        data: { maxPassesPerCustomer: 1 },
      });
      await buyGa(c2).expect(201);
      const res = await buyGa(c2).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'PASS_LIMIT_REACHED',
        details: { limit: 1, held: 1 },
      });
    });
  });

  describe("the caller's orders and passes", () => {
    it('shows each pass order with its seasonPass in GET /me/orders', async () => {
      await hold(c2, 1, 4).expect(201);
      const pass = (await buy(c2).expect(201)).body;
      const orders = (await c2.get('/me/orders').expect(200)).body as {
        seasonPass: { id: string; seasonName: string } | null;
      }[];
      expect(orders).toHaveLength(3);
      expect(orders.every((o) => o.seasonPass?.id === pass.id)).toBe(true);
      expect(orders[0].seasonPass?.seasonName).toBe(pass.seasonName);
    });

    it("lists the caller's passes newest first with their orders, refunded ones included", async () => {
      const ga = await seasonWithSoldPass(ctx, { kind: 'ga', sold: false });
      await hold(c2, 2, 2).expect(201);
      const seated = (await buy(c2).expect(201)).body;
      const general = (await buy(c2, { tierName: 'General' }, ga.seasonId).expect(201)).body;
      await asAdmin(ctx).post(`/seasons/${f.seasonId}/cancel`).expect(200);
      // Another customer's pass is not listed.
      await buy(c3, { tierName: 'General' }, ga.seasonId).expect(201);

      const list = (await c2.get('/me/passes').expect(200)).body;
      expect(list.map((p: { id: string }) => p.id)).toEqual([general.id, seated.id]);
      expect(list[1]).toMatchObject({ status: 'REFUNDED', refundedAt: expect.any(String) });
      expect(list[1].orders).toHaveLength(3);
      expect(list[1].orders[0].tickets).toHaveLength(1);
      expect((await c3.get('/me/passes').expect(200)).body).toHaveLength(1);
      await asAdmin(ctx).get('/me/passes').expect(403);
    });
  });
});
