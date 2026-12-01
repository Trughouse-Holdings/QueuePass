import { NotFoundException } from '@nestjs/common';
import type { Prisma, SeasonStatus } from '@prisma/client';
import type { LockedEvent } from '../../common/event-lock';
import { byPassEventOrder } from './pass-rules';

/** The Season as a pass path reads it under its `FOR SHARE` lock. */
export interface PassSeason {
  id: string;
  name: string;
  status: SeasonStatus;
  layoutId: string | null;
  salesEndAt: Date;
  maxPassesPerCustomer: number | null;
  /** At or after `salesEndAt`, by the database's clock (the sales end is exclusive). */
  salesEnded: boolean;
  /** The venue's zone, for the times in refusals (`020`). */
  zone: string;
}

/** One of the Season's events, locked, as `lockEvent` returns one, with its start. */
export interface PassEvent extends LockedEvent {
  startsAt: Date;
}

export interface PassLocks {
  season: PassSeason;
  /** Every event of the Season, cancelled ones included, by `startsAt` then id. */
  events: PassEvent[];
  /** The events not cancelled, in the same order: the ones a pass holds and sells. */
  live: PassEvent[];
}

/**
 * Spec 042 FR-008 (research R2): the lock order of every pass path, in one `LOCKING_TX`
 * transaction: the Season row `FOR SHARE` (Season writes take it `FOR UPDATE`, so a pass and a
 * Season save serialize, while pass buyers of one Season share it), then every event of the
 * Season, cancelled ones included, `FOR UPDATE` in id order, as Season writes take them. Locking
 * the cancelled ones too keeps the set fixed, so two pass requests on one Season always meet on
 * the same first event (the `maxPassesPerCustomer` count is serialised there, R6). Nothing is
 * written before this returns. A missing Season is `404`; the caller decides about its status.
 */
export async function lockPass(tx: Prisma.TransactionClient, seasonId: string): Promise<PassLocks> {
  const [season] = await tx.$queryRaw<PassSeason[]>`
    SELECT s."id"::text AS "id", s."name", s."status"::text AS "status",
           s."layoutId"::text AS "layoutId", s."salesEndAt", s."maxPassesPerCustomer",
           (now() >= s."salesEndAt") AS "salesEnded", l."timeZone" AS "zone"
    FROM "Season" s JOIN "Location" l ON l."id" = s."locationId"
    WHERE s."id" = ${seasonId}::uuid
    FOR SHARE OF s`;
  if (!season) throw new NotFoundException(`No season exists with id ${seasonId}.`);
  const events = await tx.$queryRaw<PassEvent[]>`
    SELECT e."id"::text AS "id", e."name", e."totalTicketCapacity", e."maxTicketsPerCustomer",
           e."basePrice", e."status"::text AS "status", e."endsAt", e."reservedSeating",
           e."locationId"::text AS "locationId", e."layoutId"::text AS "layoutId", e."startsAt"
    FROM "Event" e
    WHERE e."id" IN (SELECT se."eventId" FROM "SeasonEvent" se WHERE se."seasonId" = ${seasonId}::uuid)
    ORDER BY e."id"
    FOR UPDATE`;
  events.sort(byPassEventOrder);
  return { season, events, live: events.filter((e) => e.status !== 'CANCELLED') };
}
