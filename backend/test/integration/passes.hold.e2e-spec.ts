import { randomUUID } from 'node:crypto';
import { SeatEventsService } from '../../src/seating/seat-events.service';
import { asAdmin, type Client } from '../setup/authed-request';
import { customer, holdSeats, sellSeats } from '../setup/fixtures';
import { resetDb } from '../setup/reset-db';
import { passHoldFor, seasonWithSoldPass, type SeasonFixture } from '../setup/season-fixtures';
import { createTestApp, TestContext } from '../setup/test-app';
import { subFor } from '../setup/tokens';

/**
 * Spec 042 FR-006 to FR-010, FR-014, FR-015 (research R2–R6): holding one seat at every event of a
 * Season, all or nothing, under one 5-minute timer; replacing it; returning it unchanged on a
 * retry; reading and releasing it; the caller's stale pass hold never blocking a new one; the
 * Season's state, the sales end and both per-customer limits; seat changes published per event.
 */
describe('the pass hold (042 FR-006 to FR-010)', () => {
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
    f = await seasonWithSoldPass(ctx, { levels: 2, sold: false });
    c2 = await customer(ctx, 2);
    c3 = await customer(ctx, 3);
  });
  afterEach(() => jest.restoreAllMocks());

  const choice = (section: string, row: number, seat: number) => ({
    sectionId: f.layout!.sections[section],
    row,
    seat,
  });
  const hold = (c: Client, section: string, row: number, seat: number, id = f.seasonId) =>
    c.post(`/seasons/${id}/pass-hold`).send({ seat: choice(section, row, seat) });
  const mine = (c: Client, id = f.seasonId) => c.get(`/seasons/${id}/pass-hold`);
  const release = (c: Client, id = f.seasonId) => c.post(`/seasons/${id}/pass-hold/release`);
  const nothingHeld = async () => {
    expect(await ctx.prisma.seasonPassHold.count({ where: { endedAt: null } })).toBe(0);
    expect(
      await ctx.prisma.seatReservation.count({
        where: { passHoldId: { not: null }, endedAt: null },
      }),
    ).toBe(0);
  };
  const cancelEvent = (id: string) => asAdmin(ctx).post(`/events/${id}/cancel`).expect(200);

  describe('holding', () => {
    it('holds the seat at every event under one timer, and answers the PassHold', async () => {
      const res = await hold(c2, '201', 1, 2).expect(201);
      expect(res.body).toMatchObject({
        seasonId: f.seasonId,
        seat: { section: '201', row: 1, seat: 2, rowLabel: '1', seatLabel: '2' },
        levelName: 'Upper',
        price: '60.00',
        eventIds: f.eventIds,
      });
      expect(res.body.secondsLeft).toBeGreaterThan(290);
      expect(new Date(res.body.expiresAt).getTime() - new Date(res.body.createdAt).getTime()).toBe(
        300_000,
      );
      const reservations = await ctx.prisma.seatReservation.findMany({
        where: { passHoldId: res.body.id },
        include: { holds: true },
      });
      expect(reservations.map((r) => r.eventId).sort()).toEqual([...f.eventIds].sort());
      for (const r of reservations) {
        expect(r.customerSub).toBe(subFor('customer2'));
        expect(r.expiresAt.toISOString()).toBe(res.body.expiresAt);
        expect(r.holds.map((h) => h.seatId)).toEqual([f.layout!.seat('201', 1, 2)]);
      }
    });

    it('holds at the events not cancelled only', async () => {
      await cancelEvent(f.eventIds[1]);
      const res = await hold(c2, '101', 1, 1).expect(201);
      expect(res.body.eventIds).toEqual([f.eventIds[0], f.eventIds[2]]);
      expect(await ctx.prisma.seatReservation.count({ where: { passHoldId: res.body.id } })).toBe(
        2,
      );
    });

    it('refuses a seat sold at one event, naming it, and holds nothing', async () => {
      await sellSeats(ctx, f.eventIds[1], f.layout!, [
        { section: '101', row: 1, seat: 1, levelName: 'Lower', price: '40.00' },
      ]);
      const res = await hold(c2, '101', 1, 1).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'SEAT_TAKEN',
        message: 'Section 101, Row 1, Seat 1 is already taken for Season game 2.',
        details: { eventId: f.eventIds[1], seats: [{ section: '101', row: 1, seat: 1 }] },
      });
      await nothingHeld();
    });

    it("refuses a seat in another customer's reservation at one event", async () => {
      await holdSeats(ctx.prisma, {
        eventId: f.eventIds[2],
        customerSub: subFor('customer3'),
        seats: [{ section: '101', row: 2, seat: 2, seatId: f.layout!.seat('101', 2, 2) }],
      });
      const res = await hold(c2, '101', 2, 2).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'SEAT_TAKEN',
        message: 'Section 101, Row 2, Seat 2 is reserved by another customer for Season game 3.',
        details: { eventId: f.eventIds[2] },
      });
      await nothingHeld();
    });

    it("refuses a seat in the caller's own cart, saying to release it first", async () => {
      await c2
        .post(`/events/${f.eventIds[0]}/reservation`)
        .send({ seats: [choice('101', 3, 3)] })
        .expect(201);
      const res = await hold(c2, '101', 3, 3).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'SEAT_TAKEN',
        message:
          'Section 101, Row 3, Seat 3 is in your cart for Season game 1: release it from your ' +
          'cart; you can hold it for a pass 2 minutes later.',
        details: { eventId: f.eventIds[0] },
      });
      await nothingHeld();
      // The single reservation is untouched.
      expect((await c2.get('/me/reservations').expect(200)).body).toHaveLength(1);
    });

    it('refuses a seat off sale at one event', async () => {
      await ctx.prisma.eventOffSaleSeat.create({
        data: { eventId: f.eventIds[1], seatId: f.layout!.seat('201', 3, 4) },
      });
      const res = await hold(c2, '201', 3, 4).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'SEAT_OFF_SALE',
        message: 'Section 201, Row 3, Seat 4 is not on sale for Season game 2.',
        details: { eventId: f.eventIds[1], seats: [choice('201', 3, 4)] },
      });
      await nothingHeld();
    });

    it('refuses a seat the caller released from the cart less than 2 minutes ago', async () => {
      const ev = `/events/${f.eventIds[1]}/reservation`;
      await c2
        .post(ev)
        .send({ seats: [choice('101', 2, 4)] })
        .expect(201);
      await c2.post(`${ev}/release`).send({}).expect(200);
      const res = await hold(c2, '101', 2, 4).expect(409);
      expect(res.body.error.code).toBe('SEAT_COOLDOWN');
      expect(res.body.error.message).toMatch(
        /^Your reservation of Section 101, Row 2, Seat 4 for Season game 2 ended less than 2 minutes ago\. You can hold it for a pass again at \d\d:\d\d:\d\d UTC\.$/,
      );
      expect(res.body.error.details).toMatchObject({
        eventId: f.eventIds[1],
        seats: [{ section: '101', row: 2, seat: 4 }],
      });
      await nothingHeld();
      // Another customer may hold it at once.
      await hold(c3, '101', 2, 4).expect(201);
    });

    it('refuses a seat not in the layout (400)', async () => {
      await hold(c2, '101', 9, 9).expect(400);
      await c2
        .post(`/seasons/${f.seasonId}/pass-hold`)
        .send({ seat: { sectionId: randomUUID(), row: 1, seat: 1 } })
        .expect(400);
      await c2.post(`/seasons/${f.seasonId}/pass-hold`).send({}).expect(400);
    });

    it('publishes the held seat on each event after the commit', async () => {
      const publish = jest.spyOn(ctx.app.get(SeatEventsService), 'publish');
      await hold(c2, '101', 1, 4).expect(201);
      const byEvent = new Map(publish.mock.calls.map(([eventId, changes]) => [eventId, changes]));
      for (const eventId of f.eventIds) {
        expect(byEvent.get(eventId)?.changes).toEqual([
          expect.objectContaining({ row: 1, seat: 4, state: 'reserved', from: 'open' }),
        ]);
      }
    });
  });

  describe('replacing and retrying', () => {
    it('moves the hold to another seat; the old seat waits 2 minutes for the caller only', async () => {
      const first = (await hold(c2, '101', 1, 1).expect(201)).body;
      const second = (await hold(c2, '101', 1, 2).expect(201)).body;
      expect(second.id).not.toBe(first.id);
      const old = await ctx.prisma.seasonPassHold.findUniqueOrThrow({ where: { id: first.id } });
      expect(old.endedAt).not.toBeNull();
      const oldHolds = await ctx.prisma.seatHold.findMany({
        where: { reservation: { passHoldId: first.id } },
      });
      expect(oldHolds.every((h) => h.endReason === 'RELEASED')).toBe(true);
      expect((await mine(c2).expect(200)).body.id).toBe(second.id);

      expect((await hold(c2, '101', 1, 1).expect(409)).body.error.code).toBe('SEAT_COOLDOWN');
      await hold(c3, '101', 1, 1).expect(201);
    });

    it('keeps the old hold and its expiresAt when the replacement is refused', async () => {
      const first = (await hold(c2, '101', 1, 1).expect(201)).body;
      await hold(c3, '101', 3, 1).expect(201);
      await hold(c2, '101', 3, 1).expect(409);
      const still = (await mine(c2).expect(200)).body;
      expect(still).toMatchObject({ id: first.id, expiresAt: first.expiresAt });
      expect(
        await ctx.prisma.seatHold.count({
          where: { reservation: { passHoldId: first.id }, releasedAt: null },
        }),
      ).toBe(3);
    });

    it('returns the same pass hold unchanged (200) when the same seat is held again', async () => {
      const first = (await hold(c2, '201', 2, 2).expect(201)).body;
      const again = await hold(c2, '201', 2, 2).expect(200);
      expect(again.body).toMatchObject({
        id: first.id,
        createdAt: first.createdAt,
        expiresAt: first.expiresAt,
      });
      expect(await ctx.prisma.seasonPassHold.count()).toBe(1);
      expect(await ctx.prisma.seatHold.count({ where: { releasedAt: { not: null } } })).toBe(0);
    });

    it('refuses a retry of the seat already held once pass sales have ended (FR-015)', async () => {
      await hold(c2, '201', 2, 2).expect(201);
      const past = new Date(Date.now() - 60_000);
      await ctx.prisma.season.update({ where: { id: f.seasonId }, data: { salesEndAt: past } });
      const again = await hold(c2, '201', 2, 2).expect(409);
      expect(again.body.error.code).toBe('SEASON_SALES_CLOSED');
    });
  });

  describe('reading and releasing', () => {
    it('reads the live pass hold (200) or none (404), and releases idempotently (204)', async () => {
      await mine(c2).expect(404);
      const held = (await hold(c2, '101', 2, 1).expect(201)).body;
      const read = (await mine(c2).expect(200)).body;
      expect(read).toMatchObject({ id: held.id, expiresAt: held.expiresAt, price: '100.00' });
      expect(read.secondsLeft).toBeLessThanOrEqual(300);
      await mine(c3).expect(404);

      await release(c2).expect(204);
      await release(c2).expect(204);
      await mine(c2).expect(404);
      const holds = await ctx.prisma.seatHold.findMany({
        where: { reservation: { passHoldId: held.id } },
      });
      expect(holds.every((h) => h.endReason === 'RELEASED')).toBe(true);
      // Released: the seat waits 2 minutes for this customer (033).
      expect((await hold(c2, '101', 2, 1).expect(409)).body.error.code).toBe('SEAT_COOLDOWN');
    });

    it('is 404 for a Season that does not exist', async () => {
      await mine(c2, randomUUID()).expect(404);
      await release(c2, randomUUID()).expect(404);
      await hold(c2, '101', 1, 1, randomUUID()).expect(404);
    });
  });

  describe('a stale pass hold never blocks a new one', () => {
    it('ends a run-out pass hold not yet swept, at its expiry, then holds (201)', async () => {
      const old = await passHoldFor(
        ctx,
        f,
        'customer2',
        { section: '101', row: 1, seat: 1 },
        { secondsAgo: 400 },
      );
      await mine(c2).expect(404);
      await hold(c2, '101', 1, 2).expect(201);
      const ended = await ctx.prisma.seasonPassHold.findUniqueOrThrow({
        where: { id: old.passHoldId },
      });
      expect(ended.endedAt?.getTime()).toBe(ended.expiresAt.getTime());
      const holds = await ctx.prisma.seatHold.findMany({ where: { id: { in: old.holdIds } } });
      expect(holds.every((h) => h.endReason === 'EXPIRED')).toBe(true);
    });

    it('ends a pass hold one of whose reservations ended another way, then holds (201)', async () => {
      const old = await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 1 });
      // Logout in another tab racing the hold ended one reservation only.
      await ctx.prisma.$executeRaw`
        UPDATE "SeatHold" SET "releasedAt" = now(), "endReason" = 'LOGOUT'
        WHERE "id" = ${old.holdIds[0]}::uuid`;
      await ctx.prisma.$executeRaw`
        UPDATE "SeatReservation" SET "endedAt" = greatest(now(), "createdAt")
        WHERE "id" = ${old.reservationIds[0]}::uuid`;
      await mine(c2).expect(404);
      await hold(c2, '201', 1, 1).expect(201);
      const ended = await ctx.prisma.seasonPassHold.findUniqueOrThrow({
        where: { id: old.passHoldId },
      });
      expect(ended.endedAt).not.toBeNull();
      // Its leftovers at the other events ended too, CLOSED.
      const left = await ctx.prisma.seatHold.findMany({
        where: { id: { in: old.holdIds.slice(1) } },
      });
      expect(left.every((h) => h.endReason === 'CLOSED')).toBe(true);
    });

    it('holds again after an event of the Season was cancelled during a hold', async () => {
      await hold(c2, '101', 1, 1).expect(201);
      await cancelEvent(f.eventIds[0]);
      const res = await hold(c2, '101', 1, 3).expect(201);
      expect(res.body.eventIds).toEqual(f.eventIds.slice(1));
    });
  });

  describe("the Season's state and the limits", () => {
    it('is 404 for a draft and 409 SEASON_NOT_ON_SALE for a cancelled Season', async () => {
      const draft = await seasonWithSoldPass(ctx, { status: 'DRAFT' });
      await c2
        .post(`/seasons/${draft.seasonId}/pass-hold`)
        .send({ seat: { sectionId: draft.layout!.sections['101'], row: 1, seat: 1 } })
        .expect(404);
      await mine(c2, draft.seasonId).expect(404);

      await asAdmin(ctx).post(`/seasons/${f.seasonId}/cancel`).expect(200);
      const res = await hold(c2, '101', 1, 1).expect(409);
      expect(res.body.error.code).toBe('SEASON_NOT_ON_SALE');
    });

    it('is 409 SEASON_SALES_CLOSED at or after the sales end, and with every event cancelled', async () => {
      const past = new Date(Date.now() - 60_000);
      await ctx.prisma.season.update({ where: { id: f.seasonId }, data: { salesEndAt: past } });
      const ended = await hold(c2, '101', 1, 1).expect(409);
      expect(ended.body.error).toMatchObject({
        code: 'SEASON_SALES_CLOSED',
        details: { salesEndAt: past.toISOString() },
      });
      expect(ended.body.error.message).toMatch(/^Pass sales for Fixture Season \d+ ended /);

      const other = await seasonWithSoldPass(ctx, { sold: false });
      for (const id of other.eventIds) await cancelEvent(id);
      const all = await c2
        .post(`/seasons/${other.seasonId}/pass-hold`)
        .send({ seat: { sectionId: other.layout!.sections['101'], row: 1, seat: 1 } })
        .expect(409);
      expect(all.body.error.code).toBe('SEASON_SALES_CLOSED');
      expect(all.body.error.message).toMatch(
        /^Every event of Fixture Season \d+ has been cancelled/,
      );
    });

    it('is 400 for a general-admission Season', async () => {
      const ga = await seasonWithSoldPass(ctx, { kind: 'ga', sold: false });
      await c2
        .post(`/seasons/${ga.seasonId}/pass-hold`)
        .send({ seat: { sectionId: randomUUID(), row: 1, seat: 1 } })
        .expect(400);
    });

    it('is 409 TICKET_LIMIT_REACHED naming the event at its 016 limit', async () => {
      await ctx.prisma.event.update({
        where: { id: f.eventIds[1] },
        data: { maxTicketsPerCustomer: 1 },
      });
      await sellSeats(
        ctx,
        f.eventIds[1],
        f.layout!,
        [{ section: '201', row: 3, seat: 3, levelName: 'Upper', price: '25.00' }],
        { customer: 2 },
      );
      const res = await hold(c2, '101', 1, 1).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'TICKET_LIMIT_REACHED',
        details: { eventId: f.eventIds[1], limit: 1, held: 1, remaining: 0, requested: 1 },
      });
      expect(res.body.error.message).toBe(
        'Season game 2 allows 1 ticket per customer, and you already hold 1.',
      );
      await nothingHeld();
    });

    it('is 409 PASS_LIMIT_REACHED at maxPassesPerCustomer active passes; a refunded one does not count', async () => {
      const capped = await seasonWithSoldPass(ctx, { maxPassesPerCustomer: 1 });
      const c1 = await customer(ctx, 1);
      const body = { seat: { sectionId: capped.layout!.sections['101'], row: 2, seat: 2 } };
      const res = await c1.post(`/seasons/${capped.seasonId}/pass-hold`).send(body).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'PASS_LIMIT_REACHED',
        details: { limit: 1, held: 1 },
      });
      await ctx.prisma.seasonPass.update({
        where: { id: capped.pass!.id },
        data: { status: 'REFUNDED', refundedAt: new Date() },
      });
      await c1.post(`/seasons/${capped.seasonId}/pass-hold`).send(body).expect(201);
    });

    it('is for customers only', async () => {
      await hold(asAdmin(ctx), '101', 1, 1).expect(403);
      await mine(asAdmin(ctx)).expect(403);
      await release(asAdmin(ctx)).expect(403);
    });
  });
});
