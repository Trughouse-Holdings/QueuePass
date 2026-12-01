import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  fakeClock,
  findOnMap,
  json,
  order,
  passHold,
  renderCustomer,
  season,
  seasonMap,
  seatOf,
  stubApi,
  fixTimeBeforeFixtures,
  type PassHoldFixture,
  type SeasonFixture,
} from './helpers';

// Fixed-date fixtures (FIXTURE_NOW is 2026-10-01), so the time is fixed before them.
fixTimeBeforeFixtures();

/**
 * Spec 042 US3, US4 (FR-020 to FR-023; parity SP7–SP14, SL15, SL16; tasks T034): holding a seat
 * for a pass, the Your pass box, buying the pass, each refusal, and general admission (SP11).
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

const map = seasonMap([{ sectionId: 's-a', name: 'A', rows: 2, seatsPerRow: 4 }]);
const notFound = () => json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }, 404);
const refusal = (status: number, code: string, message: string, details?: unknown) =>
  json({ error: { code, message, ...(details ? { details } : {}) } }, status);

type Seat = { sectionId: string; row: number; seat: number };
type Reply = Response | ((req: Request) => Response | Promise<Response>) | 'network-error';

/**
 * The Backend's pass hold for Season `sea1`: each hold replaces the one held (201; 200 for the
 * same seat), release ends it (204). With `manual`, a hold's answer waits for `answer()`.
 */
function passBackend(opts: { secondsLeft?: number; manual?: boolean; price?: string } = {}) {
  let hold: PassHoldFixture | null = null;
  let n = 0;
  const waiting: (() => void)[] = [];
  const later = (make: () => Response): Promise<Response> =>
    opts.manual
      ? new Promise((resolve) => waiting.push(() => resolve(make())))
      : Promise.resolve(make());
  return {
    get hold() {
      return hold;
    },
    set hold(h: PassHoldFixture | null) {
      hold = h;
    },
    answer: async () => {
      await vi.waitFor(() => {
        if (waiting.length === 0) throw new Error('no answer is waiting');
      });
      await act(async () => waiting.shift()?.());
    },
    routes: {
      'GET /seasons/sea1/pass-hold': () => (hold ? json(hold) : notFound()),
      'POST /seasons/sea1/pass-hold': async (req: Request) => {
        const { seat } = (await req.json()) as { seat: Seat };
        return later(() => {
          const same = hold && hold.seat.row === seat.row && hold.seat.seat === seat.seat;
          if (!same) {
            n += 1;
            hold = passHold({
              id: `ph${n}`,
              seat: {
                section: 'A',
                row: seat.row,
                seat: seat.seat,
                rowLabel: String(seat.row),
                seatLabel: String(seat.seat),
              },
              price: opts.price ?? '120.00',
              secondsLeft: opts.secondsLeft ?? 300,
            });
          }
          return json(hold, same ? 200 : 201);
        });
      },
      'POST /seasons/sea1/pass-hold/release': () => {
        hold = null;
        return new Response(null, { status: 204 });
      },
    } as Record<string, Reply>,
  };
}

/** The pass bought: one order per event, each one ticket, the price split. */
const pass = (over: Record<string, unknown> = {}) => ({
  id: 'pass1',
  seasonId: 'sea1',
  seasonName: 'Cardinals 2026–27',
  holderName: 'Jordan Lee',
  seat: { section: 'A', row: 1, seat: 2, rowLabel: '1', seatLabel: '2' },
  levelName: 'Standard',
  tierName: null,
  totalPrice: '120.00',
  status: 'ACTIVE',
  createdAt: '2026-10-01T12:01:00.000Z',
  refundedAt: null,
  orders: (['e1', 'e2', 'e3'] as const).map((eventId, i) =>
    order({
      id: `o${i + 1}`,
      eventId,
      quantity: 1,
      unitPrice: '40.00',
      totalPrice: '40.00',
      tickets: [
        {
          id: `k${i + 1}`,
          code: `CODE${i + 1}`,
          status: 'VALID',
          checkedInAt: null,
          seat: { section: 'A', row: 1, seat: 2, rowLabel: '1', seatLabel: '2' },
          price: '40.00',
          levelName: 'Standard',
        },
      ],
    }),
  ),
  ...over,
});

