import { Prisma, type SeatHoldEnd } from '@prisma/client';
import { formatEventTime } from '@queuepass/shared';
import { conflict } from '../common/conflict';
import type { SeatMove } from '../seating/seat-changes';
import { labelOf, seatText, sortSeats, type SeatLabel } from '../seating/seat-rules';

/**
 * Spec 015: the hold operations every locked path shares (data-model.md; research R3, R7, R11).
 * Each takes the caller's transaction, which already holds the event's `lockEvent` row lock, so
 * they never take a lock of their own. Times are the database's `now()` (research R3).
 */

type Tx = Prisma.TransactionClient;

/** A live hold, with the customer and tier of its reservation, and its seat (spec 038 R10). */
export interface LiveHold extends SeatLabel {
  id: string;
  reservationId: string;
  customerSub: string;
  tierId: string | null;
  seatId: string;
  /** Spec 042 (research R3, R4): its reservation's pass hold; `null` for a single reservation. */
  passHoldId: string | null;
}

/** A seat whose hold ended: the seat itself and its label as held. */
export interface FreedSeat extends SeatLabel {
  seatId: string | null;
}

/**
 * Research R3: ends the event's reservations whose 5 minutes have run out, at exactly
 * `expiresAt`, and their live holds with `EXPIRED`, so the 2-minute wait starts at the end of the
 * 5 minutes however late this runs. Every locked path calls it first. Returns the freed seats.
 */
export async function closeRunOut(tx: Tx, eventId: string): Promise<FreedSeat[]> {
  const freed = await tx.$queryRaw<
    { seatId: string | null; seatSection: string; seatRow: number; seatNumber: number }[]
  >`
    WITH ended AS (
      UPDATE "SeatReservation" SET "endedAt" = "expiresAt"
      WHERE "eventId" = ${eventId}::uuid AND "endedAt" IS NULL AND "expiresAt" <= now()
      RETURNING "id", "expiresAt"
    )
    UPDATE "SeatHold" h SET "releasedAt" = ended."expiresAt", "endReason" = 'EXPIRED'
    FROM ended
    WHERE h."reservationId" = ended."id" AND h."releasedAt" IS NULL
    RETURNING h."seatId"::text AS "seatId", h."seatSection", h."seatRow", h."seatNumber"`;
  return freed.map((h) => ({
    seatId: h.seatId,
    section: h.seatSection,
    row: h.seatRow,
    seat: h.seatNumber,
  }));
}

/** Spec 038 research R12: seats whose holds ended, as moves out of `reserved`. */
export const fromHeld = (seats: { seatId: string | null }[]): SeatMove[] =>
  seats.map((s) => ({ seatId: s.seatId, from: 'reserved' as const }));

/** The event's live holds (every one is active once `closeRunOut` has run under the lock). */
export async function liveHolds(tx: Tx, eventId: string): Promise<LiveHold[]> {
  const rows = await tx.$queryRaw<
    {
      id: string;
      reservationId: string;
      customerSub: string;
      tierId: string | null;
      seatId: string;
      seatSection: string;
      seatRow: number;
      seatNumber: number;
      passHoldId: string | null;
    }[]
  >`
    SELECT h."id", h."reservationId", r."customerSub", r."tierId", h."seatId"::text AS "seatId",
           h."seatSection", h."seatRow", h."seatNumber", r."passHoldId"::text AS "passHoldId"
    FROM "SeatHold" h JOIN "SeatReservation" r ON r."id" = h."reservationId"
    WHERE h."eventId" = ${eventId}::uuid AND h."releasedAt" IS NULL`;
  return rows.map((h) => ({
    id: h.id,
    reservationId: h.reservationId,
    customerSub: h.customerSub,
    tierId: h.tierId,
    seatId: h.seatId,
    section: h.seatSection,
    row: h.seatRow,
    seat: h.seatNumber,
    passHoldId: h.passHoldId,
  }));
}

/**
 * Spec 042 research R4: whether the pass hold of the reservation `r` has ended: its row is marked
 * ended, or one of its reservations ended before its time (an event cancel, an admin's change, a
 * logout racing the hold). A run-out reservation ends at exactly its `expiresAt` and is not one:
 * run-out reservations are `closeRunOut`'s, which ends them `EXPIRED`.
 */
export const PASS_HOLD_ENDED_SQL = Prisma.sql`
  EXISTS (
    SELECT 1 FROM "SeasonPassHold" ph
    WHERE ph."id" = r."passHoldId"
      AND (ph."endedAt" IS NOT NULL OR EXISTS (
        SELECT 1 FROM "SeatReservation" sib
        WHERE sib."passHoldId" = ph."id" AND sib."endedAt" IS NOT NULL
          AND sib."endedAt" < sib."expiresAt")))`;

