import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  fakeClock,
  findOnMap,
  json,
  renderCustomer,
  season,
  seasonMap,
  stubApi,
  fixTimeBeforeFixtures,
} from './helpers';

// Fixed-date fixtures (FIXTURE_NOW is 2026-10-01), so the time is fixed before them.
fixTimeBeforeFixtures();

/**
 * Spec 042 US2 (FR-003 to FR-005; parity SP4–SP6, SL15; research R8, R9; tasks T032): the Season
 * page in each of its states, and the Season map kept current by polling.
 */
let visibility: DocumentVisibilityState = 'visible';
Object.defineProperty(document, 'visibilityState', {
  configurable: true,
  get: () => visibility,
});

afterEach(() => {
  visibility = 'visible';
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const map = seasonMap([{ sectionId: 's-a', name: 'A', rows: 2, seatsPerRow: 3 }]);
const noHold = json({ error: { code: 'NOT_FOUND', message: 'No pass hold.' } }, 404);

const routes = (s: unknown = season(), extra: Record<string, unknown> = {}) =>
  stubApi({
    'GET /seasons/sea1': s instanceof Response ? s : json(s),
    'GET /seasons/sea1/pass-hold': noHold,
    ...map.routes,
    ...(extra as Record<string, Response>),
  });

const purchase = () => screen.findByRole('region', { name: 'Buy a season pass' });
const advance = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const count = (calls: { path: string }[], path: string) =>
  calls.filter((c) => c.path === path).length;

describe('the Season page (SP4)', () => {
  it('shows the details, the events, the purchase section and the way back', async () => {
    const s = season();
    routes(
      season({
        events: [...s.events, { ...s.events[2], id: 'e4', name: 'Game 4', status: 'CANCELLED' }],
      }),
    );
    renderCustomer({ at: '/events/seasons/sea1' });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Cardinals 2026–27' }),
    ).toBeInTheDocument();
    const dl = screen.getByText('Venue').closest('dl')!;
    expect(dl.closest('.card')).not.toHaveClass('card--padded');
    const facts = [...dl.children].map((c) => c.textContent);
    expect(facts).toEqual([
      'Venue',
      'Alpha Arena',
      'Team',
      'Basketball · Louisville Cardinals',
      'Pass sales end',
      'Nov 29, 2026, 7:00 PM EST',
      'Pass price',
      '$120.00',
    ]);
    expect(screen.getByRole('heading', { level: 2, name: 'Events' })).toBeInTheDocument();
    const events = screen.getByRole('list', { name: 'Events in this Season' });
    const items = within(events).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Game 1 · Dec 1, 2026, 6:00 PM EST',
      'Game 2 · Dec 8, 2026, 6:00 PM EST',
      'Game 3 · Dec 15, 2026, 6:00 PM EST',
      'Game 4 · Dec 15, 2026, 6:00 PM EST · Cancelled',
    ]);
    expect(within(items[0]).getByRole('link', { name: 'Game 1' })).toHaveAttribute(
      'href',
      '/events/e1',
    );
    const section = await purchase();
    expect(section).toHaveClass('card', 'card--padded');
    expect(
      within(section).getByText('Choose one seat. You get it at every event of this Season.'),
    ).toBeInTheDocument();
    expect(await findOnMap(/^Section A,/)).toBeInTheDocument();
    expect(within(section).getByText('No seat held yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All season tickets' })).toHaveAttribute(
      'href',
      '/events/seasons',
    );
    // No presale: no note.
    expect(screen.queryByText(/Single tickets for these events go on sale/)).toBeNull();
  });

  it('leaves out the team for a Season without a sport', async () => {
    routes(season({ sport: null, team: null }));
    renderCustomer({ at: '/events/seasons/sea1' });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText('Team')).toBeNull();
  });

  it('says when single tickets go on sale while the presale runs', async () => {
    routes(season({ singleSalesOpenAt: '2026-11-02T16:00:00.000Z' }));
    renderCustomer({ at: '/events/seasons/sea1' });
    expect(
      await screen.findByText(
        'Single tickets for these events go on sale Nov 2, 2026, 11:00 AM EST.',
      ),
    ).toBeInTheDocument();
  });

  it('shows no presale note once single tickets are on sale', async () => {
    routes(season({ singleSalesOpenAt: '2026-09-02T16:00:00.000Z' }));
    renderCustomer({ at: '/events/seasons/sea1' });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText(/Single tickets for these events go on sale/)).toBeNull();
  });

  it('says the Season is no longer on sale when it is not found', async () => {
    routes(json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }, 404));
    renderCustomer({ at: '/events/seasons/sea1' });
    expect(await screen.findByText('This Season is no longer on sale.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All season tickets' })).toHaveAttribute(
      'href',
      '/events/seasons',
    );
    expect(screen.queryByRole('heading', { level: 1, name: /Cardinals/ })).toBeNull();
  });

  it('shows the unreachable banner when the Backend is down', async () => {
    stubApi({ 'GET /seasons/sea1': 'network-error' });
    renderCustomer({ at: '/events/seasons/sea1' });
    expect(await screen.findByText("Can't reach the QueuePass service.")).toBeInTheDocument();
  });
});

