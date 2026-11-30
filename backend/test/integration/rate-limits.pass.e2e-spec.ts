import { rateLimitMessage } from '@queuepass/shared';
import type { Response } from 'supertest';
import { as, type Client } from '../setup/authed-request';
import { resetDb } from '../setup/reset-db';
import { seasonWithSoldPass, type SeasonFixture } from '../setup/season-fixtures';
import { createTestApp, TestContext } from '../setup/test-app';
import { tokenFor } from '../setup/tokens';

/**
 * Spec 042 FR-016, SC-004 (research R5): a pass hold is one HOLD attempt and a pass purchase one
 * BUY attempt (`026`), however many events the Season has; the HOLD allowance is the one
 * `reserveSeats` uses; releasing and reading never count. The attempt clock stands still (the
 * fake), so "in 5 seconds" is exact. One customer of its own per case, as the counts outlive it.
 */
describe('pass attempts and the attempt limits (042 FR-016, R5)', () => {
  let ctx: TestContext;
  let f: SeasonFixture;

  beforeAll(async () => {
    ctx = await createTestApp({ attemptLimits: 'defaults' });
  });
  afterAll(async () => {
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    f = await seasonWithSoldPass(ctx, { levels: 2, events: 16, sold: false });
  });

  const customer = async (name: string) =>
    as(ctx, await tokenFor({ username: `rl-pass-${name}`, roles: ['customer'] }));
  const seat = (n: number) => {
    const section = n <= 12 ? '101' : '201';
    const i = (n - 1) % 12;
    return {
      sectionId: f.layout!.sections[section],
      row: Math.floor(i / 4) + 1,
      seat: (i % 4) + 1,
    };
  };
  const hold = (c: Client, n: number) =>
    c.post(`/seasons/${f.seasonId}/pass-hold`).send({ seat: seat(n) });
  const expectRefusal = (r: Response, action: 'HOLD' | 'BUY'): void => {
    expect(r.status).toBe(429);
    const n = r.body.error.details.retryAfterSeconds as number;
    expect(r.body.error).toEqual({
      code: 'RATE_LIMITED',
      message: rateLimitMessage(n),
      details: { action, retryAfterSeconds: n },
    });
  };

  it('counts each 16-event pass hold once: ten in 5 seconds pass, the 11th is 429 HOLD', async () => {
    const c = await customer('ten');
    for (let n = 1; n <= 10; n++) expect((await hold(c, n)).status).toBe(201);
    expectRefusal(await hold(c, 11), 'HOLD');
    // Nothing was held by the refused attempt: the 10th pass hold is still the caller's.
    const live = await ctx.prisma.seasonPassHold.findMany({ where: { endedAt: null } });
    expect(live).toHaveLength(1);
    expect(live[0].seatId).toBe(f.layout!.seat('101', 3, 2));
  });

  it('shares the HOLD allowance with reserveSeats', async () => {
    const c = await customer('shared');
    for (let n = 1; n <= 5; n++) expect((await hold(c, n)).status).toBe(201);
    for (let n = 13; n <= 17; n++) {
      const r = await c
        .post(`/events/${f.eventIds[n - 13]}/reservation`)
        .send({ seats: [seat(n)] });
      expect(r.status).toBe(201);
    }
    expectRefusal(await hold(c, 6), 'HOLD');
    expectRefusal(
      await c.post(`/events/${f.eventIds[0]}/reservation`).send({ seats: [seat(20)] }),
      'HOLD',
    );
  });

  it('never counts releasing, reading the pass hold or the Season map', async () => {
    const c = await customer('reads');
    for (let n = 1; n <= 10; n++) expect((await hold(c, n)).status).toBe(201);
    for (let i = 0; i < 12; i++) {
      expect((await c.get(`/seasons/${f.seasonId}/pass-hold`)).status).toBe(200);
      expect((await c.get(`/seasons/${f.seasonId}/venue-map`)).status).toBe(200);
      expect(
        (await c.get(`/seasons/${f.seasonId}/venue-map/sections/${f.layout!.sections['101']}`))
          .status,
      ).toBe(200);
    }
    for (let i = 0; i < 12; i++) {
      expect((await c.post(`/seasons/${f.seasonId}/pass-hold/release`)).status).toBe(204);
    }
    // Still at the HOLD limit: the next hold is refused, though nothing else was.
    expectRefusal(await hold(c, 12), 'HOLD');
  });

  it('counts each 16-event pass purchase once: three in 5 seconds pass, the 4th is 429 BUY', async () => {
    const ga = await seasonWithSoldPass(ctx, { kind: 'ga', events: 16, sold: false });
    const c = await customer('buys');
    const buy = () =>
      c
        .post(`/seasons/${ga.seasonId}/passes`)
        .send({ holderName: 'Rate Buyer', tierName: 'General' });
    for (let i = 0; i < 3; i++) expect((await buy()).status).toBe(201);
    expectRefusal(await buy(), 'BUY');
    expect(await ctx.prisma.seasonPass.count({ where: { seasonId: ga.seasonId } })).toBe(3);
    // Listing the passes never counts.
    for (let i = 0; i < 12; i++) expect((await c.get('/me/passes')).status).toBe(200);
    // A 16-event hold is still allowed: BUY and HOLD are separate allowances.
    expect((await hold(c, 1)).status).toBe(201);
  });
});
