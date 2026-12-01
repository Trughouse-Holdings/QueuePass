// Spec 042 quickstart S1, S3, S6: Season tickets, buying a seated pass and admitting one of its
// tickets at the Ticket Booth, and the presale. Tagged `@customer`, so each runs against the React
// Customer app and, in the `customer-rust` project, the Rust Customer app (FR-026, FR-027). Seasons
// are made through the API (research R13), never through the Admin app; each test makes its own
// venue, layout and events, so no test touches the demo's Season or another test's.
import { expect, test } from '../fixtures/customer-app';
import { type Browser, type TestInfo } from '@playwright/test';
import { adminFor, agentFor, customerFor } from '../fixtures/apps';
import {
  addTier,
  apiFor,
  createEvent,
  createLayout,
  createVenue,
  seasonOnSale,
  type Api,
  type Event,
  type LayoutDetail,
  type Location,
} from '../fixtures/api';
import { PLACES, nextMinute, startsInHours, uniqueName } from '../fixtures/data';
import { signIn } from '../fixtures/sign-in';

const DAY = 24;

/** A venue of the test's own with a one-level, one-section layout. */
async function seatedVenue(
  api: Api,
  name: string,
): Promise<{ venue: Location; layout: LayoutDetail }> {
  const venue = await createVenue(api, PLACES.louisville, `${name} arena`);
  const layout = await createLayout(api, venue, {
    name: `${name} plan`,
    levels: [{ name: 'Standard', color: 'blue' }],
    sections: [{ name: 'A', rows: 2, seatsPerRow: 6, level: 'Standard' }],
  });
  return { venue, layout };
}

/** Seated games at the venue, each starting `hours` from now, three hours long. */
async function games(
  api: Api,
  venue: Location,
  layout: LayoutDetail,
  name: string,
  hours: number[],
): Promise<Event[]> {
  const out: Event[] = [];
  for (const [i, h] of hours.entries()) {
    out.push(
      await createEvent(api, venue, {
        name: `${name} game ${i + 1}`,
        startsAt: startsInHours(h),
        endsAt: startsInHours(h + 3),
        seating: { layout, prices: { Standard: '30.00' } },
      }),
    );
  }
  return out;
}

/** General-admission shows at the venue, each with a "General" ticket type. */
async function shows(api: Api, venue: Location, name: string, hours: number[]): Promise<Event[]> {
  const out: Event[] = [];
  for (const [i, h] of hours.entries()) {
    const event = await createEvent(api, venue, {
      name: `${name} show ${i + 1}`,
      startsAt: startsInHours(h),
      endsAt: startsInHours(h + 3),
      // Within the venue's seats (its layout has 12): a ticket capacity can't exceed them.
      capacity: 10,
    });
    await addTier(api, event, { name: 'General', price: '20.00', quantity: 10 });
    out.push(event);
  }
  return out;
}

const adminApi = (browser: Browser, testInfo: TestInfo) =>
  apiFor(browser, 'admin', adminFor(testInfo));

