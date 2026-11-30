import type { Response } from 'supertest';
import { HoldSweeper } from '../../src/reservations/hold-sweeper';
import { asAdmin, type Client } from '../setup/authed-request';
import { HOLDER, atInstant, customer } from '../setup/fixtures';
import { resetDb } from '../setup/reset-db';
import { passHoldFor, seasonWithSoldPass, type SeasonFixture } from '../setup/season-fixtures';
import { createTestApp, TestContext } from '../setup/test-app';

/**
 * Spec 042 FR-009, SC-005 (research R2, R4, R7; 041 review points 2 and 3): a pass hold ends whole.
 * The sweep ends a run-out one with its reservations; an event cancel ends it at once and its
 * leftovers within a sweep, never refusing anyone meanwhile; logout ends it with the caller's
 * single reservations (the 2-minute wait applies); a Season save changing its events, layout or a
 * price ends it with no wait, a rename doesn't; a Season cancel still does. Under the running sweep,
 * cancels racing run-out pass holds never deadlock and end each pass hold.
 */
describe('a pass hold ends whole (042 FR-009, R4)', () => {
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

  const choice = (row: number, seat: number) => ({
    sectionId: f.layout!.sections['101'],
    row,
    seat,
  });
  const hold = (c: Client, row: number, seat: number) =>
    c.post(`/seasons/${f.seasonId}/pass-hold`).send({ seat: choice(row, seat) });
  const sweep = () => ctx.app.get(HoldSweeper).sweepOnce();
  const holdsOf = (passHoldId: string) =>
    ctx.prisma.seatHold.findMany({
      where: { reservation: { passHoldId } },
      include: { reservation: true },
    });

  /** The Season as `updateSeason` takes it, with `change` applied. */
  async function seasonInput(change: Record<string, unknown> = {}) {
    const s = await ctx.prisma.season.findUniqueOrThrow({
      where: { id: f.seasonId },
      include: { prices: true },
    });
    return {
      name: s.name,
      sport: s.sport,
      team: s.team,
      locationId: s.locationId,
      layoutId: s.layoutId,
      salesEndAt: atInstant(s.salesEndAt),
      singleSalesOpenAt: null,
      maxPassesPerCustomer: s.maxPassesPerCustomer,
      eventIds: f.eventIds,
      prices: s.prices.map((p) => ({ levelId: p.levelId, price: p.price.toFixed(2) })),
      ...change,
    };
  }

  it('the sweep ends a run-out pass hold whole, at its expiry', async () => {
    const old = await passHoldFor(
      ctx,
      f,
      'customer2',
      { section: '101', row: 1, seat: 1 },
      { secondsAgo: 400 },
    );
    await sweep();
    const ended = await ctx.prisma.seasonPassHold.findUniqueOrThrow({
      where: { id: old.passHoldId },
    });
    expect(ended.endedAt?.getTime()).toBe(ended.expiresAt.getTime());
    const holds = await holdsOf(old.passHoldId);
    expect(holds.map((h) => h.endReason)).toEqual(['EXPIRED', 'EXPIRED', 'EXPIRED']);
    expect(holds.every((h) => h.reservation.endedAt?.getTime() === ended.expiresAt.getTime())).toBe(
      true,
    );
  });

  describe('cancelling one event', () => {
    let held: { id: string };
    beforeEach(async () => {
      held = (await hold(c2, 2, 2).expect(201)).body;
      await asAdmin(ctx).post(`/events/${f.eventIds[0]}/cancel`).expect(200);
    });

    it('ends the whole pass hold at once, and its leftovers one sweep later', async () => {
      await c2.get(`/seasons/${f.seasonId}/pass-hold`).expect(404);
      const buy = await c2
        .post(`/seasons/${f.seasonId}/passes`)
        .send({ holderName: HOLDER })
        .expect(409);
      expect(buy.body.error).toMatchObject({
        code: 'RESERVATION_REQUIRED',
        details: { expired: false },
      });
      const passHold = await ctx.prisma.seasonPassHold.findUniqueOrThrow({
        where: { id: held.id },
      });
      expect(passHold.endedAt).not.toBeNull();
      expect(passHold.endedAt!.getTime()).toBeLessThan(passHold.expiresAt.getTime());

      await sweep();
      const holds = await holdsOf(held.id);
      expect(holds.every((h) => h.releasedAt !== null && h.reservation.endedAt !== null)).toBe(
        true,
      );
      expect(holds.map((h) => h.endReason).sort()).toEqual(['CLOSED', 'CLOSED', 'CLOSED']);
    });

    it("never lets a leftover refuse another customer's single hold of the seat", async () => {
      await c3
        .post(`/events/${f.eventIds[1]}/reservation`)
        .send({ seats: [choice(2, 2)] })
        .expect(201);
    });

    it("never lets a leftover refuse another customer's pass hold of the seat", async () => {
      await hold(c3, 2, 2).expect(201);
    });
  });

  it("logout ends the caller's pass holds whole and single reservations, LOGOUT, with the 2-minute wait", async () => {
    const held = (await hold(c2, 1, 3).expect(201)).body;
    await c2
      .post(`/events/${f.eventIds[0]}/reservation`)
      .send({ seats: [choice(3, 3)] })
      .expect(201);
    const res = await c2.post('/me/reservations/release').expect(200);
    expect(res.body.released).toBe(4);

    const passHold = await ctx.prisma.seasonPassHold.findUniqueOrThrow({
      where: { id: held.id },
    });
    expect(passHold.endedAt).not.toBeNull();
    const holds = await holdsOf(held.id);
    expect(holds.map((h) => h.endReason)).toEqual(['LOGOUT', 'LOGOUT', 'LOGOUT']);
    expect(await ctx.prisma.seatHold.count({ where: { releasedAt: null } })).toBe(0);
    await c2.get(`/seasons/${f.seasonId}/pass-hold`).expect(404);
    // The seat waits 2 minutes for this customer (033), not for others.
    expect((await hold(c2, 1, 3).expect(409)).body.error.code).toBe('SEAT_COOLDOWN');
    await hold(c3, 1, 3).expect(201);
  });

  describe('updateSeason (R7)', () => {
    it('ends live pass holds with no 2-minute wait when a price changes', async () => {
      const held = (await hold(c2, 2, 4).expect(201)).body;
      const lower = f.layout!.levels.Lower;
      await asAdmin(ctx)
        .put(`/seasons/${f.seasonId}`)
        .send(await seasonInput({ prices: [{ levelId: lower, price: '120.00' }] }))
        .expect(200);
      await c2.get(`/seasons/${f.seasonId}/pass-hold`).expect(404);
      const holds = await holdsOf(held.id);
      expect(holds.map((h) => h.endReason)).toEqual(['CLOSED', 'CLOSED', 'CLOSED']);
      // No wait: the customer picks again at once, at the new price.
      const again = (await hold(c2, 2, 4).expect(201)).body;
      expect(again.price).toBe('120.00');
    });

    it('ends them when the events change', async () => {
      const held = (await hold(c2, 2, 1).expect(201)).body;
      await asAdmin(ctx)
        .put(`/seasons/${f.seasonId}`)
        .send(await seasonInput({ eventIds: f.eventIds.slice(0, 2) }))
        .expect(200);
      await c2.get(`/seasons/${f.seasonId}/pass-hold`).expect(404);
      const holds = await holdsOf(held.id);
      expect(holds.every((h) => h.endReason === 'CLOSED')).toBe(true);
    });

    it('keeps them on a rename or a sport change', async () => {
      const held = (await hold(c2, 3, 2).expect(201)).body;
      await asAdmin(ctx)
        .put(`/seasons/${f.seasonId}`)
        .send(await seasonInput({ name: 'Renamed Season', sport: 'HOCKEY', team: 'Other Team' }))
        .expect(200);
      const mine = (await c2.get(`/seasons/${f.seasonId}/pass-hold`).expect(200)).body;
      expect(mine).toMatchObject({ id: held.id, expiresAt: held.expiresAt });
    });
  });

  it('cancelSeason still ends them', async () => {
    const held = (await hold(c2, 3, 3).expect(201)).body;
    await asAdmin(ctx).post(`/seasons/${f.seasonId}/cancel`).expect(200);
    const holds = await holdsOf(held.id);
    expect(holds.every((h) => h.endReason === 'CLOSED')).toBe(true);
    const passHold = await ctx.prisma.seasonPassHold.findUniqueOrThrow({
      where: { id: held.id },
    });
    expect(passHold.endedAt).not.toBeNull();
  });
});

