import { Link } from 'react-router-dom';
import type { ApiComponents } from '@queuepass/shared';
import { cents, seatWithPrice, usd, when } from '../format';
import type { Season } from '../season-groups';

/** Spec 042: one customer's purchase of a Season. */
export type SeasonPass = ApiComponents['schemas']['SeasonPass'];

/**
 * Spec 042 FR-023 (parity SP13, SL16): in place of the purchase section, what was bought: the
 * Season, the seat (with its level) or the ticket type, the name on tickets, the total (and, when
 * it differs from the price shown at Buy pass, that the price changed), each event's ticket with
 * its price, and a link to My tickets.
 */
export function PassConfirmation({
  pass,
  season,
  shownPrice,
}: {
  pass: SeasonPass;
  season: Season;
  /** The price shown when Buy pass was pressed. */
  shownPrice: string | null;
}) {
  const changed = shownPrice !== null && cents(shownPrice) !== cents(pass.totalPrice);
  const eventOf = (id: string) => season.events.find((e) => e.id === id);
  return (
    <section className="card card--padded" aria-label="Pass bought">
      <h2>Pass bought</h2>
      <p>{pass.seasonName}</p>
      {pass.seat ? (
        <p>{seatWithPrice(pass.seat, pass.levelName, undefined)}</p>
      ) : (
        pass.tierName && <p>{`Ticket type: ${pass.tierName}`}</p>
      )}
      <p>{`Name on tickets: ${pass.holderName}`}</p>
      <p>{`Total: ${usd(pass.totalPrice)}`}</p>
      {changed && (
        <p className="note">{`The price changed to ${usd(pass.totalPrice)} before your purchase.`}</p>
      )}
      <ul aria-label="Tickets in this pass">
        {pass.orders.map((o) => {
          const e = eventOf(o.eventId);
          const price = o.tickets[0]?.price ?? o.totalPrice;
          return (
            <li key={o.id}>
              {[
                e?.name ?? 'Event',
                ...(e ? [when(e.startsAt, season.timeZone)] : []),
                usd(price),
              ].join(' · ')}
            </li>
          );
        })}
      </ul>
      <Link to="/my-tickets">Go to My tickets</Link>
    </section>
  );
}