test(
  '042 S3: a customer buys a seated pass, and one of its tickets is admitted at the Ticket Booth',
  { tag: '@customer' },
  async ({ customerApp, browser, page }, testInfo) => {
    test.setTimeout(150_000);
    const name = uniqueName(testInfo, 'pass gate');
    const seasonName = `${name} season`;
    const admin = await adminApi(browser, testInfo);
    const { venue, layout } = await seatedVenue(admin.api, name);
    // The first game starts in an hour, so its entry window is open (spec 025); pass sales end at
    // its start.
    const [first, second] = await games(admin.api, venue, layout, name, [1, DAY * 7]);
    const season = await seasonOnSale(admin.api, venue, {
      name: seasonName,
      layout,
      events: [first!, second!],
      prices: { Standard: '55.00' },
      salesEndAt: new Date(first!.startsAt),
    });
    await admin.close();

    // The customer picks a seat on the Season page.
    await signIn(page, customerApp, customerFor(testInfo, 17), `/events/seasons/${season.id}`);
    await expect(page.getByRole('heading', { level: 1, name: seasonName })).toBeVisible();
    const purchase = page.getByRole('region', { name: 'Buy a season pass' });
    const map = purchase.getByRole('group', { name: `${layout.name} map` });
    await map.getByRole('button', { name: /^Section A, / }).click();
    const seat = map.getByRole('button', { name: /^Row 1, Seat 3, / });
    await seat.click();
    await expect(seat).toHaveAccessibleName(/held by you$/);

    // Buy pass waits for a valid name, and says so.
    const box = page.getByRole('region', { name: 'Your pass' });
    await expect(box).toContainText('Section A, Row 1, Seat 3, Standard, $55.00');
    await expect(box).toContainText('For 2 events');
    await expect(box.getByRole('timer')).toHaveText(/^Time left: [45]:\d\d$/);
    const buyPass = box.getByRole('button', { name: 'Buy pass' });
    const needsName = box.getByText('Enter the name on tickets above to buy.');
    await expect(buyPass).toBeDisabled();
    await expect(needsName).toBeVisible();
    await expect(buyPass).toHaveAttribute('aria-describedby', 'pass-needs-name');
    await box.getByLabel('Name on tickets').fill('Jordan Lee');
    await expect(needsName).toHaveCount(0);
    await expect(buyPass).toBeEnabled();
    await buyPass.click();

    const bought = page.getByRole('region', { name: 'Pass bought' });
    await expect(bought).toContainText(seasonName);
    await expect(bought).toContainText('Name on tickets: Jordan Lee');
    await expect(bought).toContainText('Total: $55.00');
    const passTickets = bought.getByRole('list', { name: 'Tickets in this pass' });
    await expect(passTickets.getByRole('listitem')).toHaveCount(2);
    // FR-012: the pass price split evenly over the two games.
    for (const game of [first!, second!]) {
      await expect(passTickets.getByRole('listitem').filter({ hasText: game.name })).toContainText(
        '$27.50',
      );
    }

    // My tickets: the first game's card says Season pass; its ticket's code is read off it.
    await bought.getByRole('link', { name: 'Go to My tickets' }).click();
    const order = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: first!.name }) });
    await expect(order).toContainText('Season pass');
    await expect(order).toContainText(seasonName);
    const secondOrder = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: second!.name }) });
    await expect(secondOrder).toContainText('Season pass');
    await expect(secondOrder).toContainText(seasonName);
    const line = await order
      .getByRole('list', { name: 'Tickets' })
      .getByRole('listitem')
      .first()
      .textContent();
    // A seated ticket's line is "{code}, {seat}, {level}, {price}: …" (spec 038).
    const code = /^([A-Z2-9]{12})[,:]/.exec(line ?? '')?.[1];
    expect(code, `a ticket code in "${line}"`).toBeTruthy();

    // A gate agent at the first game: admitted, then already used.
    const gate = await (await browser.newContext()).newPage();
    try {
      await signIn(gate, 'booth', agentFor(testInfo, 1));
      await gate.getByRole('button', { name: new RegExp(`^${first!.name} · `) }).click();
      const field = gate.getByLabel('Ticket code');
      const result = gate.getByRole('status');
      await field.fill(code!);
      await gate.getByRole('button', { name: 'Look up', exact: true }).click();
      await expect(result).toContainText(
        'Check a government-issued photo ID that shows: Jordan Lee',
      );
      await result.getByRole('button', { name: 'Admit', exact: true }).click();
      await expect(result).toContainText('✓ Admitted');
      await field.fill(code!);
      await gate.getByRole('button', { name: 'Look up', exact: true }).click();
      await expect(result).toContainText('✕ Already used at ');
    } finally {
      await gate.context().close();
    }
  },
);

