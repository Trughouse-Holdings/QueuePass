import { randomUUID } from 'node:crypto';
import { HOLDER, customer, endEventAt } from '../setup/fixtures';
import { asAdmin, type Client } from '../setup/authed-request';
import { resetDb } from '../setup/reset-db';
import { seasonWithSoldPass, type SeasonFixture } from '../setup/season-fixtures';
import { createTestApp, TestContext } from '../setup/test-app';

/**
 * Spec 042 FR-018 (US5; 041 R5): while a Season on sale has its single-ticket time in the future,
 * `reserveSeats` and `createOrder` for its events are refused `409 SEASON_PRESALE` with
 * `details.singleSalesOpenAt`, after `EVENT_CANCELLED` and `SALES_CLOSED`, by the database's
 * clock; a repeat of an order made before is still returned.
 */
describe('the presale holds single tickets back (042 FR-018)', () => {
  let ctx: TestContext;
  let c2: Client;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    c2 = await customer(ctx, 2);
  });

  const tomorrow = () => new Date(Date.now() + 86_400_000);
  const seat = (f: SeasonFixture, row: number, n: number) => ({
    sectionId: f.layout!.sections['101'],
    row,
    seat: n,
  });
  const reserve = (f: SeasonFixture, row = 2, n = 2) =>
    c2.post(`/events/${f.eventIds[0]}/reservation`).send({ seats: [seat(f, row, n)] });
  const orderSeated = (f: SeasonFixture, requestId?: string) =>
    c2.post(`/events/${f.eventIds[0]}/orders`).send({
      holderName: HOLDER,
      quantity: 1,
      seats: [seat(f, 2, 2)],
      ...(requestId ? { requestId } : {}),
    });
  const orderGa = (f: SeasonFixture, requestId?: string) =>
    c2.post(`/events/${f.eventIds[0]}/orders`).send({
      holderName: HOLDER,
      tierId: f.tierIds[0],
      quantity: 1,
      ...(requestId ? { requestId } : {}),
    });
  const expectPresale = (
    body: { error: { code: string; details: Record<string, unknown> } },
    at: Date,
  ) => {
    expect(body.error.code).toBe('SEASON_PRESALE');
    expect(new Date(body.error.details.singleSalesOpenAt as string).getTime()).toBe(at.getTime());
  };

  it('refuses reserveSeats and a seated createOrder with the time single tickets go on sale', async () => {
    const at = tomorrow();
    const f = await seasonWithSoldPass(ctx, { sold: false, singleSalesOpenAt: at });
    const held = await reserve(f).expect(409);
    expectPresale(held.body, at);
    expect(held.body.error.message).toMatch(/^Single tickets for Season game 1 go on sale /);
    expectPresale((await orderSeated(f).expect(409)).body, at);
    expect(await ctx.prisma.seatReservation.count()).toBe(0);
  });

  it('refuses a general-admission createOrder', async () => {
    const at = tomorrow();
    const f = await seasonWithSoldPass(ctx, { kind: 'ga', sold: false, singleSalesOpenAt: at });
    expectPresale((await orderGa(f).expect(409)).body, at);
    expect(await ctx.prisma.order.count()).toBe(0);
  });

  it('refuses a cancelled event as cancelled first', async () => {
    const f = await seasonWithSoldPass(ctx, { sold: false, singleSalesOpenAt: tomorrow() });
    await asAdmin(ctx).post(`/events/${f.eventIds[0]}/cancel`).expect(200);
    expect((await reserve(f).expect(409)).body.error.code).toBe('EVENT_CANCELLED');
    expect((await orderSeated(f).expect(409)).body.error.code).toBe('EVENT_CANCELLED');
  });

  it('refuses an ended event as sales closed first', async () => {
    const f = await seasonWithSoldPass(ctx, { sold: false, singleSalesOpenAt: tomorrow() });
    await endEventAt(ctx, f.eventIds[0], new Date(Date.now() - 60_000));
    expect((await reserve(f).expect(409)).body.error.code).toBe('SALES_CLOSED');
    expect((await orderSeated(f).expect(409)).body.error.code).toBe('SALES_CLOSED');
  });

  it('refuses at checkout a reservation made before the Season went on sale', async () => {
    const at = tomorrow();
    const f = await seasonWithSoldPass(ctx, {
      sold: false,
      status: 'DRAFT',
      singleSalesOpenAt: at,
    });
    await reserve(f).expect(201);
    await ctx.prisma.season.update({
      where: { id: f.seasonId },
      data: { status: 'ON_SALE', publishedAt: new Date() },
    });
    const res = await orderSeated(f).expect(409);
    expectPresale(res.body, at);
    expect(await ctx.prisma.order.count()).toBe(0);
  });

  it('sells once the time has passed, for a draft Season, and with no time', async () => {
    const past = await seasonWithSoldPass(ctx, { sold: false, singleSalesOpenAt: tomorrow() });
    await ctx.prisma.season.update({
      where: { id: past.seasonId },
      data: { singleSalesOpenAt: new Date(Date.now() - 60_000) },
    });
    await reserve(past).expect(201);
    await orderSeated(past).expect(201);

    const draft = await seasonWithSoldPass(ctx, {
      sold: false,
      status: 'DRAFT',
      singleSalesOpenAt: tomorrow(),
    });
    await reserve(draft).expect(201);
    await orderSeated(draft).expect(201);

    const none = await seasonWithSoldPass(ctx, { kind: 'ga', sold: false });
    await orderGa(none).expect(201);
  });

  it('still returns an earlier order for a repeat of its requestId', async () => {
    const f = await seasonWithSoldPass(ctx, { kind: 'ga', sold: false });
    const requestId = randomUUID();
    const first = await orderGa(f, requestId).expect(201);
    await ctx.prisma.season.update({
      where: { id: f.seasonId },
      data: { singleSalesOpenAt: tomorrow() },
    });
    const again = await orderGa(f, requestId).expect(200);
    expect(again.body.id).toBe(first.body.id);
    // A new order is refused.
    expect((await orderGa(f).expect(409)).body.error.code).toBe('SEASON_PRESALE');
  });
});