/**
 * Spec 042 research R4: ends `CLOSED` (no 2-minute wait) the event's live holds whose reservation
 * belongs to a pass hold that has ended (`PASS_HOLD_ENDED_SQL`), the leftovers of a pass hold
 * ended under another event's lock, and returns their seats to publish as open. Every locked path
 * on an event calls it right after `closeRunOut`, so leftovers never refuse anyone.
 */
export async function closeEndedPassHolds(tx: Tx, eventId: string): Promise<FreedSeat[]> {
  const rows = await tx.$queryRaw<
    {
      id: string;
      seatId: string | null;
      seatSection: string;
      seatRow: number;
      seatNumber: number;
    }[]
  >`
    SELECT h."id", h."seatId"::text AS "seatId", h."seatSection", h."seatRow", h."seatNumber"
    FROM "SeatHold" h JOIN "SeatReservation" r ON r."id" = h."reservationId"
    WHERE h."eventId" = ${eventId}::uuid AND h."releasedAt" IS NULL
      AND r."passHoldId" IS NOT NULL AND ${PASS_HOLD_ENDED_SQL}`;
  await endHolds(tx, eventId, rows, 'CLOSED');
  return rows.map((h) => ({
    seatId: h.seatId,
    section: h.seatSection,
    row: h.seatRow,
    seat: h.seatNumber,
  }));
}

/**
 * Spec 042 research R2, R4: ends the live pass hold rows `where` selects (over the alias `p`),
 * first locking them in id order (`FOR UPDATE`, with `SKIP LOCKED` for the sweep, which leaves a
 * row another statement is ending to that statement), so two statements ending several rows meet
 * them in the same order. A run-out one ends at its `expiresAt`; any other at `greatest(now(),
 * createdAt)`, since a pass hold made by a transaction that started after this one has a later
 * `createdAt` than this one's `now()` (`season_pass_hold_ended_after_start`). Its reservations are
 * left to the caller (`endHolds`, `closeEndedPassHolds`, `closeRunOut`). Returns the ended ids.
 */
export async function endPassHolds(
  tx: Tx,
  where: Prisma.Sql,
  opts: { skipLocked?: boolean } = {},
): Promise<string[]> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT p."id"::text AS "id" FROM "SeasonPassHold" p
    WHERE p."endedAt" IS NULL AND ${where}
    ORDER BY p."id" FOR UPDATE ${opts.skipLocked ? Prisma.sql`SKIP LOCKED` : Prisma.empty}`;
  if (locked.length === 0) return [];
  const ids = locked.map((p) => p.id);
  await tx.$executeRaw`
    UPDATE "SeasonPassHold"
    SET "endedAt" = least("expiresAt", greatest(now(), "createdAt"))
    WHERE "id" = ANY(${ids}::uuid[]) AND "endedAt" IS NULL`;
  return ids;
}

/**
 * Ends these holds now with a reason, then ends every reservation of the event left with no live
 * hold (research R7, R8, R11).
 */
export async function endHolds(
  tx: Tx,
  eventId: string,
  holds: { id: string }[],
  reason: SeatHoldEnd,
): Promise<void> {
  if (holds.length === 0) return;
  const ids = Prisma.join(holds.map((h) => Prisma.sql`${h.id}::uuid`));
  await tx.$executeRaw`
    UPDATE "SeatHold" SET "releasedAt" = now(), "endReason" = ${reason}::"SeatHoldEnd"
    WHERE "id" IN (${ids}) AND "releasedAt" IS NULL`;
  // greatest(): a reservation made by a transaction that started after this one (and committed
  // before this one took the lock) has a later createdAt than this transaction's now().
  await tx.$executeRaw`
    UPDATE "SeatReservation" r SET "endedAt" = greatest(now(), r."createdAt")
    WHERE r."eventId" = ${eventId}::uuid AND r."endedAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "SeatHold" h WHERE h."reservationId" = r."id" AND h."releasedAt" IS NULL
      )`;
}

/**
 * Spec 015 FR-016 (research R11): an admin change or the sales close ends these holds `CLOSED`,
 * which starts no 2-minute wait, and returns their seats for publishing as open.
 */
export async function closeHolds(
  tx: Tx,
  eventId: string,
  which: (h: LiveHold) => boolean = () => true,
): Promise<LiveHold[]> {
  const holds = (await liveHolds(tx, eventId)).filter(which);
  await endHolds(tx, eventId, holds, 'CLOSED');
  return holds;
}

/**
 * Spec 015 research R5, R7: seats with a valid ticket or in another customer's reservation, as one
 * `409 SEAT_TAKEN` naming them all, with `details.reserved` for those reserved rather than sold.
 * Spec 042 (research R3): `inMyPassHold`, seats in the caller's own pass hold, are taken too, for
 * single tickets, and reserved.
 */
export function seatsTaken(
  sold: SeatLabel[],
  reserved: SeatLabel[],
  inMyPassHold: SeatLabel[] = [],
) {
  const held = [...reserved, ...inMyPassHold];
  const seats = sortSeats([...sold, ...held].map(labelOf));
  const them = (list: SeatLabel[]) =>
    `${sortSeats(list).map(seatText).join('; ')} ${list.length === 1 ? 'is' : 'are'}`;
  const message = [
    sold.length > 0 ? `${them(sold)} already taken.` : '',
    reserved.length > 0 ? `${them(reserved)} reserved by another customer.` : '',
    inMyPassHold.length > 0 ? `${them(inMyPassHold)} in your season pass hold.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return conflict('SEAT_TAKEN', message, {
    seats,
    ...(held.length > 0 ? { reserved: sortSeats(held.map(labelOf)) } : {}),
  });
}

