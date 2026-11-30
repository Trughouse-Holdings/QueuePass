import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen } from '@testing-library/react';
import {
  availability,
  event,
  json,
  renderCustomer,
  stubApi,
  venue,
  fixTimeBeforeFixtures,
} from './helpers';

// Spec 030 (T011): fixed-date fixtures, so the time is fixed before them.
fixTimeBeforeFixtures();

/**
 * Spec 001 US2, spec 003 US3, and spec 006 FR-009: the sign-in gate, wrong-role refusal, and
 * logout, and a Customer app whose only write is placing an order.
 */
afterEach(() => vi.unstubAllGlobals());

const everyRoute = () =>
  stubApi({
    'GET /events': json([event()]),
    'GET /events/e1': json(event()),
    'GET /events/e1/availability': json(availability()),
    'GET /events/e1/tiers': json([]),
    'GET /locations': json([venue()]),
    'GET /locations/v1': json(venue()),
  });

describe('Customer app sign-in', () => {
  it('shows a signed-in customer Events, Venues, and Log out', async () => {
    everyRoute();
    renderCustomer();

    expect(await screen.findByRole('link', { name: 'Events' })).toHaveAttribute('href', '/events');
    expect(screen.getByRole('link', { name: 'Venues' })).toHaveAttribute('href', '/venues');
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
  });

  it('logs out through Keycloak', async () => {
    everyRoute();
    const { um } = renderCustomer();
    (await screen.findByRole('button', { name: 'Log out' })).click();
    await vi.waitFor(() => expect(um.calls).toContain('signoutRedirect'));
    expect(um.calls.indexOf('removeUser')).toBeLessThan(um.calls.indexOf('signoutRedirect'));
  });

  it.each(['queuepass-admin', 'gate-agent'])(
    'refuses a %s user on a venue page and asks the Backend for nothing',
    async (role) => {
      const { calls } = everyRoute();
      renderCustomer({ at: '/venues/v1', roles: [role], username: 'someone' });

      expect(await screen.findByText("Your account can't use this app.")).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
      expect(screen.queryByText('Alpha Arena')).toBeNull();
      expect(calls).toHaveLength(0);
    },
  );

  // Issue #37: the refusal wears the shared theme (spec 012), not the browser's defaults.
  it('shows the wrong-role page in the shared theme', async () => {
    everyRoute();
    renderCustomer({ at: '/venues/v1', roles: ['queuepass-admin'], username: 'someone' });
    const text = await screen.findByText("Your account can't use this app.");
    expect(screen.getByRole('main')).toHaveClass('main');
    expect(text.closest('.app .main .card')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Log out' })).toHaveClass('btn', 'btn--primary');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      "Your account can't use this app.",
    );
  });

  it('shows a signed-out visitor nothing but "Signing in…"', () => {
    const { calls } = everyRoute();
    renderCustomer({ at: '/venues/v1', signedIn: false });

    expect(screen.getByText('Signing in…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

// Spec 021 FR-003 (research R10): the name a customer signs in to is the name the app shows.
describe('Customer app name', () => {
  it('reads "QueuePass Tickets" in its header', async () => {
    everyRoute();
    renderCustomer();
    const brand = await screen.findByText('QueuePass Tickets');
    expect(brand).toHaveClass('brand');
  });

  it('reads "QueuePass Tickets" in its browser tab title', () => {
    // Vitest runs each workspace from its own folder (customer-app/).
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toMatch(/<title>QueuePass Tickets<\/title>/);
  });
});

describe('Customer app changes no venue, event, or tier (spec 003 US3-1; spec 006 FR-009)', () => {
  // Issue #118: each page is checked once everything it loads has arrived. The event page loads
  // its Get tickets form (availability and tiers) after the event itself, so "Alpha Arena" alone
  // was not enough: the check passed only when it ran before the form appeared.
  const loaded: Record<string, () => Promise<unknown>> = {
    '/': () => screen.findByRole('link', { name: 'Early Show' }),
    '/events/e1': () => screen.findByRole('textbox', { name: 'Name on tickets' }),
    '/venues': () => screen.findByRole('link', { name: 'Alpha Arena' }),
    '/venues/v1': () => screen.findByRole('link', { name: 'Early Show' }),
  };

  it.each(Object.keys(loaded))('offers no change control at %s and sends only GETs', async (at) => {
    const { calls } = everyRoute();
    renderCustomer({ at });

    await loaded[at]();
    expect(screen.getAllByText(/Alpha Arena/)).not.toHaveLength(0);
    const changeWord = /\b(add|new|edit|save|delete|schedule|create|update|remove)\b/i;
    expect(screen.queryAllByRole('button', { name: changeWord })).toHaveLength(0);
    // Spec 013: an address link says it "opens Google Maps in a new tab"; "new" there is
    // not a change control, so links to Google Maps are left out.
    const changeLinks = screen
      .queryAllByRole('link', { name: changeWord })
      .filter((l) => !(l.getAttribute('href') ?? '').startsWith('https://www.google.com/maps/'));
    expect(changeLinks).toHaveLength(0);
    // Spec 017 FR-001: the one text field is the buyer's name for their own order, which
    // changes no venue, event, or tier.
    const nameField = screen.queryByRole('textbox', { name: 'Name on tickets' });
    expect(screen.queryAllByRole('textbox').filter((t) => t !== nameField)).toHaveLength(0);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('shows a plain message for an unknown address', async () => {
    everyRoute();
    renderCustomer({ at: '/nowhere' });
    expect(await screen.findByText('Page not found.')).toBeInTheDocument();
  });
});

describe('Spec 042 routes (SP1, R14)', () => {
  it('opens Season tickets at /events/seasons, never the event page', async () => {
    const { calls } = everyRoute();
    // Any Season list will do; the route must not read an event called "seasons".
    renderCustomer({ at: '/events/seasons' });
    expect(
      await screen.findByRole('navigation', { name: 'Events view' }),
    ).toBeInTheDocument();
    await vi.waitFor(() => expect(calls.some((c) => c.path === '/seasons')).toBe(true));
    expect(calls.some((c) => c.path === '/events/seasons')).toBe(false);
    expect(screen.queryByText('This event is no longer available.')).toBeNull();
  });
});