describe('cancels racing run-out pass holds under the running sweep (042 R2, SC-005)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp({ sweepIntervalMs: 50 });
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('never deadlocks, and ends every pass hold, in 20 runs', async () => {
    await resetDb(ctx.prisma);
    for (let run = 1; run <= 20; run++) {
      const f = await seasonWithSoldPass(ctx, { sold: false });
      const holds = [];
      for (const [n, who] of ['customer2', 'customer3', 'customer4'].entries()) {
        holds.push(
          await passHoldFor(
            ctx,
            f,
            who,
            { section: '101', row: 1, seat: n + 1 },
            // Two run out, one live.
            { secondsAgo: n < 2 ? 301 : 0 },
          ),
        );
      }
      const admin = asAdmin(ctx);
      const results: Response[] = await Promise.all([
        admin.post(`/events/${f.eventIds[run % 3]}/cancel`),
        admin.post(`/seasons/${f.seasonId}/cancel`),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      // Within a few sweeps every pass hold and reservation has ended.
      const deadline = Date.now() + 5_000;
      let live = Infinity;
      while (live > 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
        live =
          (await ctx.prisma.seasonPassHold.count({
            where: { id: { in: holds.map((h) => h.passHoldId) }, endedAt: null },
          })) +
          (await ctx.prisma.seatReservation.count({
            where: { passHoldId: { in: holds.map((h) => h.passHoldId) }, endedAt: null },
          }));
      }
      expect(live).toBe(0);
      // The run-out ones ended at their expiry.
      for (const h of holds.slice(0, 2)) {
        const row = await ctx.prisma.seasonPassHold.findUniqueOrThrow({
          where: { id: h.passHoldId },
        });
        expect(row.endedAt!.getTime()).toBe(row.expiresAt.getTime());
      }
    }
  });
});