test(
  '042 S1: Season tickets groups Seasons by sport and team, with Other last',
  { tag: '@customer' },
  async ({ customerApp, browser, page }, testInfo) => {
    test.setTimeout(180_000);
    const name = uniqueName(testInfo, 'season groups');
    const admin = await adminApi(browser, testInfo);
    const { venue, layout } = await seatedVenue(admin.api, name);
    const salesEndAt = startsInHours(DAY * 2);
    // Two Basketball teams: Bravo's Season is made first, but "alpha" sorts first ignoring case.
    const bravo = await seasonOnSale(admin.api, venue, {
      name: `${name} Bravo season`,
      team: `${name} Bravo`,
      layout,
      events: await games(admin.api, venue, layout, `${name} bravo`, [DAY * 3, DAY * 4]),
      prices: { Standard: '40.00' },
      salesEndAt,
    });
    const alpha = await seasonOnSale(admin.api, venue, {
      name: `${name} alpha season`,
      team: `${name} alpha`,
      layout,
      events: await games(admin.api, venue, layout, `${name} alpha`, [DAY * 5, DAY * 6]),
      prices: { Standard: '60.00' },
      salesEndAt,
    });
    const other = await seasonOnSale(admin.api, venue, {
      name: `${name} concert series`,
      kind: 'ga',
      sport: null,
      team: null,
      events: await shows(admin.api, venue, name, [DAY * 7, DAY * 8]),
      tierPrices: { General: '35.00' },
      salesEndAt,
    });
    // Its pass sales end a few seconds after it is put on sale.
    const ended = await seasonOnSale(admin.api, venue, {
      name: `${name} ended season`,
      team: `${name} alpha`,
      layout,
      events: await games(admin.api, venue, layout, `${name} ended`, [DAY * 9, DAY * 10]),
      prices: { Standard: '50.00' },
      salesEndAt: nextMinute(),
    });
    await admin.close();

    await signIn(page, customerApp, customerFor(testInfo, 13), '/events');
    const tabs = page.getByRole('navigation', { name: 'Events view' });
    await expect(tabs.getByRole('link', { name: 'Single tickets' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await tabs.getByRole('link', { name: 'Season tickets' }).click();
    await expect(page).toHaveURL(/\/events\/seasons$/);
    await expect(tabs.getByRole('link', { name: 'Season tickets' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    // Basketball: this test's two teams, A to Z ignoring case, each with its Season.
    const basketball = page.getByRole('region', { name: 'Basketball', exact: true });
    await expect(basketball.getByRole('link', { name: alpha.name, exact: true })).toBeVisible();
    await expect(basketball.getByRole('link', { name: bravo.name, exact: true })).toBeVisible();
    const teams = (await basketball.getByRole('heading', { level: 3 }).allTextContents()).filter(
      (t) => t.startsWith(name),
    );
    expect(teams).toEqual([`${name} alpha`, `${name} Bravo`]);
    const card = basketball.getByRole('article', { name: alpha.name });
    await expect(card).toContainText('Season ticket: 2 home games at');
    await expect(card).toContainText('$60.00');

    // Other comes last, with the Season without a sport.
    const groups = await page.getByRole('heading', { level: 2 }).allTextContents();
    expect(groups.at(-1)).toBe('Other');
    const otherGroup = page.getByRole('region', { name: 'Other', exact: true });
    await expect(otherGroup.getByRole('article', { name: other.name })).toContainText(
      '2 events at',
    );

    // Once its sales have ended, the ended Season is not listed.
    await expect
      .poll(() => Date.now() > new Date(ended.salesEndAt).getTime() + 1_000, { timeout: 90_000 })
      .toBe(true);
    await page.reload();
    await expect(basketball.getByRole('link', { name: alpha.name, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: ended.name, exact: true })).toHaveCount(0);
  },
);

test(
  '042 S6: during a presale the event page offers no single tickets and links to the pass',
  { tag: '@customer' },
  async ({ customerApp, browser, page }, testInfo) => {
    const name = uniqueName(testInfo, 'presale');
    const admin = await adminApi(browser, testInfo);
    const { venue, layout } = await seatedVenue(admin.api, name);
    const [first, second] = await games(admin.api, venue, layout, name, [DAY * 5, DAY * 6]);
    const season = await seasonOnSale(admin.api, venue, {
      name: `${name} season`,
      layout,
      events: [first!, second!],
      prices: { Standard: '50.00' },
      salesEndAt: new Date(first!.startsAt),
      singleSalesOpenAt: startsInHours(DAY),
    });
    await admin.close();

    await signIn(page, customerApp, customerFor(testInfo, 18), `/events/${first!.id}`);
    const tickets = page.getByRole('region', { name: 'Get tickets' });
    await expect(tickets.getByText(/^Single tickets on sale from .+\.$/)).toBeVisible();
    await expect(tickets.getByRole('button', { name: 'Choose seats' })).toHaveCount(0);
    await expect(tickets.getByRole('button', { name: /^Confirm order/ })).toHaveCount(0);
    await expect(tickets.getByRole('group', { name: `${layout.name} map` })).toHaveCount(0);
    await tickets.getByRole('link', { name: 'Buy a season pass' }).click();
    await expect(page).toHaveURL(new RegExp(`/events/seasons/${season.id}$`));
    await expect(page.getByRole('heading', { level: 1, name: season.name })).toBeVisible();
    await expect(page.getByText(/^Single tickets for these events go on sale .+\.$/)).toBeVisible();
  },
);
