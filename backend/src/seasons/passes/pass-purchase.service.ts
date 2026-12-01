import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { holderNameMessage, holderNameProblem, normalizeHolderName } from '@queuepass/shared';
import type { Principal } from '../../auth/principal';
import { conflict } from '../../common/conflict';
import { LOCKING_TX, ticketsSold } from '../../common/event-lock';
import { ORDER_INCLUDE, toOrderResponse, type OrderResponse } from '../../orders/orders.service';
import { ticketCode } from '../../orders/ticket-code';
import { PrismaService } from '../../prisma/prisma.service';
import { endHolds, endPassHolds, liveHolds } from '../../reservations/holds';
import type { SeatMove } from '../../seating/seat-changes';
import { SeatEventsService } from '../../seating/seat-events.service';
import { SEAT_LEVEL_SQL } from '../../seating/seat-levels';
import { SeasonPassInputDto } from './dto/season-pass-input.dto';
import {
  assertNotDraft,
  assertPassLimit,
  assertSelling,
  assertTicketLimit,
  closeForPass,
  publishable,
  type PassLocked,
} from './pass-holds.service';
import { lockPass, type PassLocks } from './pass-lock';
import { splitPassPrice } from './pass-rules';

type Tx = Prisma.TransactionClient;

/** Everything a pass response reads: its Season's name, its level, its orders and their events. */
const PASS_INCLUDE = {
  season: { select: { name: true } },
  level: { select: { name: true } },
  seat: { select: { number: true, row: { select: { number: true } } } },
  orders: { include: { ...ORDER_INCLUDE, event: { select: { id: true, startsAt: true } } } },
} satisfies Prisma.SeasonPassInclude;

/** A pass as read with `PASS_INCLUDE` (tickets without `entrySecret`, PrismaService's omit). */
type PassRow = Omit<Prisma.SeasonPassGetPayload<{ include: typeof PASS_INCLUDE }>, 'orders'> & {
  orders: (Parameters<typeof toOrderResponse>[0] & { event: { id: string; startsAt: Date } })[];
};

/** contracts/openapi.yaml `SeasonPass`: amounts as two-decimal strings, orders by event start. */
export interface SeasonPassResponse {
  id: string;
  seasonId: string;
  seasonName: string;
  holderName: string;
  seat: { section: string; row: number; seat: number; rowLabel: string; seatLabel: string } | null;
  levelName: string | null;
  tierName: string | null;
  totalPrice: string;
  status: PassRow['status'];
  createdAt: Date;
  refundedAt: Date | null;
  orders: OrderResponse[];
}

/**
 * A pass as the API returns it. The seat's numbers and level are the tickets' as sold (`038`
 * FR-026), else the seat's own, so a seat deleted later still reads.
 */
export function toPassResponse(p: PassRow): SeasonPassResponse {
  const orders = [...p.orders].sort(
    (a, b) =>
      a.event.startsAt.getTime() - b.event.startsAt.getTime() ||
      (a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0),
  );
  const sold = orders.flatMap((o) => o.tickets).find((t) => t.seatSection !== null);
  const seat =
    p.seatSection !== null && p.seatRowLabel !== null && p.seatLabel !== null
      ? {
          section: p.seatSection,
          row: sold?.seatRow ?? p.seat?.row.number ?? 0,
          seat: sold?.seatNumber ?? p.seat?.number ?? 0,
          rowLabel: p.seatRowLabel,
          seatLabel: p.seatLabel,
        }
      : null;
  return {
    id: p.id,
    seasonId: p.seasonId,
    seasonName: p.season.name,
    holderName: p.holderName,
    seat,
    levelName: seat ? (sold?.levelName ?? p.level?.name ?? null) : null,
    tierName: p.tierName,
    totalPrice: p.totalPrice.toFixed(2),
    status: p.status,
    createdAt: p.createdAt,
    refundedAt: p.refundedAt,
    orders: orders.map(({ event: _event, ...o }) => toOrderResponse(o)),
  };
}

const isUniqueViolationOn = (err: unknown, what: string): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError &&
  err.code === 'P2002' &&
  JSON.stringify(err.meta ?? {}).includes(what);