describe('the purchase section by state (SP5, R9)', () => {
  it('says only when pass sales ended, with no map or box', async () => {
    const { calls } = routes(season({ salesOpen: false }));
    renderCustomer({ at: '/events/seasons/sea1' });
    const section = await purchase();
    expect(
      within(section).getByText('Pass sales ended Nov 29, 2026, 7:00 PM EST.'),
    ).toBeInTheDocument();
    expect(within(section).queryByText(/Choose one seat/)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Your pass' })).toBeNull();
    expect(screen.queryByRole('group', { name: / map$/ })).toBeNull();
    expect(count(calls, '/seasons/sea1/venue-map')).toBe(0);
  });

  it('says every event was cancelled, which wins over sales ended', async () => {
    const s = season();
    const cancelled = s.events.map((e) => ({ ...e, status: 'CANCELLED' as const }));
    routes(season({ events: cancelled, salesOpen: false }));
    renderCustomer({ at: '/events/seasons/sea1' });
    const section = await purchase();
    expect(
      within(section).getByText('Every event of this Season has been cancelled.'),
    ).toBeInTheDocument();
    expect(within(section).queryByText(/Pass sales ended/)).toBeNull();
    expect(screen.queryByRole('group', { name: / map$/ })).toBeNull();
  });
});

describe('the Season map, kept current by polling (SP6, R8)', () => {
  it('reads the open section every second and the overview and pass hold every 5 seconds', async () => {
    fakeClock();
    const { calls } = routes();
    renderCustomer({ at: '/events/seasons/sea1' });
    fireEvent.click(await findOnMap(/^Section A,/));
    const sectionPath = '/seasons/sea1/venue-map/sections/s-a';
    await waitFor(() => expect(count(calls, sectionPath)).toBe(1));
    const overview0 = count(calls, '/seasons/sea1/venue-map');
    const holds0 = count(calls, '/seasons/sea1/pass-hold');
    expect(overview0).toBeGreaterThanOrEqual(1);
    expect(holds0).toBeGreaterThanOrEqual(1);

    await advance(1_000);
    expect(count(calls, sectionPath)).toBe(2);
    await advance(3_000);
    expect(count(calls, sectionPath)).toBe(5);
    await advance(1_100);
    expect(count(calls, '/seasons/sea1/venue-map')).toBeGreaterThanOrEqual(overview0 + 1);
    expect(count(calls, '/seasons/sea1/pass-hold')).toBeGreaterThanOrEqual(holds0 + 1);
    // No stream.
    expect(calls.some((c) => c.path.includes('stream'))).toBe(false);
  });

  it('stops while the page is hidden and reads at once when it is visible again', async () => {
    fakeClock();
    const { calls } = routes();
    renderCustomer({ at: '/events/seasons/sea1' });
    fireEvent.click(await findOnMap(/^Section A,/));
    const sectionPath = '/seasons/sea1/venue-map/sections/s-a';
    await waitFor(() => expect(count(calls, sectionPath)).toBe(1));

    visibility = 'hidden';
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    const hidden = calls.length;
    await advance(12_000);
    expect(calls.length).toBe(hidden);

    visibility = 'visible';
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(count(calls, sectionPath)).toBe(2));
    expect(count(calls, '/seasons/sea1/venue-map')).toBeGreaterThanOrEqual(2);
  });

  it('backs off after a failed read, 1 second doubling, and goes back to every 5 seconds', async () => {
    fakeClock();
    let failing = true;
    const { calls } = routes(season(), {
      'GET /seasons/sea1/venue-map': () =>
        failing
          ? json({ error: { code: 'X', message: 'down' } }, 503)
          : map.routes['GET /seasons/sea1/venue-map'],
    });
    renderCustomer({ at: '/events/seasons/sea1' });
    const overview = () => count(calls, '/seasons/sea1/venue-map');
    await waitFor(() => expect(overview()).toBe(1));
    // Failed: again after 1 s, then 2 s, then 4 s.
    await advance(999);
    expect(overview()).toBe(1);
    await advance(1);
    expect(overview()).toBe(2);
    await advance(1_999);
    expect(overview()).toBe(2);
    await advance(1);
    expect(overview()).toBe(3);
    failing = false;
    await advance(4_000);
    expect(overview()).toBe(4);
    expect(await findOnMap(/^Section A,/)).toBeInTheDocument();
    // A success: every 5 seconds again.
    await advance(4_999);
    expect(overview()).toBe(4);
    await advance(1);
    expect(overview()).toBe(5);
  });
});
