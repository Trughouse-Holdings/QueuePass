import { Prisma } from '@prisma/client';
import { closeHolds, closeRunOut, endPassHolds, fromHeld } from '../../reservations/holds';
import type { SeatMove } from '../../seating/seat-changes';

/**
 * Spec 042 research R2, R4, R7 (041's `cancelSeason`, and `updateSeason` changing events, layout or
 * a price): ends every live pass hold of the Season whole, `CLOSED` (no 2-minute wait). The caller
 * is a Season write holding the Season `FOR UPDATE` and every event of the Season in id order
 * (`lockSeasonWrite`); the pass hold rows are then locked in id order before they are ended, so
 * two statements ending several of them meet them in the same order. At each of `events` (in id
 * order), as every locked path does first, reservations whose 5 minutes ran out end at their
 * expiry; then the pass holds' live holds end `CLOSED`. Returns the freed seats per event, to
 * publish as open after the commit.
 */
export async function endSeasonPassHolds(
  tx: Prisma.TransactionClient,
  seasonId: string,
  eventIds: readonly string[],
): Promise<Map<string, SeatMove[]>> {
  const ended = await endPassHolds(tx, Prisma.sql`p."seasonId" = ${seasonId}::uuid`);
  const ids = new Set(ended);
  const freed = new Map<string, SeatMove[]>();
  for (const eventId of [...eventIds].sort()) {
    const ranOut = await closeRunOut(tx, eventId);
    const held =
      ids.size > 0
        ? await closeHolds(tx, eventId, (h) => h.passHoldId !== null && ids.has(h.passHoldId))
        : [];
    freed.set(eventId, [...fromHeld(ranOut), ...fromHeld(held)]);
  }
  if (ended.length > 0) {
    // A reservation of theirs at an event no longer in the Season, or left without a live hold.
    await tx.$executeRaw`
      UPDATE "SeatReservation" SET "endedAt" = greatest(now(), "createdAt")
      WHERE "passHoldId" = ANY(${ended}::uuid[]) AND "endedAt" IS NULL`;
  }
  return freed;
}

/** A price as stored or as a save sends it: a level's or a ticket type name's. */
interface PriceTerm {
  levelId?: string | null;
  tierName?: string | null;
  price: Prisma.Decimal | string;
}

/**
 * Spec 042 research R7: whether a Season save changes what a pass hold was made under: the set of
 * events, the layout, or any price (a price added, removed or changed; ticket type names compared
 * as 041 matches them, trimmed and ignoring case). A rename, the sport, the team, the times or the
 * passes per customer don't. Ids are compared ignoring case (a save may send them in upper case;
 * Postgres stores them in lower case).
 */
export function passTermsChanged(
  stored: { eventIds: readonly string[]; layoutId: string | null; prices: readonly PriceTerm[] },
  saved: { eventIds: readonly string[]; layoutId: string | null; prices: readonly PriceTerm[] },
): boolean {
  const id = (x: string | null | undefined) => (x ?? '').toLowerCase();
  const events = (ids: readonly string[]) => [...new Set(ids.map(id))].sort().join(',');
  if (events(stored.eventIds) !== events(saved.eventIds)) return true;
  if (id(stored.layoutId) !== id(saved.layoutId)) return true;
  const terms = (prices: readonly PriceTerm[]) =>
    prices
      .map((p) =>
        [
          id(p.levelId),
          (p.tierName ?? '').trim().toLowerCase(),
          new Prisma.Decimal(p.price).toFixed(2),
        ].join('|'),
      )
      .sort()
      .join(',');
  return terms(stored.prices) !== terms(saved.prices);
}
