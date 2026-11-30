import type { Response } from 'supertest';
import { asAdmin, type Client } from '../setup/authed-request';
import { atInstant, customer } from '../setup/fixtures';
import { resetDb } from '../setup/reset-db';
import { seasonWithSoldPass, type SeasonFixture } from '../setup/season-fixtures';
import { createTestApp, TestContext } from '../setup/test-app';

/**
 * Spec 042 FR-008, SC-003 (research R2): a pass hold locks the Season `FOR SHARE` and then every
 * event of the Season in id order, so two customers racing for one seat of a 16-event Season get
 * exactly one pass hold, a pass hold racing a single hold of the seat at one event leaves exactly
 * one winner, and pass holds racing the Season's and its events' admin writes never deadlock
 * (`40P01`, which would surface as a 500) or time out.
 */
describe('pass holds under concurrency (042 FR-008, SC-003, R2)', () => {
  let ctx: TestContext;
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
    c2 = await customer(ctx, 2);
    c3 = await customer(ctx, 3);
  });

  const seat = (f: SeasonFixture, n: number) => {
    // Seats 1–12 in section 101, 13–24 in 201.
    const section = n <= 12 ? '101' : '201';
    const i = (n - 1) % 12;
    return {
      sectionId: f.layout!.sections[section],
      row: Math.floor(i / 4) + 1,
      seat: (i % 4) + 1,
    };
  };
  const hold = (c: Client, f: SeasonFixture, n: number) =>
    c.post(`/seasons/${f.seasonId}/pass-hold`).send({ seat: seat(f, n) });
  /** No 500 (a deadlock, a lock timeout or a broken constraint) among these answers. */
  const expectNoServerError = (results: Response[]) =>
    expect(results.filter((r) => r.status >= 500).map((r) => r.body)).toEqual([]);

  it('gives exactly one of two customers the seat, 20 runs over 16 events', async () => {
    const f = await seasonWithSoldPass(ctx, { levels: 2, events: 16, sold: false });
    for (let run = 1; run <= 20; run++) {
      const results = await Promise.all([hold(c2, f, run), hold(c3, f, run)]);
      expectNoServerError(results);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      expect(loser.body.error.code).toBe('SEAT_TAKEN');
      // The seat is held once at every event, by the winner only.
      const s = seat(f, run);
      const holds = await ctx.prisma.seatHold.findMany({
        where: {
          releasedAt: null,
          seat: { sectionId: s.sectionId, row: { number: s.row }, number: s.seat },
        },
        include: { reservation: true },
      });
      expect(holds).toHaveLength(16);
      const winner = results.find((r) => r.status === 201)!.body.id as string;
      expect(holds.every((h) => h.reservation.passHoldId === winner)).toBe(true);
    }
  });

  it('leaves exactly one winner when a pass hold races a single hold of the seat at one event', async () => {
    const f = await seasonWithSoldPass(ctx, { levels: 2, events: 16, sold: false });
    const event = f.eventIds[7];
    for (let run = 1; run <= 10; run++) {
      const [pass, single] = await Promise.all([
        hold(c2, f, run),
        c3.post(`/events/${event}/reservation`).send({ seats: [seat(f, run)] }),
      ]);
      expectNoServerError([pass, single]);
      expect([pass.status, single.status].filter((s) => s === 201)).toHaveLength(1);
      const loser = pass.status === 201 ? single : pass;
      expect(loser.status).toBe(409);
      expect(loser.body.error.code).toBe('SEAT_TAKEN');
      // c3 starts each run with an empty cart.
      await c3.post(`/events/${event}/reservation/release`).send({}).expect(200);
    }
  });

  it('lets one customer buy only one pass at maxPassesPerCustomer 1 when two buys race', async () => {
    for (let run = 1; run <= 5; run++) {
      const ga = await seasonWithSoldPass(ctx, {
        kind: 'ga',
        events: 16,
        sold: false,
        maxPassesPerCustomer: 1,
      });
      const buy = () =>
        c2
          .post(`/seasons/${ga.seasonId}/passes`)
          .send({ holderName: 'Race Buyer', tierName: 'General' });
      const results = await Promise.all([buy(), buy()]);
      expectNoServerError(results);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.error.code).toBe('PASS_LIMIT_REACHED');
      expect(await ctx.prisma.seasonPass.count({ where: { seasonId: ga.seasonId } })).toBe(1);
      expect(
        await ctx.prisma.order.count({ where: { seasonPass: { seasonId: ga.seasonId } } }),
      ).toBe(16);
    }
  });

  /** The Season as `updateSeason` takes it, with its Lower price set to `price`. */
  async function seasonInput(f: SeasonFixture, price: string) {
    const s = await ctx.prisma.season.findUniqueOrThrow({
      where: { id: f.seasonId },
      include: { prices: true, events: true },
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
      prices: s.prices.map((p) =>
        p.levelId === f.layout!.levels.Lower
          ? { levelId: p.levelId, price }
          : { levelId: p.levelId, price: p.price.toFixed(2) },
      ),
    };
  }

  it('never deadlocks with updateSeason, cancelEvent or cancelSeason', async () => {
    for (let run = 1; run <= 5; run++) {
      const f = await seasonWithSoldPass(ctx, { levels: 2, events: 16, sold: false });
      const admin = asAdmin(ctx);
      const results = await Promise.all([
        hold(c2, f, 1),
        admin.put(`/seasons/${f.seasonId}`).send(await seasonInput(f, `${100 + run}.00`)),
        hold(c3, f, 2),
        admin.post(`/events/${f.eventIds[run]}/cancel`),
        hold(c2, f, 3),
      ]);
      expectNoServerError(results);
      expect(results[1].status).toBe(200);
      expect(results[3].status).toBe(200);
      const cancelled = await Promise.all([
        admin.post(`/seasons/${f.seasonId}/cancel`),
        hold(c3, f, 4),
        hold(c2, f, 5),
      ]);
      expectNoServerError(cancelled);
      expect(cancelled[0].status).toBe(200);
      // Once cancelled, no pass hold of the Season is live.
      const live = await ctx.prisma.seasonPassHold.count({
        where: { seasonId: f.seasonId, endedAt: null },
      });
      expect(live).toBe(0);
      for (const r of [...results, ...cancelled].filter((x) => x.status === 409)) {
        expect(['SEASON_NOT_ON_SALE', 'SEAT_TAKEN', 'EVENT_CANCELLED']).toContain(
          r.body.error.code,
        );
      }
    }
  });
});
