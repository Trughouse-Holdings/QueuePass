import type { Client } from '../setup/authed-request';
import { HOLDER, customer, endHold } from '../setup/fixtures';
import { resetDb } from '../setup/reset-db';
import { passHoldFor, seasonWithSoldPass, type SeasonFixture } from '../setup/season-fixtures';
import { createTestApp, TestContext } from '../setup/test-app';
import { subFor } from '../setup/tokens';

/**
 * Spec 042 FR-019 (research R3; 041 R7): the single-ticket paths never see pass reservations. They
 * hold and release the single reservation only, list single reservations only, and wait only for
 * seats that left a single reservation; a seat in any pass hold, the caller's own included, is
 * taken (`409 SEAT_TAKEN`, never a 500); a run-out pass hold says nothing about a single order.
 */
describe('single tickets beside pass holds (042 FR-019, R3)', () => {
  let ctx: TestContext;
  let f: SeasonFixture;
  let sectionId: string;
  const clients: Record<number, Client> = {};

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    f = await seasonWithSoldPass(ctx, { sold: false });
    sectionId = f.layout!.sections['101'];
    for (const n of [2, 3, 4]) clients[n] = await customer(ctx, n);
  });

  const seat = (row: number, n: number) => ({ sectionId, row, seat: n });
  const reserve = (who: number, ...seats: { row: number; seat: number }[]) =>
    clients[who]
      .post(`/events/${f.eventIds[0]}/reservation`)
      .send({ seats: seats.map((s) => seat(s.row, s.seat)) });
  const order = (who: number, ...seats: { row: number; seat: number }[]) =>
    clients[who]
      .post(`/events/${f.eventIds[0]}/orders`)
      .send({
        holderName: HOLDER,
        quantity: seats.length,
        seats: seats.map((s) => seat(s.row, s.seat)),
      });

  it('reserves into a single reservation of its own beside a live pass hold', async () => {
    const pass = await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 1 });

    const res = await reserve(2, { row: 2, seat: 2 }).expect(201);
    expect(res.body.seats.map((s: { row: number; seat: number }) => [s.row, s.seat])).toEqual([
      [2, 2],
    ]);
    const single = await ctx.prisma.seatReservation.findFirstOrThrow({
      where: { eventId: f.eventIds[0], customerSub: subFor('customer2'), passHoldId: null },
    });
    expect(single.id).not.toBe(pass.reservationIds[0]);
    // Adding a seat goes to the single reservation too.
    await reserve(2, { row: 2, seat: 3 }).expect(200);
    const passHolds = await ctx.prisma.seatHold.count({
      where: { reservationId: pass.reservationIds[0], releasedAt: null },
    });
    expect(passHolds).toBe(1);
  });

  it('releases the single reservation only, never the pass hold', async () => {
    const pass = await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 1 });
    const c = await customer(ctx, 2);
    // Nothing single to release: the pass hold stays.
    expect(
      (await c.post(`/events/${f.eventIds[0]}/reservation/release`).send({}).expect(200)).body,
    ).toEqual({ reservation: null });
    await reserve(2, { row: 2, seat: 2 }).expect(201);
    await c.post(`/events/${f.eventIds[0]}/reservation/release`).send({}).expect(200);
    const hold = await ctx.prisma.seatHold.findUniqueOrThrow({ where: { id: pass.holdIds[0] } });
    expect(hold.releasedAt).toBeNull();
    // Naming the pass seat is not in "your reservation".
    await reserve(2, { row: 2, seat: 3 }).expect(201);
    const named = await c
      .post(`/events/${f.eventIds[0]}/reservation/release`)
      .send({ seats: [seat(1, 1)] })
      .expect(400);
    expect(JSON.stringify(named.body)).toContain('is not in your reservation');
  });

  it('lists single reservations only', async () => {
    await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 1 });
    const c = await customer(ctx, 2);
    expect((await c.get('/me/reservations').expect(200)).body).toEqual([]);
    await reserve(2, { row: 3, seat: 3 }).expect(201);
    const listed = (await c.get('/me/reservations').expect(200)).body as { seats: unknown[] }[];
    expect(listed).toHaveLength(1);
    expect(listed[0].seats).toHaveLength(1);
  });

  it('starts no single-ticket wait for a seat that left a pass hold', async () => {
    const pass = await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 2 });
    // The pass hold released a moment ago (as releaseSeasonSeat ends it).
    for (const id of pass.holdIds) await endHold(ctx.prisma, id, 'RELEASED');
    await ctx.prisma.$executeRaw`
      UPDATE "SeatReservation" SET "endedAt" = greatest(now(), "createdAt")
      WHERE "passHoldId" = ${pass.passHoldId}::uuid`;
    await ctx.prisma.$executeRaw`
      UPDATE "SeasonPassHold" SET "endedAt" = greatest(now(), "createdAt")
      WHERE "id" = ${pass.passHoldId}::uuid`;
    await reserve(2, { row: 1, seat: 2 }).expect(201);
  });

  it("refuses the caller's own pass-held seat as taken, on hold and on order (never a 500)", async () => {
    await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 1 });
    const held = await reserve(2, { row: 1, seat: 1 }).expect(409);
    expect(held.body.error.code).toBe('SEAT_TAKEN');
    expect(held.body.error.message).toBe('Section 101, Row 1, Seat 1 is in your season pass hold.');
    expect(held.body.error.details.seats).toEqual([{ section: '101', row: 1, seat: 1 }]);

    const ordered = await order(2, { row: 1, seat: 1 }).expect(409);
    expect(ordered.body.error.code).toBe('SEAT_TAKEN');
    expect(ordered.body.error.message).toContain('is in your season pass hold');
  });

  it("refuses another customer's pass-held seat as reserved by another customer", async () => {
    await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 1 });
    const res = await reserve(3, { row: 1, seat: 1 }).expect(409);
    expect(res.body.error.code).toBe('SEAT_TAKEN');
    expect(res.body.error.message).toContain('reserved by another customer');
    expect((await order(3, { row: 1, seat: 1 }).expect(409)).body.error.code).toBe('SEAT_TAKEN');
  });

  it("buys the single reservation's seats beside a live pass hold", async () => {
    await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 1 });
    await reserve(2, { row: 2, seat: 1 }).expect(201);
    const res = await order(2, { row: 2, seat: 1 }).expect(201);
    expect(res.body.tickets).toHaveLength(1);
    expect(res.body.seasonPass).toBeNull();
  });

  it("doesn't call a single order's missing reservation expired because a pass hold ran out", async () => {
    await passHoldFor(
      ctx,
      f,
      'customer2',
      { section: '101', row: 1, seat: 1 },
      { secondsAgo: 400 },
    );
    // A locked path closes it: its reservation ends EXPIRED at its expiry.
    await reserve(4, { row: 3, seat: 4 }).expect(201);
    const res = await order(2, { row: 2, seat: 4 }).expect(409);
    expect(res.body.error).toMatchObject({
      code: 'RESERVATION_REQUIRED',
      details: { expired: false },
    });
  });
});