/**
 * As `OrdersService.create`: retry once when a ticket code collides, when a repeat of this
 * confirmation committed first (the retry's replay finds it), or when the seat index refused a
 * seat (the retry's checks name it).
 */
const isRetryable = (err: unknown): boolean =>
  isUniqueViolationOn(err, 'code') ||
  isUniqueViolationOn(err, 'requestId') ||
  isUniqueViolationOn(err, 'ticket_one_valid_per_seat') ||
  isUniqueViolationOn(err, 'seatId');

/** A ticket type name as 041 matches them: trimmed, ignoring case. */
const nameKey = (name: string): string => name.trim().toLowerCase();

/**
 * Spec 042 FR-011 to FR-017 (research R2, R6, R10, R12): buying a pass in one transaction under
 * `lockPass`: the pass, one order per event not cancelled with one ticket each, priced by the
 * exact split, and the pass hold ended as bought; and the caller's passes.
 */
@Injectable()
export class PassPurchaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seatEvents: SeatEventsService,
  ) {}

  /** `buySeasonPass`: `201` for a new pass, `200` for a repeat of a confirmed `requestId`. */
  async buy(
    principal: Principal,
    seasonId: string,
    dto: SeasonPassInputDto,
  ): Promise<{ status: HttpStatus.OK | HttpStatus.CREATED; pass: SeasonPassResponse }> {
    // FR-013 (spec 017 FR-002): the name rule, before any lock; a refusal records nothing.
    const problem = holderNameProblem(dto.holderName);
    if (problem !== null) {
      throw new HttpException(
        {
          error: {
            code: 'HOLDER_NAME_INVALID',
            message: holderNameMessage(problem),
            details: { reason: problem },
          },
        },
        HttpStatus.BAD_REQUEST,
      );
    }
    const holderName = normalizeHolderName(dto.holderName as string);
    for (let attempt = 1; ; attempt++) {
      try {
        const { result, published } = await this.prisma.$transaction(
          (tx) => this.buyLocked(tx, principal, seasonId, dto, holderName),
          LOCKING_TX,
        );
        for (const p of published) this.seatEvents.publish(p.eventId, p.changes);
        return result;
      } catch (err) {
        if (!isRetryable(err) || attempt >= 2) throw err;
      }
    }
  }

  private async buyLocked(
    tx: Tx,
    principal: Principal,
    seasonId: string,
    dto: SeasonPassInputDto,
    holderName: string,
  ): Promise<PassLocked<{ status: HttpStatus.OK | HttpStatus.CREATED; pass: SeasonPassResponse }>> {
    const locks = await lockPass(tx, seasonId);
    const { season, live } = locks;
    const sub = principal.sub;

    // R6 (spec 006 FR-005): a repeated confirmation gets its pass back, before every other rule
    // (the Season's state, its sales end, events cancelled since, the pass hold). Repeats wait on
    // the locks above, so this lookup always sees an earlier one that committed.
    if (dto.requestId) {
      const earlier = await tx.seasonPass.findFirst({
        where: { customerSub: sub, requestId: dto.requestId },
        include: PASS_INCLUDE,
      });
      if (earlier) {
        const sameTier =
          earlier.tierName === null
            ? dto.tierName === undefined
            : dto.tierName !== undefined && nameKey(earlier.tierName) === nameKey(dto.tierName);
        if (earlier.seasonId !== season.id || earlier.holderName !== holderName || !sameTier) {
          throw conflict(
            'REQUEST_ID_REUSED',
            'This requestId was already used for a different pass. Start a new purchase.',
          );
        }
        return {
          result: { status: HttpStatus.OK, pass: toPassResponse(earlier) },
          published: [],
        };
      }
    }

    assertNotDraft(season);
    const { freed, current } = await closeForPass(tx, locks, sub);
    assertSelling(locks);

    if (season.layoutId) {
      if (dto.tierName !== undefined) {
        throw new BadRequestException({
          message: [`tierName must be omitted: ${season.name} sells seats; hold one first`],
        });
      }
      const reservations = current
        ? await tx.seatReservation.count({ where: { passHoldId: current.id, endedAt: null } })
        : 0;
      if (!current || reservations < live.length) {
        throw await this.reservationRequired(tx, season.id, sub);
      }
      return this.buySeat(tx, locks, principal, dto, holderName, current, freed);
    }
    if (dto.tierName === undefined) {
      throw new BadRequestException({
        message: [`tierName is required: ${season.name} is general admission`],
      });
    }
    return this.buyTier(tx, locks, principal, dto, holderName, dto.tierName, freed);
  }

  /**
   * FR-011 (contract 2.2.1): no live pass hold. `expired` says whether the caller's latest pass
   * hold of the Season ran out (it ended at its `expiresAt`); `false` when there is none, or an
   * admin's change, a release or a purchase ended it.
   */
  private async reservationRequired(tx: Tx, seasonId: string, sub: string) {
    const latest = await tx.seasonPassHold.findFirst({
      where: { seasonId, customerSub: sub },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const expired =
      latest !== null &&
      latest.endedAt !== null &&
      latest.endedAt.getTime() === latest.expiresAt.getTime();
    return conflict(
      'RESERVATION_REQUIRED',
      expired
        ? 'Your seat hold for this pass ran out. Pick a seat again to buy the pass.'
        : 'You have no seat held for this pass. Pick a seat first.',
      { expired },
    );
  }

  /** FR-011, FR-012: a seated pass, from the caller's live pass hold. */
  private async buySeat(
    tx: Tx,
    locks: PassLocks,
    principal: Principal,
    dto: SeasonPassInputDto,
    holderName: string,
    current: { id: string; seatId: string },
    freed: Map<string, SeatMove[]>,
  ) {
    const { season, live } = locks;
    const [seat] = await tx.$queryRaw<
      {
        section: string;
        row: number;
        seat: number;
        rowLabel: string;
        seatLabel: string;
        levelId: string;
        levelName: string;
        price: Prisma.Decimal | null;
      }[]
    >`
      SELECT sec."name" AS "section", r."number" AS "row", s."number" AS "seat",
             r."label" AS "rowLabel", s."label" AS "seatLabel", pl."id"::text AS "levelId",
             pl."name" AS "levelName", sp."price"
      FROM "Seat" s
      JOIN "SeatRow" r ON r."id" = s."rowId"
      JOIN "Section" sec ON sec."id" = s."sectionId"
      JOIN "PriceLevel" pl ON pl."id" = ${SEAT_LEVEL_SQL}
      LEFT JOIN "SeasonPrice" sp ON sp."seasonId" = ${season.id}::uuid AND sp."levelId" = pl."id"
      WHERE s."id" = ${current.seatId}::uuid`;
    // Every level of a Season on sale is priced (041's publish and update rules).
    if (!seat?.price)
      throw new Error(`Season ${season.id} has no price for seat ${current.seatId}.`);

    await assertPassLimit(tx, season, principal.sub);
    for (const e of live) await assertTicketLimit(tx, e, principal.sub);

    const shares = splitPassPrice(seat.price, live.length);
    const pass = await tx.seasonPass.create({
      data: {
        seasonId: season.id,
        customerSub: principal.sub,
        customerUsername: principal.username,
        holderName,
        seatId: current.seatId,
        seatSection: seat.section,
        seatRowLabel: seat.rowLabel,
        seatLabel: seat.seatLabel,
        levelId: seat.levelId,
        totalPrice: seat.price,
        requestId: dto.requestId ?? null,
      },
    });
    for (const [i, e] of live.entries()) {
      await tx.order.create({
        data: {
          eventId: e.id,
          seasonPassId: pass.id,
          customerSub: principal.sub,
          customerUsername: principal.username,
          holderName,
          quantity: 1,
          unitPrice: shares[i],
          totalPrice: shares[i],
          tickets: {
            create: [
              {
                eventId: e.id,
                code: ticketCode(),
                price: shares[i],
                seatId: current.seatId,
                seatSection: seat.section,
                seatRow: seat.row,
                seatNumber: seat.seat,
                seatRowLabel: seat.rowLabel,
                seatLabel: seat.seatLabel,
                levelName: seat.levelName,
              },
            ],
          },
        },
      });
    }
    // The bought seat leaves the pass hold with the tickets, under the same locks, so it is never
    // both held and sold (spec 015 R7); the pass hold ends as bought.
    for (const e of locks.events) {
      const holds = (await liveHolds(tx, e.id)).filter((h) => h.passHoldId === current.id);
      await endHolds(tx, e.id, holds, 'BOUGHT');
    }
    await endPassHolds(tx, Prisma.sql`p."id" = ${current.id}::uuid`);
    return {
      result: { status: HttpStatus.CREATED as const, pass: await this.read(tx, pass.id) },
      published: await publishable(tx, locks, freed, {
        to: 'sold',
        seatId: current.seatId,
        from: 'reserved',
        at: live.map((e) => e.id),
      }),
    };
  }

  /** FR-011, R10: a general-admission pass, one ticket of the named type per event. */
  private async buyTier(
    tx: Tx,
    locks: PassLocks,
    principal: Principal,
    dto: SeasonPassInputDto,
    holderName: string,
    tierName: string,
    freed: Map<string, SeatMove[]>,
  ) {
    const { season, live } = locks;
    const prices = await tx.seasonPrice.findMany({
      where: { seasonId: season.id, tierName: { not: null } },
    });
    const priced = prices.find((p) => nameKey(p.tierName!) === nameKey(tierName));
    if (!priced) {
      throw new BadRequestException({
        message: [
          `tierName "${tierName.trim()}" is not a ticket type ${season.name} sells passes for`,
        ],
      });
    }
    await assertPassLimit(tx, season, principal.sub);

    const tiers: { id: string }[] = [];
    for (const e of live) {
      // 041 keeps a ticket type of every priced name at every event of the Season.
      const tier = await tx.ticketTier.findFirst({
        where: { eventId: e.id, name: { equals: priced.tierName!.trim(), mode: 'insensitive' } },
      });
      if (!tier) throw new Error(`Event ${e.id} has no ticket type ${priced.tierName}.`);
      // R6: capacity per event for the type, as createLocked counts it.
      const available = Math.max(
        0,
        Math.min(
          e.totalTicketCapacity - (await ticketsSold(tx, { eventId: e.id })),
          tier.quantity - (await ticketsSold(tx, { eventId: e.id, tierId: tier.id })),
        ),
      );
      if (available < 1) {
        throw conflict('SOLD_OUT', `${tier.name} tickets are sold out for ${e.name}.`, {
          eventId: e.id,
          available,
          requested: 1,
        });
      }
      await assertTicketLimit(tx, e, principal.sub);
      tiers.push(tier);
    }

    const shares = splitPassPrice(priced.price, live.length);
    const pass = await tx.seasonPass.create({
      data: {
        seasonId: season.id,
        customerSub: principal.sub,
        customerUsername: principal.username,
        holderName,
        tierName: priced.tierName,
        totalPrice: priced.price,
        requestId: dto.requestId ?? null,
      },
    });
    for (const [i, e] of live.entries()) {
      await tx.order.create({
        data: {
          eventId: e.id,
          seasonPassId: pass.id,
          tierId: tiers[i].id,
          customerSub: principal.sub,
          customerUsername: principal.username,
          holderName,
          quantity: 1,
          unitPrice: shares[i],
          totalPrice: shares[i],
          tickets: {
            create: [{ eventId: e.id, tierId: tiers[i].id, code: ticketCode(), price: shares[i] }],
          },
        },
      });
    }
    return {
      result: { status: HttpStatus.CREATED as const, pass: await this.read(tx, pass.id) },
      published: await publishable(tx, locks, freed, null),
    };
  }

  private async read(db: Tx | PrismaService, id: string): Promise<SeasonPassResponse> {
    return toPassResponse(
      await db.seasonPass.findUniqueOrThrow({ where: { id }, include: PASS_INCLUDE }),
    );
  }

  /**
   * `listMyPasses` (FR-017): the caller's passes, newest first, refunded ones included, each with
   * its orders and tickets. `sub` always comes from the validated token.
   */
  async mine(principal: Principal): Promise<SeasonPassResponse[]> {
    const passes = await this.prisma.seasonPass.findMany({
      where: { customerSub: principal.sub },
      include: PASS_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return passes.map(toPassResponse);
  }
}
