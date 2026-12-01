import { describe, it, expect, afterEach, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import type { MyReservation as Reservation } from '@queuepass/shared/web';
import {
  availability,
  event,
  json,
  renderCustomer,
  seatedMap,
  stubApi,
  tier,
  typeHolderName,
  fixTimeBeforeFixtures,
} from './helpers';

// Fixed-date fixtures (FIXTURE_NOW is 2026-10-01), so the time is fixed before them.
fixTimeBeforeFixtures();

/**
 * Spec 042 FR-018, FR-025 (parity SP15; tasks T036): an event's Get tickets while its Season's
 * presale runs, and `409 SEASON_PRESALE` from a purchase on the event page or in the cart.
 */
afterEach(() => vi.unstubAllGlobals());

// 11:00 AM in New York, a month after FIXTURE_NOW.
const OPENS = '2026-11-02T16:00:00.000Z';
const PRESALE_REFUSAL = 'Single tickets for this event go on sale Nov 2, 2026, 11:00 AM EST.';
const presale = (status = 409) =>
  json(
    {
      error: {
        code: 'SEASON_PRESALE',
        message: PRESALE_REFUSAL,
        details: { singleSalesOpenAt: OPENS },
      },
    },
    status,
  );
const getTickets = () => screen.findByRole('region', { name: 'Get tickets' });

describe('Get tickets during a presale (SP15)', () => {
  it('says when single tickets go on sale and links the Season, offering nothing to buy', async () => {
    const { calls } = stubApi({
      'GET /events/e1': json(
        event({ singleSalesOpenAt: OPENS, season: { id: 'sea1', name: 'Cardinals 2026–27' } }),
      ),
      'GET /events/e1/tiers': json([tier({ price: '19.99' }), tier({ id: 't2', price: '35.00' })]),
      'GET /events/e1/availability': json(availability()),
    });
    renderCustomer({ at: '/events/e1' });
    const panel = await getTickets();
    expect(
      await within(panel).findByText('Single tickets on sale from Nov 2, 2026, 11:00 AM EST.'),
    ).toBeInTheDocument();
    expect(
      within(panel).getByRole('heading', { level: 2, name: 'Get tickets' }),
    ).toBeInTheDocument();
    expect(within(panel).getByText('From $19.99')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Buy a season pass' })).toHaveAttribute(
      'href',
      '/events/seasons/sea1',
    );
    expect(within(panel).queryByRole('group', { name: 'Ticket type' })).toBeNull();
    expect(within(panel).queryByRole('combobox', { name: /Quantity/ })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Confirm order' })).toBeNull();
    expect(within(panel).queryByRole('textbox', { name: 'Name on tickets' })).toBeNull();
    expect(calls.some((c) => c.path.includes('/seats/stream'))).toBe(false);
  });

  it('shows no seat map or Choose seats for a seated event, and no link without a Season', async () => {
    const map = seatedMap([{ sectionId: 's-a', name: 'A', rows: 1, seatsPerRow: 2 }]);
    stubApi({
      'GET /events/e1': json(event({ reservedSeating: true, singleSalesOpenAt: OPENS })),
      'GET /events/e1/tiers': json([]),
      'GET /events/e1/availability': json(availability()),
      ...map.routes,
    });
    renderCustomer({ at: '/events/e1' });
    const panel = await getTickets();
    expect(
      await within(panel).findByText('Single tickets on sale from Nov 2, 2026, 11:00 AM EST.'),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Choose seats' })).toBeNull();
    expect(screen.queryByRole('group', { name: / map$/ })).toBeNull();
    expect(within(panel).queryByRole('link', { name: 'Buy a season pass' })).toBeNull();
  });

  it('sells as before once single tickets are on sale', async () => {
    stubApi({
      'GET /events/e1': json(event({ singleSalesOpenAt: '2026-09-02T16:00:00.000Z' })),
      'GET /events/e1/tiers': json([]),
      'GET /events/e1/availability': json(availability()),
    });
    renderCustomer({ at: '/events/e1' });
    expect(await screen.findByRole('button', { name: 'Confirm order' })).toBeInTheDocument();
    expect(screen.queryByText(/Single tickets on sale from/)).toBeNull();
  });

  it("shows a purchase's SEASON_PRESALE refusal in its words, as other 409s", async () => {
    stubApi({
      'GET /events/e1': json(event()),
      'GET /events/e1/tiers': json([]),
      'GET /events/e1/availability': json(availability()),
      'POST /events/e1/orders': presale(),
    });
    renderCustomer({ at: '/events/e1' });
    await typeHolderName();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm order' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(PRESALE_REFUSAL);
  });
});

describe('the cart and a presale (SP15)', () => {
  it("shows SEASON_PRESALE's message on the entry, as other 409s", async () => {
    const r: Reservation = {
      eventId: 'e1',
      tierId: null,
      seats: [
        {
          sectionId: 's-a',
          section: 'A',
          row: 1,
          seat: 5,
          rowLabel: '1',
          seatLabel: '5',
          levelName: 'Standard',
          price: '40.00',
        },
      ],
      createdAt: '2026-10-01T11:59:00.000Z',
      expiresAt: '2026-10-01T12:04:00.000Z',
      secondsLeft: 240,
    };
    stubApi({
      'GET /me/reservations': json([r]),
      'GET /events/e1': json(event({ reservedSeating: true })),
      'GET /me/orders': json([]),
      'POST /events/e1/orders': presale(),
    });
    renderCustomer({ at: '/cart' });
    const entry = await screen.findByRole('region', { name: 'Early Show' });
    await typeHolderName();
    fireEvent.click(within(entry).getByRole('button', { name: 'Buy tickets' }));
    expect(await within(entry).findByRole('alert')).toHaveTextContent(PRESALE_REFUSAL);
  });
});
