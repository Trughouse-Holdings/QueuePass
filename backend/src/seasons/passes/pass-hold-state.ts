import { Prisma } from '@prisma/client';
import type { ApiComponents } from '@queuepass/shared';
import type { PrismaService } from '../../prisma/prisma.service';
import { SEAT_LEVEL_SQL } from '../../seating/seat-levels';

type Db = PrismaService | Prisma.TransactionClient;

/** contracts/openapi.yaml `PassHold`. */
export type PassHoldResponse = ApiComponents['schemas']['PassHold'];

/**
 * Spec 042 research R4 (data-model.md "Live"): a pass hold `p` is live while it is not marked
 * ended, its 5 minutes have not run out, and none of its reservations for an event not cancelled
 * has ended. Every reader of "my live pass hold" (`getMyPassHold`, the buy, the replacement) uses
 * it, so a pass hold an admin's change ended counts as ended at once, before its leftovers at the
 * other events are cleaned up.
 */
export const PASS_HOLD_LIVE_SQL = Prisma.sql`
  p."endedAt" IS NULL AND p."expiresAt" > now()
  AND NOT EXISTS (
    SELECT 1 FROM "SeatReservation" pr JOIN "Event" pe ON pe."id" = pr."eventId"
    WHERE pr."passHoldId" = p."id" AND pr."endedAt" IS NOT NULL AND pe."status" <> 'CANCELLED')`;

/** The caller's pass hold for a Season not marked ended (at most one), and whether it is live. */
export interface CurrentPassHold {
  id: string;
  seatId: string | null;
  live: boolean;
}

/** `season_pass_hold_one_live`: the caller's one pass hold of the Season not marked ended. */
export async function currentPassHold(
  db: Db,
  seasonId: string,
  customerSub: string,
): Promise<CurrentPassHold | null> {
  const [row] = await db.$queryRaw<CurrentPassHold[]>`
    SELECT p."id"::text AS "id", p."seatId"::text AS "seatId", (${PASS_HOLD_LIVE_SQL}) AS "live"
    FROM "SeasonPassHold" p
    WHERE p."seasonId" = ${seasonId}::uuid AND p."customerSub" = ${customerSub}
      AND p."endedAt" IS NULL`;
  return row ?? null;
}

/**
 * A pass hold as the API returns it (`PassHold`): its seat with labels, the seat's level and that
 * level's pass price now (a price change ends every live pass hold, research R7, so it is the
 * price at hold time), the events it holds by `startsAt` then id, and `secondsLeft` by the
 * database's clock, clamped to the contract's 0–300.
 */
export async function readPassHold(db: Db, id: string): Promise<PassHoldResponse> {
  const [row] = await db.$queryRaw<
    {
      id: string;
      seasonId: string;
      createdAt: Date;
      expiresAt: Date;
      secondsLeft: number;
      section: string;
      row: number;
      seat: number;
      rowLabel: string;
      seatLabel: string;
      levelName: string;
      price: Prisma.Decimal | null;
    }[]
  >`
    SELECT p."id"::text AS "id", p."seasonId"::text AS "seasonId", p."createdAt", p."expiresAt",
           greatest(0, least(300, floor(extract(epoch FROM p."expiresAt" - now()))))::int
             AS "secondsLeft",
           sec."name" AS "section", r."number" AS "row", s."number" AS "seat",
           r."label" AS "rowLabel", s."label" AS "seatLabel", pl."name" AS "levelName",
           sp."price"
    FROM "SeasonPassHold" p
    JOIN "Seat" s ON s."id" = p."seatId"
    JOIN "SeatRow" r ON r."id" = s."rowId"
    JOIN "Section" sec ON sec."id" = s."sectionId"
    JOIN "PriceLevel" pl ON pl."id" = ${SEAT_LEVEL_SQL}
    LEFT JOIN "SeasonPrice" sp ON sp."seasonId" = p."seasonId" AND sp."levelId" = pl."id"
    WHERE p."id" = ${id}::uuid`;
  if (!row) throw new Error(`Pass hold ${id} has no seat.`);
  const events = await db.$queryRaw<{ id: string }[]>`
    SELECT e."id"::text AS "id"
    FROM "SeatReservation" res JOIN "Event" e ON e."id" = res."eventId"
    WHERE res."passHoldId" = ${id}::uuid AND res."endedAt" IS NULL
    ORDER BY e."startsAt", e."id"`;
  return {
    id: row.id,
    seasonId: row.seasonId,
    seat: {
      section: row.section,
      row: row.row,
      seat: row.seat,
      rowLabel: row.rowLabel,
      seatLabel: row.seatLabel,
    },
    levelName: row.levelName,
    // Every level of a Season on sale is priced (041 publish rule); 0.00 only if one was not.
    price: (row.price ?? new Prisma.Decimal(0)).toFixed(2),
    eventIds: events.map((e) => e.id),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    secondsLeft: row.secondsLeft,
  };
}