/**
 * Spec 042 FR-018 (041 R5): the event's presale, by the database's clock: while the event's Season
 * is on sale and its `singleSalesOpenAt` is in the future, when single tickets go on sale and the
 * venue's zone to say it in; else `null`. Read under the event lock the caller holds.
 */
export async function presaleUntil(
  tx: Tx,
  eventId: string,
): Promise<{ at: Date; zone: string } | null> {
  const [row] = await tx.$queryRaw<{ at: Date; zone: string }[]>`
    SELECT s."singleSalesOpenAt" AS "at", l."timeZone" AS "zone"
    FROM "SeasonEvent" se
    JOIN "Season" s ON s."id" = se."seasonId"
    JOIN "Location" l ON l."id" = s."locationId"
    WHERE se."eventId" = ${eventId}::uuid AND s."status" = 'ON_SALE'
      AND s."singleSalesOpenAt" > now()`;
  return row ?? null;
}

/** Spec 042 FR-018: `409 SEASON_PRESALE`, saying when single tickets go on sale. */
export function presaleRefusal(eventName: string, presale: { at: Date; zone: string }) {
  return conflict(
    'SEASON_PRESALE',
    `Single tickets for ${eventName} go on sale ${formatEventTime(presale.at, presale.zone)}. ` +
      'Until then only season passes are sold.',
    { singleSalesOpenAt: presale.at.toISOString() },
  );
}

/**
 * Spec 033 FR-006 (spec 015 research R4): the seats among `seatIds` that wait for this customer at
 * the event: each left one of their reservations released, run out, or on logout, and that
 * reservation ended less than 2 minutes ago (the wait runs from the reservation's end). A seat
 * released from a still-active reservation does not wait. Spec 042 (research R3): single-ticket
 * paths count single reservations only (`kinds: 'single'`); the pass hold counts both kinds. The
 * bound on the hold's own release keeps the `(eventId, releasedAt)` index in use and is safe: a
 * hold leaves its reservation at most 5 minutes and one locking transaction (15 seconds) before
 * the reservation ends, so a hold that can still block was released less than 7 minutes 15
 * seconds ago.
 */
export async function waitingSeats(
  tx: Tx,
  eventId: string,
  customerSub: string,
  seatIds: string[],
  kinds: 'single' | 'any',
): Promise<(SeatLabel & { seatId: string | null; availableAt: Date })[]> {
  const recent = await tx.$queryRaw<
    {
      seatId: string | null;
      seatSection: string;
      seatRow: number;
      seatNumber: number;
      availableAt: Date;
    }[]
  >`
    SELECT h."seatId"::text AS "seatId", h."seatSection", h."seatRow", h."seatNumber",
           r."endedAt" + interval '2 minutes' AS "availableAt"
    FROM "SeatHold" h JOIN "SeatReservation" r ON r."id" = h."reservationId"
    WHERE h."eventId" = ${eventId}::uuid AND r."customerSub" = ${customerSub}
      AND h."endReason" IN ('EXPIRED', 'RELEASED', 'LOGOUT')
      AND h."releasedAt" > now() - interval '8 minutes'
      AND r."endedAt" IS NOT NULL
      AND now() < r."endedAt" + interval '2 minutes'
      ${kinds === 'single' ? Prisma.sql`AND r."passHoldId" IS NULL` : Prisma.empty}`;
  // Spec 038 (FR-025): by the seat itself.
  return recent
    .filter((h) => h.seatId !== null && seatIds.includes(h.seatId))
    .map((h) => ({
      seatId: h.seatId,
      section: h.seatSection,
      row: h.seatRow,
      seat: h.seatNumber,
      availableAt: h.availableAt,
    }));
}
