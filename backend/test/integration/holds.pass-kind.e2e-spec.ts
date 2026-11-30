import type { Prisma } from '@prisma/client';
import { closeEndedPassHolds, liveHolds } from '../../src/reservations/holds';
import { holdSeats } from '../setup/fixtures';
import { resetDb } from '../setup/reset-db';
import { passHoldFor, seasonWithSoldPass, type SeasonFixture } from '../setup/season-fixtures';
import { createTestApp, TestContext } from '../setup/test-app';
import { subFor } from '../setup/tokens';

/**
 * Spec 042 research R4 (T006): the hold functions know pass reservations. `liveHolds` reports each
 * hold's pass hold; `closeEndedPassHolds` ends the leftovers of a pass hold that has ended (its
 * row ended, or one of its reservations ended before its time), `CLOSED`, so no 2-minute wait
 * starts, and returns their seats; live pass holds and single reservations are left alone.
 */
describe('hold functions and pass reservations (042 R4)', () => {
  let ctx: TestContext;
  let f: SeasonFixture;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    f = await seasonWithSoldPass(ctx, { sold: false });
  });

  const inTx = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    ctx.prisma.$transaction(fn);

  /** A single reservation of one seat at event 0 for `customer`. */
  const single = (customer: string, row: number, seat: number) =>
    holdSeats(ctx.prisma, {
      eventId: f.eventIds[0],
      customerSub: subFor(customer),
      seats: [{ section: '101', row, seat, seatId: f.layout!.seat('101', row, seat) }],
    });

  const endPassHold = (id: string) =>
    ctx.prisma.$executeRaw`
      UPDATE "SeasonPassHold" SET "endedAt" = greatest(now(), "createdAt") WHERE "id" = ${id}::uuid`;

  it("reports each live hold's pass hold, null for a single reservation", async () => {
    const pass = await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 1 });
    await single('customer3', 2, 2);
    const holds = await inTx((tx) => liveHolds(tx, f.eventIds[0]));
    expect(
      holds
        .map((h) => ({ seat: `${h.row}/${h.seat}`, passHoldId: h.passHoldId }))
        .sort((a, b) => a.seat.localeCompare(b.seat)),
    ).toEqual([
      { seat: '1/1', passHoldId: pass.passHoldId },
      { seat: '2/2', passHoldId: null },
    ]);
  });

  it('ends CLOSED the live holds of an ended pass hold and returns their seats', async () => {
    const pass = await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 1 });
    const live = await passHoldFor(ctx, f, 'customer3', { section: '101', row: 1, seat: 2 });
    const solo = await single('customer4', 3, 3);
    await endPassHold(pass.passHoldId);

    const freed = await inTx((tx) => closeEndedPassHolds(tx, f.eventIds[0]));
    expect(freed).toEqual([{ seatId: pass.seatId, section: '101', row: 1, seat: 1 }]);

    const ended = await ctx.prisma.seatHold.findUniqueOrThrow({
      where: { id: pass.holdIds[0] },
      include: { reservation: true },
    });
    expect(ended.endReason).toBe('CLOSED');
    expect(ended.releasedAt).not.toBeNull();
    expect(ended.reservation.endedAt).not.toBeNull();
    // Only this event: the others are left for their own locked paths or the sweep.
    const other = await ctx.prisma.seatHold.findUniqueOrThrow({ where: { id: pass.holdIds[1] } });
    expect(other.releasedAt).toBeNull();
    // A live pass hold and a single reservation are untouched.
    const kept = await ctx.prisma.seatHold.findMany({
      where: { id: { in: [live.holdIds[0], ...solo.holdIds] } },
    });
    expect(kept.every((h) => h.releasedAt === null)).toBe(true);

    // Running again finds nothing.
    expect(await inTx((tx) => closeEndedPassHolds(tx, f.eventIds[0]))).toEqual([]);
  });

  it('treats a pass hold with one reservation ended before its time as ended', async () => {
    const pass = await passHoldFor(ctx, f, 'customer2', { section: '101', row: 2, seat: 1 });
    // Its reservation at event 1 ended another way (an admin's change, logout racing a hold).
    await ctx.prisma.$executeRaw`
      UPDATE "SeatHold" SET "releasedAt" = now(), "endReason" = 'CLOSED'
      WHERE "id" = ${pass.holdIds[1]}::uuid`;
    await ctx.prisma.$executeRaw`
      UPDATE "SeatReservation" SET "endedAt" = greatest(now(), "createdAt")
      WHERE "id" = ${pass.reservationIds[1]}::uuid`;

    const freed = await inTx((tx) => closeEndedPassHolds(tx, f.eventIds[0]));
    expect(freed.map((s) => s.seatId)).toEqual([pass.seatId]);
    const leftover = await ctx.prisma.seatHold.findUniqueOrThrow({
      where: { id: pass.holdIds[0] },
    });
    expect(leftover.endReason).toBe('CLOSED');
  });

  it('starts no 2-minute wait: CLOSED is not a waiting reason', async () => {
    const pass = await passHoldFor(ctx, f, 'customer2', { section: '101', row: 1, seat: 3 });
    await endPassHold(pass.passHoldId);
    await inTx((tx) => closeEndedPassHolds(tx, f.eventIds[0]));
    const waiting = await ctx.prisma.seatHold.count({
      where: {
        id: pass.holdIds[0],
        endReason: { in: ['EXPIRED', 'RELEASED', 'LOGOUT'] },
      },
    });
    expect(waiting).toBe(0);
  });

  it('leaves a run-out pass hold to closeRunOut (it ends EXPIRED, not here)', async () => {
    const old = await passHoldFor(
      ctx,
      f,
      'customer2',
      { section: '101', row: 1, seat: 4 },
      { secondsAgo: 400 },
    );
    expect(await inTx((tx) => closeEndedPassHolds(tx, f.eventIds[0]))).toEqual([]);
    const hold = await ctx.prisma.seatHold.findUniqueOrThrow({ where: { id: old.holdIds[0] } });
    expect(hold.releasedAt).toBeNull();
  });
});
