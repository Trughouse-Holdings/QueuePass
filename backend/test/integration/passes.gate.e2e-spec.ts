import { windowAt as liveWindowAt } from '@queuepass/shared';
import { asAdmin, type Client } from '../setup/authed-request';
import { HOLDER, agent, customer, liveCodeFor } from '../setup/fixtures';
import { resetDb } from '../setup/reset-db';
import { seasonWithSoldPass, type SeasonFixture } from '../setup/season-fixtures';
import { createTestApp, TestContext } from '../setup/test-app';

/**
 * Spec 042 US3 (FR-024, SC-002): a pass's tickets are ordinary tickets. Each is admitted once at
 * its own event, by its code (`017`) and by its rotating code (`018`), is refused at another event
 * of the Season, and is refunded with its own event's cancellation while the others stay valid.
 */
describe('pass tickets at the gate (042 US3)', () => {
  let ctx: TestContext;
  let f: SeasonFixture;
  let c2: Client;
  let gateAgent: Client;
  let pass: {
    id: string;
    orders: { id: string; eventId: string; tickets: { id: string; code: string }[] }[];
  };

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
    gateAgent = await agent(ctx);
    await c2
      .post(`/seasons/${f.seasonId}/pass-hold`)
      .send({ seat: { sectionId: f.layout!.sections['101'], row: 2, seat: 2 } })
      .expect(201);
    pass = (await c2.post(`/seasons/${f.seasonId}/passes`).send({ holderName: HOLDER }).expect(201))
      .body;
    // Time passes: the first game starts in an hour, so its entry window is open (025).
    await ctx.prisma.$executeRaw`
      UPDATE "Event" SET "startsAt" = now() + interval '1 hour',
                         "endsAt" = now() + interval '4 hours',
                         "doorsOpenAt" = now()
      WHERE "id" = ${f.eventIds[0]}::uuid`;
  });
  afterEach(() => ctx.clock.useRealTime());

  const ticketAt = (i: number) => pass.orders[i].tickets[0];
  const lookup = (code: string, gate = f.eventIds[0]) =>
    gateAgent.post(`/events/${gate}/entry/lookup`).send({ code });
  const admit = (ticketId: string, gate = f.eventIds[0]) =>
    gateAgent.post(`/events/${gate}/entry/admit`).send({ ticketId, wholeOrder: false });

  it('admits the ticket once at its own event, by its code', async () => {
    const t = ticketAt(0);
    const found = (await lookup(t.code).expect(200)).body;
    expect(found).toMatchObject({
      ticketId: t.id,
      state: 'ADMITTABLE',
      holderName: HOLDER,
      levelName: 'Lower',
      seat: { section: '101', row: 2, seat: 2 },
      verifiedBy: 'TICKET_CODE',
    });
    await admit(t.id).expect(200);
    expect((await lookup(t.code).expect(200)).body.state).toBe('USED');
    const again = await admit(t.id).expect(409);
    expect(again.body.error.code).toBe('ENTRY_REFUSED');
  });

  it('admits it by its rotating code', async () => {
    const t = ticketAt(0);
    const w = liveWindowAt(Date.now());
    ctx.clock.set(w * 30_000 + 15_000);
    const found = (await lookup(await liveCodeFor(ctx, t.id, w)).expect(200)).body;
    expect(found).toMatchObject({ ticketId: t.id, state: 'ADMITTABLE', verifiedBy: 'LIVE_CODE' });
    await admit(t.id).expect(200);
  });

  it("refuses another event's ticket of the Season at this gate", async () => {
    const other = ticketAt(1);
    expect((await lookup(other.code).expect(200)).body.state).toBe('OTHER_EVENT');
    const res = await admit(other.id).expect(409);
    expect(res.body.error.message).toBe('This ticket is for Season game 2, not this event.');
  });

  it("refunds a ticket with its event's cancellation; the others stay valid", async () => {
    await asAdmin(ctx).post(`/events/${f.eventIds[1]}/cancel`).expect(200);
    const tickets = await ctx.prisma.ticket.findMany({
      where: { order: { seasonPassId: pass.id } },
      include: { order: true },
    });
    const byEvent = new Map(tickets.map((t) => [t.eventId, t]));
    expect(byEvent.get(f.eventIds[1])).toMatchObject({
      status: 'VOID',
      order: { status: 'REFUNDED' },
    });
    for (const id of [f.eventIds[0], f.eventIds[2]]) {
      expect(byEvent.get(id)).toMatchObject({ status: 'VALID', order: { status: 'CONFIRMED' } });
    }
    const stored = await ctx.prisma.seasonPass.findUniqueOrThrow({ where: { id: pass.id } });
    expect(stored.status).toBe('ACTIVE');
    await admit(ticketAt(0).id).expect(200);
  });
});
