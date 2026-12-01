import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { VenueMap, VenueMapSection } from '@queuepass/shared';
import type { Principal } from '../../auth/principal';
import { PrismaService } from '../../prisma/prisma.service';
import { countSeasonSeatStates, seasonSectionSeatStates } from '../../seating/seat-levels';
import { byPassEventOrder } from './pass-rules';

type Tx = Prisma.TransactionClient;
type Point = [number, number];

/** Map units as stored (REAL), to 7 significant digits, as the event's map gives them. */
const real = (v: number): number => Number(v.toPrecision(7));

/** One snapshot, so the drawing, prices and counts agree (as `VenueMapService`). */
const SNAPSHOT = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead } as const;

/** The Season as its map reads it: its layout and its events not cancelled, earliest first. */
interface MapSeason {
  layoutId: string;
  eventIds: string[];
}

/**
 * Spec 042 FR-004 (research R8; contract 2.2.1): a seated Season's venue map, as `038`'s event map,
 * where a seat's state is combined over the Season's events not cancelled and each level is
 * priced at its pass price. `eventId` is the earliest event not cancelled and `seq` is `0`: no
 * stream follows a Season's map, so clients read it again. Reads only: no lock is taken (holds and
 * purchases decide every seat again under the event locks).
 */
@Injectable()
export class SeasonMapService {
  constructor(private readonly prisma: PrismaService) {}

  /** `getSeasonVenueMap`. */
  map(seasonId: string, caller: Principal): Promise<VenueMap> {
    return this.prisma.$transaction(async (tx) => {
      const season = await mapSeason(tx, seasonId, caller);
      const layout = await tx.layout.findUniqueOrThrow({
        where: { id: season.layoutId },
        include: {
          levels: { orderBy: { rank: 'asc' } },
          sections: { orderBy: { position: 'asc' } },
        },
      });
      const prices = new Map(
        (await tx.seasonPrice.findMany({ where: { seasonId, levelId: { not: null } } })).map(
          (p) => [p.levelId as string, p.price.toFixed(2)],
        ),
      );
      const counts = await countSeasonSeatStates(tx, season.layoutId, season.eventIds);
      // As the event's map: a level's price shows only while it has seats on sale.
      const onSale = new Set(
        counts.filter((c) => c.open + c.reserved + c.sold > 0).map((c) => c.levelId),
      );
      return {
        eventId: season.eventIds[0],
        seq: 0,
        layoutId: layout.id,
        layoutName: layout.name,
        size: { width: layout.width, height: layout.height },
        floorKind: layout.floorKind,
        floorOutline: (layout.floorOutline as Point[] | null) ?? null,
        levels: layout.levels.map((l) => ({
          levelId: l.id,
          name: l.name,
          rank: l.rank,
          color: l.color as VenueMap['levels'][number]['color'],
          price: onSale.has(l.id) ? (prices.get(l.id) ?? null) : null,
        })),
        sections: layout.sections.map((s) => ({
          sectionId: s.id,
          name: s.name,
          outline: s.outline as Point[],
          labelAt: [real(s.labelX), real(s.labelY)] as Point,
          counts: counts
            .filter((c) => c.sectionId === s.id)
            .map(({ levelId, open, reserved, sold, offSale }) => ({
              levelId,
              open,
              reserved,
              sold,
              offSale,
            })),
        })),
      };
    }, SNAPSHOT);
  }

  /** `getSeasonVenueMapSection`: one section of the Season's layout, seat by seat. */
  section(seasonId: string, sectionId: string, caller: Principal): Promise<VenueMapSection> {
    return this.prisma.$transaction(async (tx) => {
      const season = await mapSeason(tx, seasonId, caller);
      const section = await tx.section.findFirst({
        where: { id: sectionId, layoutId: season.layoutId },
        select: { name: true },
      });
      if (!section) {
        throw new NotFoundException(`This Season's layout has no section with id ${sectionId}.`);
      }
      const seats = await seasonSectionSeatStates(tx, sectionId, season.eventIds);
      const rows: VenueMapSection['rows'] = [];
      for (const s of seats) {
        let row = rows[rows.length - 1];
        if (!row || row.number !== s.row) {
          row = { number: s.row, label: s.rowLabel, seats: [] };
          rows.push(row);
        }
        row.seats.push({
          number: s.seat,
          label: s.label,
          at: [real(s.x), real(s.y)],
          levelId: s.levelId,
          state: s.state,
          accessible: s.accessible,
        });
      }
      return { eventId: season.eventIds[0], seq: 0, sectionId, name: section.name, rows };
    }, SNAPSHOT);
  }
}

/**
 * The Season the caller may see (admins any, everyone else only one on sale, as `getSeason`),
 * seated, with at least one event not cancelled; else `404` saying which.
 */
async function mapSeason(tx: Tx, seasonId: string, caller: Principal): Promise<MapSeason> {
  const season = await tx.season.findUnique({
    where: { id: seasonId },
    select: {
      name: true,
      status: true,
      layoutId: true,
      events: { select: { event: { select: { id: true, startsAt: true, status: true } } } },
    },
  });
  const admin = caller.roles.includes('queuepass-admin');
  if (!season || (!admin && season.status !== 'ON_SALE')) {
    throw new NotFoundException(`No season exists with id ${seasonId}.`);
  }
  if (season.layoutId === null) {
    throw new NotFoundException(
      `${season.name} is general admission: it has no seat map. Its passes are not for seats.`,
    );
  }
  const events = season.events
    .map((e) => e.event)
    .filter((e) => e.status !== 'CANCELLED')
    .sort(byPassEventOrder);
  if (events.length === 0) {
    throw new NotFoundException(`Every event of ${season.name} has been cancelled.`);
  }
  return { layoutId: season.layoutId, eventIds: events.map((e) => e.id) };
}
