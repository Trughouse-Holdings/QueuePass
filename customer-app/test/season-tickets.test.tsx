import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import {
  event,
  json,
  renderCustomer,
  season,
  stubApi,
  venue,
  fixTimeBeforeFixtures,
} from './helpers';

// Fixed-date fixtures, so the time is fixed before them (spec 030 T011).
fixTimeBeforeFixtures();

/**
 * Spec 042 US1 (FR-001, FR-002; parity SP1–SP3, SL13, SL14; tasks T030): the sub-tabs under the
 * Events heading, and the Season tickets list grouped by sport and team.
 */
afterEach(() => vi.unstubAllGlobals());

const routes = (seasons: unknown = [season()]) =>
  stubApi({
    'GET /events': json([event()]),
    'GET /locations': json([venue()]),
    'GET /seasons': seasons === 'network-error' ? 'network-error' : json(seasons),
  });

const tabs = () => screen.findByRole('navigation', { name: 'Events view' });

describe('the Events sub-tabs (SP1)', () => {
  it.each(['/', '/events'])(
    'marks Single tickets current on %s, with the list unchanged',
    async (at) => {
      routes();
      renderCustomer({ at });
      const nav = await tabs();
      expect(nav).toHaveClass('subtabs');
      const single = within(nav).getByRole('link', { name: 'Single tickets' });
      const seasons = within(nav).getByRole('link', { name: 'Season tickets' });
      expect(single).toHaveAttribute('href', '/events');
      expect(single).toHaveAttribute('aria-current', 'page');
      expect(single).toHaveClass('subtab', 'subtab--active');
      expect(seasons).toHaveAttribute('href', '/events/seasons');
      expect(seasons).not.toHaveAttribute('aria-current');
      expect(seasons).not.toHaveClass('subtab--active');
      // The rest of /events is unchanged: the filters and the event list.
      expect(await screen.findByRole('list', { name: 'Events' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'Events' })).toBeInTheDocument();
    },
  );

  it('keeps no filters on Single tickets', async () => {
    routes();
    renderCustomer({ at: '/events/seasons' });
    expect(within(await tabs()).getByRole('link', { name: 'Single tickets' })).toHaveAttribute(
      'href',
      '/events',
    );
  });

  it('marks Season tickets current on /events/seasons, and Events in the top nav', async () => {
    const { calls } = routes();
    renderCustomer({ at: '/events/seasons' });
    const nav = await tabs();
    const seasons = within(nav).getByRole('link', { name: 'Season tickets' });
    expect(seasons).toHaveAttribute('aria-current', 'page');
    expect(seasons).toHaveClass('subtab--active');
    expect(within(nav).getByRole('link', { name: 'Single tickets' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Events' })).toBeInTheDocument();
    const top = screen.getAllByRole('link', { name: 'Events' })[0];
    expect(top).toHaveClass('navlink--active');
    // Never the event page: no event is read for "seasons".
    await screen.findByRole('heading', { name: 'Basketball' });
    expect(calls.some((c) => c.path.startsWith('/events/'))).toBe(false);
    expect(screen.queryByText('This event is no longer available.')).toBeNull();
  });
});

describe('the Season tickets list (SP2, SP3)', () => {
  it('groups by sport, then team A to Z, Other last', async () => {
    routes([
      season({ id: 'o1', name: 'Concert Series', sport: null, team: null, venueName: 'Hall' }),
      season({ id: 'b1', name: 'Wildcats 2026–27', team: 'wildcats' }),
      season({ id: 'f1', name: 'Bengals 2026', sport: 'FOOTBALL', team: 'Bengals' }),
      season({ id: 'b2', name: 'Cardinals 2026–27', team: 'Cardinals' }),
      season({ id: 'x', name: 'Ended', sport: 'HOCKEY', team: 'Ice', salesOpen: false }),
    ]);
    renderCustomer({ at: '/events/seasons' });

    const h2s = await screen.findAllByRole('heading', { level: 2 });
    expect(h2s.map((h) => h.textContent)).toEqual(['Basketball', 'Football', 'Other']);
    const basketball = screen.getByRole('region', { name: 'Basketball' });
    expect(
      within(basketball)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Cardinals', 'wildcats']);
    // A team's Season card: h4 heading link, games line, price and sales end.
    const card = within(basketball).getByRole('article', { name: 'Cardinals 2026–27' });
    expect(card).toHaveClass('card', 'card--padded', 'season-card');
    expect(within(card).getByRole('heading', { level: 4 })).toHaveTextContent('Cardinals 2026–27');
    expect(within(card).getByRole('link', { name: 'Cardinals 2026–27' })).toHaveAttribute(
      'href',
      '/events/seasons/b2',
    );
    expect(
      within(card).getByText('Season ticket: 3 home games at Alpha Arena'),
    ).toBeInTheDocument();
    expect(within(card).getByText('Pass price').tagName).toBe('DT');
    expect(within(card).getByText('$120.00').tagName).toBe('DD');
    expect(within(card).getByText('Pass sales end').tagName).toBe('DT');
    expect(within(card).getByText('Nov 29, 2026, 7:00 PM EST')).toBeInTheDocument();
    // Other: no team level; the card's heading is an h3.
    const other = screen.getByRole('region', { name: 'Other' });
    const concert = within(other).getByRole('article', { name: 'Concert Series' });
    expect(within(concert).getByRole('heading', { level: 3 })).toHaveTextContent('Concert Series');
    expect(within(concert).getByText('3 events at Hall')).toBeInTheDocument();
    expect(screen.queryByText('Ended')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Hockey' })).toBeNull();
  });

  it('says so when nothing is on sale', async () => {
    routes([season({ salesOpen: false })]);
    renderCustomer({ at: '/events/seasons' });
    expect(await screen.findByText('No season tickets are on sale.')).toBeInTheDocument();
  });

  it('shows the unreachable banner when the Backend is down, as the event list', async () => {
    routes('network-error');
    renderCustomer({ at: '/events/seasons' });
    expect(await screen.findByText("Can't reach the QueuePass service.")).toBeInTheDocument();
    expect(await tabs()).toBeInTheDocument();
  });
});