const setup = (
  extra: Record<string, Reply> = {},
  b = passBackend(),
  s: SeasonFixture | (() => Response) = season(),
) => {
  const api = stubApi({
    'GET /seasons/sea1': typeof s === 'function' ? s : json(s),
    ...map.routes,
    ...b.routes,
    ...extra,
  });
  return { ...api, b };
};

const box = () => screen.findByRole('region', { name: 'Your pass' });
const openA = async () => {
  fireEvent.click(await findOnMap(/^Section A,/));
  await within(await screen.findByRole('group', { name: / map$/ })).findAllByRole('button', {
    name: /^Row /,
  });
};
const posts = (calls: { method: string; path: string; body: unknown }[], path: string) =>
  calls.filter((c) => c.method === 'POST' && c.path === path);
const reads = (calls: { method: string; path: string }[], path: string) =>
  calls.filter((c) => c.method === 'GET' && c.path === path).length;
const advance = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const nameField = () => screen.findByRole('textbox', { name: 'Name on tickets' });
const buyButton = () => screen.findByRole('button', { name: 'Buy pass' });
const typeName = async (name = 'Jordan Lee') =>
  fireEvent.change(await nameField(), { target: { value: name } });

const RAN_OUT =
  'Your hold ran out, so the seat was released. You can hold it again in 2 minutes, or pick another seat now.';
const SEASON_CHANGED = 'Your hold ended because the Season changed. Pick a seat again.';

describe('holding a seat for the pass (SP7, SP8)', () => {
  it('holds an open seat, shows it in the Your pass box and as held by you, and reads the map again', async () => {
    const { calls } = setup();
    renderCustomer({ at: '/events/seasons/sea1' });
    await openA();
    const overviews = reads(calls, '/seasons/sea1/venue-map');
    fireEvent.click(seatOf(1, 2));

    const yours = await box();
    expect(
      await within(yours).findByText('Section A, Row 1, Seat 2, Standard, $120.00'),
    ).toBeInTheDocument();
    expect(posts(calls, '/seasons/sea1/pass-hold')[0].body).toEqual({
      seat: { sectionId: 's-a', row: 1, seat: 2 },
    });
    expect(within(yours).getByText('For 3 events')).toBeInTheDocument();
    expect(within(yours).getByRole('timer')).toHaveTextContent('Time left: 5:00');
    expect(within(yours).getByRole('button', { name: 'Release seat' })).toBeInTheDocument();
    expect(seatOf(1, 2)).toHaveAccessibleName(/held by you$/);
    await waitFor(() => expect(reads(calls, '/seasons/sea1/venue-map')).toBeGreaterThan(overviews));
    expect(within(yours).queryByText('No seat held yet.')).toBeNull();
  });

  it('replaces the hold when another open seat is clicked', async () => {
    const { calls } = setup();
    renderCustomer({ at: '/events/seasons/sea1' });
    await openA();
    fireEvent.click(seatOf(1, 2));
    await within(await box()).findByText(/Seat 2, Standard/);
    fireEvent.click(seatOf(2, 3));
    expect(
      await within(await box()).findByText('Section A, Row 2, Seat 3, Standard, $120.00'),
    ).toBeInTheDocument();
    expect(posts(calls, '/seasons/sea1/pass-hold').map((c) => c.body)).toEqual([
      { seat: { sectionId: 's-a', row: 1, seat: 2 } },
      { seat: { sectionId: 's-a', row: 2, seat: 3 } },
    ]);
  });

  it('sends nothing for a click on the held seat', async () => {
    const { calls } = setup();
    renderCustomer({ at: '/events/seasons/sea1' });
    await openA();
    fireEvent.click(seatOf(1, 2));
    await within(await box()).findByText(/Seat 2, Standard/);
    fireEvent.click(seatOf(1, 2));
    await act(async () => undefined);
    expect(posts(calls, '/seasons/sea1/pass-hold')).toHaveLength(1);
  });

  it('sends one request at a time: a click while one is in flight is ignored', async () => {
    const b = passBackend({ manual: true });
    const { calls } = setup({}, b);
    renderCustomer({ at: '/events/seasons/sea1' });
    await openA();
    fireEvent.click(seatOf(1, 2));
    fireEvent.click(seatOf(2, 3));
    await b.answer();
    expect(await within(await box()).findByText(/Row 1, Seat 2/)).toBeInTheDocument();
    expect(posts(calls, '/seasons/sea1/pass-hold')).toHaveLength(1);
  });

  it('restores a live hold on load, its countdown from secondsLeft', async () => {
    const b = passBackend();
    b.hold = passHold({ secondsLeft: 125 });
    setup({}, b);
    renderCustomer({ at: '/events/seasons/sea1' });
    const yours = await box();
    expect(
      await within(yours).findByText('Section A, Row 1, Seat 2, Standard, $120.00'),
    ).toBeInTheDocument();
    expect(within(yours).getByRole('timer')).toHaveTextContent('2:05');
  });

  it('says "No seat held yet." without a hold', async () => {
    setup();
    renderCustomer({ at: '/events/seasons/sea1' });
    expect(await within(await box()).findByText('No seat held yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Buy pass' })).toBeNull();
  });
});

