import { randomUUID } from 'node:crypto';
import { as, asAdmin, type Client } from '../setup/authed-request';
import { agent, customer, holdSeats, sellSeats } from '../setup/fixtures';
import { resetDb } from '../setup/reset-db';
import { seasonWithSoldPass, type SeasonFixture } from '../setup/season-fixtures';
import { createTestApp, TestContext } from '../setup/test-app';
import { subFor, tokenFor } from '../setup/tokens';

/**
 * Spec 042 FR-004 (research R8; contract 2.2.1): a seated Season's map over its events not
 * cancelled. A seat is `offSale` if off sale at any, else `sold` if sold at any, else `reserved` if
 * held at any, else `open`; levels are priced at their pass prices; `eventId` is the earliest event
 * not cancelled and `seq` is `0`. Any signed-in role may read it; customers only Seasons on sale.
 */
describe('the Season map (042 FR-004, R8)', () => {
  let ctx: TestContext;
  let f: SeasonFixture;
  let c: Client;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    f = await seasonWithSoldPass(ctx, { levels: 2, sold: false });
    c = await customer(ctx, 2);
  });

  type Section = {
    eventId: string;
    seq: number;
    name: string;
    rows: { number: number; seats: { number: number; state: string; levelId: string }[] }[];
  };
  const overview = (client: Client = c, id = f.seasonId) => client.get(`/seasons/${id}/venue-map`);
  const section = (name: string, client: Client = c, id = f.seasonId) =>
    client.get(`/seasons/${id}/venue-map/sections/${f.layout!.sections[name]}`);
  const stateOf = (body: Section, row: number, seat: number) =>
    body.rows.find((r) => r.number === row)!.seats.find((s) => s.number === seat)!.state;
  const offSale = (eventId: string, row: number, seat: number, name = '101') =>
    ctx.prisma.eventOffSaleSeat.create({
      data: { eventId, seatId: f.layout!.seat(name, row, seat) },
    });

  it('combines the seat states over the events: offSale, sold, reserved, open', async () => {
    await sellSeats(ctx, f.eventIds[1], f.layout!, [
      { section: '101', row: 1, seat: 1, levelName: 'Lower', price: '40.00' },
    ]);
    await holdSeats(ctx.prisma, {
      eventId: f.eventIds[2],
      customerSub: subFor('customer5'),
      seats: [{ section: '101', row: 1, seat: 2, seatId: f.layout!.seat('101', 1, 2) }],
    });
    await offSale(f.eventIds[0], 1, 3);
    // Sold at one event and off sale at another: off sale wins (038's order).
    await sellSeats(ctx, f.eventIds[0], f.layout!, [
      { section: '101', row: 2, seat: 1, levelName: 'Lower', price: '40.00' },
    ]);
    await offSale(f.eventIds[2], 2, 1);

    const body = (await section('101').expect(200)).body as Section;
    expect(body.name).toBe('101');
    expect(stateOf(body, 1, 1)).toBe('sold');
    expect(stateOf(body, 1, 2)).toBe('reserved');
    expect(stateOf(body, 1, 3)).toBe('offSale');
    expect(stateOf(body, 2, 1)).toBe('offSale');
    expect(stateOf(body, 1, 4)).toBe('open');
    expect(body.rows).toHaveLength(3);
    expect(body.rows.every((r) => r.seats.length === 4)).toBe(true);
    expect(body.rows[0].seats[0].levelId).toBe(f.layout!.levels.Lower);

    // The overview's counts agree with the seats, per section and level.
    const map = (await overview().expect(200)).body;
    const lower = map.sections.find((s: { name: string }) => s.name === '101');
    expect(lower.counts).toEqual([
      { levelId: f.layout!.levels.Lower, open: 8, reserved: 1, sold: 1, offSale: 2 },
    ]);
    const upper = map.sections.find((s: { name: string }) => s.name === '201');
    expect(upper.counts).toEqual([
      { levelId: f.layout!.levels.Upper, open: 12, reserved: 0, sold: 0, offSale: 0 },
    ]);
  });

  it('prices each level at its pass price, with eventId the earliest event and seq 0', async () => {
    const map = (await overview().expect(200)).body;
    expect(map.eventId).toBe(f.eventIds[0]);
    expect(map.seq).toBe(0);
    expect(map.layoutId).toBe(f.layout!.id);
    expect(
      map.levels.map((l: { name: string; price: string | null }) => [l.name, l.price]),
    ).toEqual([
      ['Lower', '100.00'],
      ['Upper', '60.00'],
    ]);
    const s = (await section('201').expect(200)).body as Section;
    expect(s.eventId).toBe(f.eventIds[0]);
    expect(s.seq).toBe(0);
  });

  it('ignores a cancelled event, and names the earliest event not cancelled', async () => {
    await offSale(f.eventIds[0], 3, 4);
    await asAdmin(ctx).post(`/events/${f.eventIds[0]}/cancel`).expect(200);
    const s = (await section('101').expect(200)).body as Section;
    expect(stateOf(s, 3, 4)).toBe('open');
    expect(s.eventId).toBe(f.eventIds[1]);
    expect((await overview().expect(200)).body.eventId).toBe(f.eventIds[1]);
  });

  it('is 404 for a general-admission Season and when every event is cancelled', async () => {
    const ga = await seasonWithSoldPass(ctx, { kind: 'ga', sold: false });
    await overview(c, ga.seasonId).expect(404);

    for (const id of f.eventIds) await asAdmin(ctx).post(`/events/${id}/cancel`).expect(200);
    await overview().expect(404);
    await section('101').expect(404);
  });

  it('is 404 for a draft or cancelled Season for a customer, and for an unknown section', async () => {
    const draft = await seasonWithSoldPass(ctx, { status: 'DRAFT' });
    await overview(c, draft.seasonId).expect(404);
    // An admin may read a draft's map, as getSeason.
    await overview(asAdmin(ctx), draft.seasonId).expect(200);

    await asAdmin(ctx).post(`/seasons/${f.seasonId}/cancel`).expect(200);
    await overview().expect(404);
    await section('101').expect(404);

    const other = await seasonWithSoldPass(ctx, { sold: false });
    await c.get(`/seasons/${other.seasonId}/venue-map/sections/${randomUUID()}`).expect(404);
    // A section of another Season's layout.
    await c
      .get(`/seasons/${other.seasonId}/venue-map/sections/${f.layout!.sections['101']}`)
      .expect(404);
    await c.get(`/seasons/${randomUUID()}/venue-map`).expect(404);
  });

  it('can be read by any signed-in role', async () => {
    await overview(asAdmin(ctx)).expect(200);
    await overview(await agent(ctx)).expect(200);
    await section('101', await agent(ctx)).expect(200);
    const boothless = as(ctx, await tokenFor({ username: 'someone', roles: [] }));
    await overview(boothless).expect(200);
  });
});
