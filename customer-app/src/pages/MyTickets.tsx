import { Link } from 'react-router-dom';
import type { MyOrder, Ticket } from '@queuepass/shared';
import { ServiceUnreachable } from '@queuepass/shared/web';
import { calendarEligible } from '../calendar';
import { AddToCalendar } from '../components/AddToCalendar';
import { doorsOpen, hasEnded, seatWithPrice, usd, when } from '../format';
import { useLoad } from '../use-load';

/** The orders, and when they arrived: spec 019 FR-002 decides eligibility at that moment. */
interface Loaded {
  orders: MyOrder[];
  loadedAt: number;
}

/**
 * Spec 006 US3 (FR-008): every order the signed-in customer placed, newest first, with each
 * ticket's code and state. The Backend returns only the caller's own orders (FR-007). Spec 030
 * FR-015 (research R8): orders for events not ended first, then a Past section, each newest first,
 * split by the moment the orders loaded; no order is left out.
 */
export function MyTickets() {
  // Spec 019 research R10: Date.now() is read once, when the orders load, and kept with them, so
  // a later render does not re-decide which cards offer Add to calendar.
  const load = useLoad<Loaded>('my-orders', async (api) => {
    const { data, response } = await api.GET('/me/orders');
    return { response, data: data && { orders: data, loadedAt: Date.now() } };
  });

  if (load.kind === 'loading') return <p>Loading…</p>;
  if (load.kind !== 'ok') return <ServiceUnreachable />;

  const { orders, loadedAt } = load.data;
  const past = orders.filter((o) => hasEnded(o.event.endsAt, loadedAt));
  const upcoming = orders.filter((o) => !hasEnded(o.event.endsAt, loadedAt));
  return (
    <section>
      <h1 className="page-title">My tickets</h1>
      {orders.length === 0 ? (
        <p>
          You have no tickets yet. <Link to="/events">Browse events</Link>
        </p>
      ) : upcoming.length === 0 ? (
        <p>
          You have no upcoming tickets. <Link to="/events">Browse events</Link>
        </p>
      ) : (
        upcoming.map((o) => <OrderCard key={o.id} order={o} loadedAt={loadedAt} ended={false} />)
      )}
      {/* Spec 030 (implementation review round 1, S1; Constitution VII): the Past orders sit in
          their own section, their headings one level below "Past", so heading navigation shows
          which orders are past. */}
      {past.length > 0 && (
        <section aria-labelledby="past-orders">
          <h2 id="past-orders">Past</h2>
          {past.map((o) => (
            <OrderCard key={o.id} order={o} loadedAt={loadedAt} ended />
          ))}
        </section>
      )}
    </section>
  );
}

function OrderCard({
  order: o,
  loadedAt,
  ended,
}: {
  order: MyOrder;
  loadedAt: number;
  /**
   * Spec 030 FR-016: the event had ended when the page loaded; no entry code then, and the card
   * sits under the Past heading, so its own heading is one level lower.
   */
  ended: boolean;
}) {
  const Heading = ended ? 'h3' : 'h2';
  // Spec 032 FR-014: once the event's check-in details are removed, a used ticket can no longer be
  // told from an unused one, so its valid tickets read "Event over" and offer no links. A past
  // event not yet removed keeps its printable ticket (spec 030 FR-016).
  const removed = Boolean(o.event.checkInDetailsRemovedAt);
  return (
    <article className="card card--padded order-card" aria-labelledby={`order-${o.id}`}>
      <Heading id={`order-${o.id}`}>
        <Link to={`/events/${o.event.id}`}>{o.event.name}</Link>
      </Heading>
      {o.event.status === 'CANCELLED' && (
        <p>
          <strong>This event has been cancelled.</strong>
        </p>
      )}
      <dl>
        <dt>Venue</dt>
        <dd>{o.event.location.name}</dd>
        {o.event.doorsOpenAt && (
          <>
            <dt>Doors open</dt>
            <dd>{doorsOpen(o.event.startsAt, o.event.doorsOpenAt, o.event.location.timeZone)}</dd>
          </>
        )}
        <dt>Starts</dt>
        <dd>{when(o.event.startsAt, o.event.location.timeZone)}</dd>
        {o.tierName && (
          <>
            <dt>Tier</dt>
            <dd>{o.tierName}</dd>
          </>
        )}
        {/* Spec 042 FR-024 (SP16): the Season pass the order was bought on. */}
        {o.seasonPass && (
          <>
            <dt>Season pass</dt>
            <dd>{o.seasonPass.seasonName}</dd>
          </>
        )}
        {/* Spec 017 FR-004, FR-005: the holder's name, or plainly no name for older orders. */}
        <dt>Name on tickets</dt>
        <dd>{o.holderName ?? 'No name on ticket'}</dd>
        <dt>Quantity</dt>
        <dd>{o.quantity}</dd>
        <dt>Total</dt>
        <dd>{usd(o.totalPrice)}</dd>
        <dt>Placed</dt>
        <dd>{when(o.createdAt, o.event.location.timeZone)}</dd>
        <dt>Status</dt>
        <dd>{o.status === 'REFUNDED' ? 'Refunded' : 'Confirmed'}</dd>
      </dl>
      {/* Spec 019 FR-001, FR-002, FR-015: only on eligible cards; others are unchanged. */}
      {calendarEligible(o, loadedAt) && <AddToCalendar order={o} />}
      <ul aria-label="Tickets" className="ticket-list">
        {o.tickets.map((t) => (
          <li key={t.id}>
            {/* Spec 038 FR-026: a seat by its labels as sold, with its level and price. */}
            {`${t.seat ? `${t.code}, ${seatWithPrice(t.seat, t.levelName, t.price)}` : t.code}: ${ticketState(t, o.event.location.timeZone, removed)}`}
            {/* Spec 017 FR-012 and spec 018 FR-001: for each valid, unused ticket, a printable
                view and its live entry code. */}
            {t.status === 'VALID' && t.checkedInAt === null && !removed && (
              <>
                {' '}
                {!ended && (
                  <>
                    <Link
                      to={`/my-tickets/${t.id}/entry-code`}
                      aria-label={`Show entry code for ticket ${t.code}`}
                    >
                      Show entry code
                    </Link>{' '}
                  </>
                )}
                <Link to={`/my-tickets/${t.id}/print`} aria-label={`Print ticket ${t.code}`}>
                  Print ticket
                </Link>
              </>
            )}
          </li>
        ))}
      </ul>
    </article>
  );
}

/**
 * Spec 020 FR-021: the time a ticket was used belongs to its event: the venue's zone. Spec 032
 * FR-014: a valid ticket of an event whose check-in details were removed is "Event over".
 */
const ticketState = (t: Ticket, timeZone?: string, removed = false): string =>
  t.status === 'VOID'
    ? 'Void'
    : removed
      ? 'Event over'
      : t.checkedInAt
        ? `Used ${when(t.checkedInAt, timeZone)}`
        : 'Valid';