describe('the countdown and the end of a hold (SP8, SP10)', () => {
  it('warns at 1 minute, and at 0 empties the box with the run-out alert', async () => {
    fakeClock();
    const b = passBackend({ secondsLeft: 62 });
    const { calls } = setup({}, b);
    renderCustomer({ at: '/events/seasons/sea1' });
    await openA();
    fireEvent.click(seatOf(1, 2));
    const yours = await box();
    await within(yours).findByText(/Seat 2, Standard/);
    expect(within(yours).getByRole('status')).toHaveTextContent('');
    await advance(3_000);
    expect(within(yours).getByRole('status')).toHaveTextContent('1 minute left to buy your pass.');
    // The Backend lets it run out too, at the same moment.
    await advance(58_500);
    b.hold = null;
    const overviews = reads(calls, '/seasons/sea1/venue-map');
    await advance(1_000);
    expect(within(await box()).getByText('No seat held yet.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(RAN_OUT);
    expect(screen.queryByText(SEASON_CHANGED)).toBeNull();
    expect(reads(calls, '/seasons/sea1/venue-map')).toBeGreaterThan(overviews);
    // Until the next hold.
    fireEvent.click(seatOf(2, 1));
    await within(await box()).findByText(/Row 2, Seat 1/);
    expect(screen.queryByText(RAN_OUT)).toBeNull();
  });

  it('finds the hold gone with time left on the 5-second read: says the Season changed and reads it again', async () => {
    fakeClock();
    const b = passBackend();
    b.hold = passHold();
    const { calls } = setup({}, b);
    renderCustomer({ at: '/events/seasons/sea1' });
    await within(await box()).findByText(/Seat 2, Standard/);
    const seasons = reads(calls, '/seasons/sea1');
    b.hold = null;
    await advance(5_100);
    expect(await screen.findByText(SEASON_CHANGED)).toHaveClass('banner', 'banner--error');
    expect(screen.getByText(SEASON_CHANGED)).toHaveAttribute('role', 'alert');
    expect(within(await box()).getByText('No seat held yet.')).toBeInTheDocument();
    await waitFor(() => expect(reads(calls, '/seasons/sea1')).toBeGreaterThan(seasons));
  });

  it('Release seat ends the hold, empties the box and reads the map again', async () => {
    const { calls } = setup();
    renderCustomer({ at: '/events/seasons/sea1' });
    await openA();
    fireEvent.click(seatOf(1, 2));
    const yours = await box();
    await within(yours).findByText(/Seat 2, Standard/);
    const overviews = reads(calls, '/seasons/sea1/venue-map');
    fireEvent.click(within(yours).getByRole('button', { name: 'Release seat' }));
    expect(await within(yours).findByText('No seat held yet.')).toBeInTheDocument();
    expect(posts(calls, '/seasons/sea1/pass-hold/release')).toHaveLength(1);
    await waitFor(() => expect(reads(calls, '/seasons/sea1/venue-map')).toBeGreaterThan(overviews));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Buy pass (SP9, SP12, SP13)', () => {
  const held = () => {
    const b = passBackend();
    b.hold = passHold();
    return b;
  };

  it('is disabled with the needs-name line until the name is valid', async () => {
    setup({}, held());
    renderCustomer({ at: '/events/seasons/sea1' });
    const buy = await buyButton();
    expect(buy).toBeDisabled();
    const note = screen.getByText('Enter the name on tickets above to buy.');
    expect(note).toHaveClass('note');
    expect(note).toHaveAttribute('id', 'pass-needs-name');
    expect(buy).toHaveAttribute('aria-describedby', 'pass-needs-name');
    // The same field as the cart's.
    expect(
      screen.getByText(
        "Your name, as on the photo ID you'll show at the gate. It goes on every ticket.",
      ),
    ).toBeInTheDocument();
    await typeName('1234');
    fireEvent.blur(await nameField());
    expect(
      screen.getByText('The name on the tickets must contain at least one letter.'),
    ).toBeInTheDocument();
    expect(await buyButton()).toBeDisabled();
    await typeName();
    expect(await buyButton()).toBeEnabled();
    expect(screen.queryByText('Enter the name on tickets above to buy.')).toBeNull();
    expect(await buyButton()).not.toHaveAttribute('aria-describedby');
  });

  it('buys the pass with one request id and shows Pass bought', async () => {
    const { calls } = setup({ 'POST /seasons/sea1/passes': json(pass(), 201) }, held());
    renderCustomer({ at: '/events/seasons/sea1' });
    await typeName();
    fireEvent.click(await buyButton());

    const bought = await screen.findByRole('region', { name: 'Pass bought' });
    const [buy] = posts(calls, '/seasons/sea1/passes');
    expect(buy.body).toEqual({ holderName: 'Jordan Lee', requestId: expect.any(String) });
    expect(
      within(bought).getByRole('heading', { level: 2, name: 'Pass bought' }),
    ).toBeInTheDocument();
    expect(within(bought).getByText('Cardinals 2026–27')).toBeInTheDocument();
    expect(within(bought).getByText('Section A, Row 1, Seat 2, Standard')).toBeInTheDocument();
    expect(within(bought).getByText('Name on tickets: Jordan Lee')).toBeInTheDocument();
    expect(within(bought).getByText('Total: $120.00')).toBeInTheDocument();
    expect(within(bought).queryByText(/The price changed/)).toBeNull();
    const tickets = within(bought).getByRole('list', { name: 'Tickets in this pass' });
    expect(
      within(tickets)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Game 1 · Dec 1, 2026, 6:00 PM EST · $40.00',
      'Game 2 · Dec 8, 2026, 6:00 PM EST · $40.00',
      'Game 3 · Dec 15, 2026, 6:00 PM EST · $40.00',
    ]);
    expect(within(bought).getByRole('link', { name: 'Go to My tickets' })).toHaveAttribute(
      'href',
      '/my-tickets',
    );
    // In place of the purchase section.
    expect(screen.queryByRole('region', { name: 'Buy a season pass' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Your pass' })).toBeNull();
  });

  it('says the price changed when the pass cost other than shown', async () => {
    setup({ 'POST /seasons/sea1/passes': json(pass({ totalPrice: '150.00' }), 201) }, held());
    renderCustomer({ at: '/events/seasons/sea1' });
    await typeName();
    fireEvent.click(await buyButton());
    expect(
      await screen.findByText('The price changed to $150.00 before your purchase.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Total: $150.00')).toBeInTheDocument();
  });

  it('shows the unknown outcome on no answer, and Check again repeats the same request id', async () => {
    let first = true;
    const { calls } = setup(
      {
        'POST /seasons/sea1/passes': () => {
          if (first) {
            first = false;
            throw new TypeError('Failed to fetch');
          }
          return json(pass(), 200);
        },
      },
      held(),
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    await typeName();
    fireEvent.click(await buyButton());
    const unknown = await screen.findByText("We couldn't confirm whether your order went through.");
    expect(
      within(unknown.closest('[role="alert"]') as HTMLElement).getByRole('link', {
        name: 'My tickets',
      }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('region', { name: 'Pass bought' })).toBeInTheDocument();
    const [a, b] = posts(calls, '/seasons/sea1/passes');
    expect((a.body as { requestId: string }).requestId).toBe(
      (b.body as { requestId: string }).requestId,
    );
  });

  it('a name typed while the outcome is unknown changes nothing: Check again repeats the first request', async () => {
    let first = true;
    const { calls } = setup(
      {
        'POST /seasons/sea1/passes': () => {
          if (first) {
            first = false;
            throw new TypeError('Failed to fetch');
          }
          return json(pass(), 200);
        },
      },
      held(),
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    await typeName();
    fireEvent.click(await buyButton());
    await screen.findByText("We couldn't confirm whether your order went through.");
    expect(await nameField()).toBeDisabled();
    await typeName('Someone Else');
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    const bought = await screen.findByRole('region', { name: 'Pass bought' });
    expect(within(bought).queryByText(/The price changed/)).toBeNull();
    const [a, b] = posts(calls, '/seasons/sea1/passes');
    expect(b.body).toEqual(a.body);
    expect(b.body).toEqual({ holderName: 'Jordan Lee', requestId: expect.any(String) });
  });
});

describe('refusals (SP14)', () => {
  it("shows a hold's refusal above the box, and reads the map again", async () => {
    const { calls } = setup({
      'POST /seasons/sea1/pass-hold': refusal(
        409,
        'SEAT_TAKEN',
        'Section A, Row 1, Seat 2 is taken.',
      ),
    });
    renderCustomer({ at: '/events/seasons/sea1' });
    await openA();
    const overviews = reads(calls, '/seasons/sea1/venue-map');
    fireEvent.click(seatOf(1, 2));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Section A, Row 1, Seat 2 is taken.');
    expect(alert).toHaveClass('banner', 'banner--error');
    expect(alert.tagName).toBe('P');
    // Above the Your pass box.
    expect(
      alert.compareDocumentPosition(await box()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await waitFor(() => expect(reads(calls, '/seasons/sea1/venue-map')).toBeGreaterThan(overviews));
  });

  it('SEASON_NOT_ON_SALE: reads the Season again, now not found', async () => {
    let gone = false;
    setup(
      {
        'POST /seasons/sea1/pass-hold': () => {
          gone = true;
          return refusal(409, 'SEASON_NOT_ON_SALE', 'This Season is not on sale.');
        },
      },
      passBackend(),
      () => (gone ? notFound() : json(season())),
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    await openA();
    fireEvent.click(seatOf(1, 2));
    expect(await screen.findByText('This Season is no longer on sale.')).toBeInTheDocument();
  });

  it('SEASON_SALES_CLOSED on buy: shows the message and the sales-ended line', async () => {
    let closed = false;
    const b = passBackend();
    b.hold = passHold();
    setup(
      {
        'POST /seasons/sea1/passes': () => {
          closed = true;
          return refusal(409, 'SEASON_SALES_CLOSED', 'Pass sales for this Season have ended.');
        },
      },
      b,
      () => json(season({ salesOpen: !closed })),
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    await typeName();
    fireEvent.click(await buyButton());
    expect(
      await screen.findByText('Pass sales ended Nov 29, 2026, 7:00 PM EST.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Pass sales for this Season have ended.');
    expect(screen.queryByRole('region', { name: 'Your pass' })).toBeNull();
  });

  it('RESERVATION_REQUIRED expired: empties the box with the run-out alert', async () => {
    const b = passBackend();
    b.hold = passHold();
    setup(
      {
        'POST /seasons/sea1/passes': () => {
          b.hold = null;
          return refusal(409, 'RESERVATION_REQUIRED', 'Your hold ran out.', { expired: true });
        },
      },
      b,
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    await typeName();
    fireEvent.click(await buyButton());
    expect(await screen.findByText(RAN_OUT)).toHaveAttribute('role', 'alert');
    expect(within(await box()).getByText('No seat held yet.')).toBeInTheDocument();
  });

  it('RESERVATION_REQUIRED not expired: says the Season changed and reads it again', async () => {
    const b = passBackend();
    b.hold = passHold();
    const { calls } = setup(
      {
        'POST /seasons/sea1/passes': () => {
          b.hold = null;
          return refusal(409, 'RESERVATION_REQUIRED', 'No hold.', { expired: false });
        },
      },
      b,
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    await typeName();
    const seasons = reads(calls, '/seasons/sea1');
    fireEvent.click(await buyButton());
    expect(await screen.findByText(SEASON_CHANGED)).toHaveAttribute('role', 'alert');
    expect(within(await box()).getByText('No seat held yet.')).toBeInTheDocument();
    await waitFor(() => expect(reads(calls, '/seasons/sea1')).toBeGreaterThan(seasons));
  });

  it('a hold refused for too many tries shows the HOLD wait above the map; seats do nothing', async () => {
    const { calls } = setup({
      'POST /seasons/sea1/pass-hold': refusal(429, 'RATE_LIMITED', 'Too many.', {
        retryAfterSeconds: 30,
      }),
    });
    renderCustomer({ at: '/events/seasons/sea1' });
    await openA();
    fireEvent.click(seatOf(1, 2));
    const wait = await screen.findByText('Too many tries. You can try again in 30 seconds.', {
      selector: '.banner',
    });
    expect(
      wait.compareDocumentPosition(screen.getByRole('group', { name: / map$/ })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(seatOf(1, 3));
    await act(async () => undefined);
    expect(posts(calls, '/seasons/sea1/pass-hold')).toHaveLength(1);
  });

  it('a buy refused for too many tries shows the BUY wait in the box', async () => {
    const b = passBackend();
    b.hold = passHold();
    setup(
      {
        'POST /seasons/sea1/passes': refusal(429, 'RATE_LIMITED', 'Too many.', {
          retryAfterSeconds: 20,
        }),
      },
      b,
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    await typeName();
    fireEvent.click(await buyButton());
    const yours = await box();
    expect(
      await within(yours).findByText('Too many tries. You can try again in 20 seconds.', {
        selector: '.banner',
      }),
    ).toBeInTheDocument();
    expect(await buyButton()).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('the run-out after a buy wait (SP10, SP14)', () => {
  it('still ends the hold at 0 when Buy pass was pressed during the BUY wait', async () => {
    fakeClock();
    const b = passBackend();
    b.hold = passHold({ secondsLeft: 30 });
    setup(
      {
        'POST /seasons/sea1/passes': refusal(429, 'RATE_LIMITED', 'Too many.', {
          retryAfterSeconds: 60,
        }),
      },
      b,
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    await typeName();
    fireEvent.click(await buyButton());
    await within(await box()).findByText(/Too many tries/, { selector: '.banner' });
    // Pressed again while waiting: nothing is sent, and the countdown still ends the hold.
    fireEvent.click(await buyButton());
    await advance(28_500);
    b.hold = null;
    await advance(2_000);
    expect(within(await box()).getByText('No seat held yet.')).toBeInTheDocument();
    expect(screen.getByText(RAN_OUT)).toHaveAttribute('role', 'alert');
  });
});

describe('general admission (SP11)', () => {
  const ga = (prices: { tierName: string; price: string }[]) =>
    season({
      layoutId: null,
      layoutName: null,
      prices: prices.map((p) => ({ levelId: null, levelName: null, ...p })),
    });

  it('a type or name changed while the outcome is unknown changes nothing: Check again repeats the first request', async () => {
    let first = true;
    const { calls } = setup(
      {
        'POST /seasons/sea1/passes': () => {
          if (first) {
            first = false;
            return json({ error: { code: 'INTERNAL', message: 'Oops.' } }, 500);
          }
          return json(
            pass({ seat: null, levelName: null, tierName: 'Floor', totalPrice: '500.00' }),
            200,
          );
        },
      },
      passBackend(),
      ga([
        { tierName: 'Floor', price: '500.00' },
        { tierName: 'General', price: '300.00' },
      ]),
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    const types = await screen.findByRole('group', { name: 'Ticket type' });
    fireEvent.click(within(types).getByRole('radio', { name: 'Floor, $500.00' }));
    await typeName();
    fireEvent.click(await buyButton());
    await screen.findByText("We couldn't confirm whether your order went through.");
    expect(within(types).getByRole('radio', { name: 'General, $300.00' })).toBeDisabled();
    expect(await nameField()).toBeDisabled();
    fireEvent.click(within(types).getByRole('radio', { name: 'General, $300.00' }));
    await typeName('Someone Else');
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    const bought = await screen.findByRole('region', { name: 'Pass bought' });
    // The price compared is the one shown when the buy was first sent ($500.00): no change said.
    expect(within(bought).queryByText(/The price changed/)).toBeNull();
    const [a, b] = posts(calls, '/seasons/sea1/passes');
    expect(b.body).toEqual(a.body);
    expect(b.body).toEqual({
      holderName: 'Jordan Lee',
      tierName: 'Floor',
      requestId: expect.any(String),
    });
  });

  it('Check again still repeats the first request when its type is gone from the Season read since', async () => {
    fakeClock();
    let first = true;
    let seasonReads = 0;
    const both = ga([
      { tierName: 'Floor', price: '500.00' },
      { tierName: 'General', price: '300.00' },
    ]);
    const generalOnly = ga([{ tierName: 'General', price: '300.00' }]);
    const { calls } = setup(
      {
        'POST /seasons/sea1/passes': () => {
          if (first) {
            first = false;
            throw new TypeError('Failed to fetch');
          }
          return json(
            pass({ seat: null, levelName: null, tierName: 'Floor', totalPrice: '500.00' }),
            200,
          );
        },
      },
      passBackend(),
      () => json(seasonReads++ === 0 ? both : generalOnly),
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    const types = await screen.findByRole('group', { name: 'Ticket type' });
    fireEvent.click(within(types).getByRole('radio', { name: 'Floor, $500.00' }));
    await typeName();
    fireEvent.click(await buyButton());
    await screen.findByText("We couldn't confirm whether your order went through.");
    // The Season is read again: Floor is gone from it.
    await advance(5_100);
    expect(screen.queryByRole('radio', { name: 'Floor, $500.00' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    const bought = await screen.findByRole('region', { name: 'Pass bought' });
    // $500.00 was shown when the buy was first sent and is charged: no change said.
    expect(within(bought).queryByText(/The price changed/)).toBeNull();
    const [a, b] = posts(calls, '/seasons/sea1/passes');
    expect(b.body).toEqual(a.body);
  });

  it('offers the ticket type, Name on tickets and the total, and buys by type name', async () => {
    const { calls } = setup(
      {
        'POST /seasons/sea1/passes': json(
          pass({ seat: null, levelName: null, tierName: 'General', totalPrice: '300.00' }),
          201,
        ),
      },
      passBackend(),
      ga([{ tierName: 'General', price: '300.00' }]),
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    const types = await screen.findByRole('group', { name: 'Ticket type' });
    expect(within(types).getByRole('radio', { name: 'General, $300.00' })).toBeChecked();
    expect(screen.getByText('Total: $300.00 for 3 events')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: / map$/ })).toBeNull();
    expect(screen.queryByText(/Choose one seat/)).toBeNull();
    expect(await buyButton()).toBeDisabled();
    expect(screen.getByText('Enter the name on tickets above to buy.')).toBeInTheDocument();
    await typeName();
    fireEvent.click(await buyButton());
    const bought = await screen.findByRole('region', { name: 'Pass bought' });
    expect(within(bought).getByText('Ticket type: General')).toBeInTheDocument();
    expect(posts(calls, '/seasons/sea1/passes')[0].body).toEqual({
      holderName: 'Jordan Lee',
      tierName: 'General',
      requestId: expect.any(String),
    });
    // No pass hold or map for general admission.
    expect(calls.some((c) => c.path.startsWith('/seasons/sea1/venue-map'))).toBe(false);
    expect(calls.some((c) => c.path === '/seasons/sea1/pass-hold')).toBe(false);
  });

  it('chooses none of several types; Buy pass waits for one, without the needs-name line', async () => {
    setup(
      {},
      passBackend(),
      ga([
        { tierName: 'Floor', price: '500.00' },
        { tierName: 'General', price: '300.00' },
      ]),
    );
    renderCustomer({ at: '/events/seasons/sea1' });
    const types = await screen.findByRole('group', { name: 'Ticket type' });
    expect(
      within(types)
        .getAllByRole('radio')
        .filter((r) => (r as HTMLInputElement).checked),
    ).toHaveLength(0);
    await typeName();
    expect(await buyButton()).toBeDisabled();
    expect(screen.queryByText('Enter the name on tickets above to buy.')).toBeNull();
    expect(screen.queryByText(/^Total:/)).toBeNull();
    fireEvent.click(within(types).getByRole('radio', { name: 'Floor, $500.00' }));
    expect(screen.getByText('Total: $500.00 for 3 events')).toBeInTheDocument();
    expect(await buyButton()).toBeEnabled();
  });

  it('reads the Season again every 5 seconds, so the price shown stays current', async () => {
    fakeClock();
    let price = '300.00';
    setup({}, passBackend(), () => json(ga([{ tierName: 'General', price }])));
    renderCustomer({ at: '/events/seasons/sea1' });
    expect(await screen.findByText('Total: $300.00 for 3 events')).toBeInTheDocument();
    price = '320.00';
    await advance(5_100);
    expect(await screen.findByText('Total: $320.00 for 3 events')).toBeInTheDocument();
  });
});
