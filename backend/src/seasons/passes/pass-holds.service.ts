import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatEventTime } from '@queuepass/shared';
import type { Principal } from '../../auth/principal';
import { conflict } from '../../common/conflict';
import { LOCKING_TX, customerHeld } from '../../common/event-lock';
import { limitMessage } from '../../common/ticket-limit';
import { PrismaService } from '../../prisma/prisma.service';
import {
  closeEndedPassHolds,
  closeRunOut,
  endHolds,
  endPassHolds,
  fromHeld,
  liveHolds,
  waitingSeats,
} from '../../reservations/holds';
import { sequence, toChanges, type SeatChanges, type SeatMove } from '../../seating/seat-changes';
import { SeatEventsService } from '../../seating/seat-events.service';
import { SEAT_LEVEL_SQL } from '../../seating/seat-levels';
import { badSeats, labelOf, seatText, type ResolvedSeat } from '../../seating/seat-rules';
import { PassHoldInputDto } from './dto/pass-hold-input.dto';
import { currentPassHold, readPassHold, type PassHoldResponse } from './pass-hold-state';
import { lockPass, type PassEvent, type PassLocks, type PassSeason } from './pass-lock';
import { passLimitProblem, ticketLimitProblem } from './pass-rules';

type Tx = Prisma.TransactionClient;

/** What a locked pass path did, and each event's seat changes to publish once it has committed. */
export interface PassLocked<T> {
  result: T;
  published: { eventId: string; changes: SeatChanges }[];
}

/**
 * Research R2: a unique index refused a hold, a reservation or a pass hold. Under the locks only a
 * write from outside the Backend can cause it; the retry's checks then name the seat.
 */
const isHoldCollision = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError &&
  /seat_hold_one_live_per_seat|seat_reservation_one_active|seat_reservation_one_per_pass_hold_event|season_pass_hold_one_live/.test(
    `${err.message} ${JSON.stringify(err.meta ?? {})}`,
  );

/** `HH:MM:SS UTC` of a time, for refusal messages, as the single hold's wait says it. */
const utcTime = (d: Date): string => `${d.toISOString().slice(11, 19)} UTC`;

/** A draft is `404` for a pass path, as `getSeason` is for customers (contract 2.2.1). */
export function assertNotDraft(season: PassSeason): void {
  if (season.status === 'DRAFT') {
    throw new NotFoundException(`No season exists with id ${season.id}.`);
  }
}

/**
 * Spec 042 FR-015: a Season a pass can be held or bought for: on sale (`409 SEASON_NOT_ON_SALE`),
 * before its sales end, with an event not cancelled (`409 SEASON_SALES_CLOSED`, the message saying
 * which). Draft first (`assertNotDraft`).
 */
export function assertSelling(locks: PassLocks): void {
  const { season, live } = locks;
  if (season.status !== 'ON_SALE') {
    throw conflict('SEASON_NOT_ON_SALE', `${season.name} is no longer on sale.`, {
      status: season.status,
    });
  }
  const details = { salesEndAt: season.salesEndAt.toISOString() };
  if (live.length === 0) {
    throw conflict(
      'SEASON_SALES_CLOSED',
      `Every event of ${season.name} has been cancelled, so its passes are no longer sold.`,
      details,
    );
  }
  if (season.salesEnded) {
    throw conflict(
      'SEASON_SALES_CLOSED',
      `Pass sales for ${season.name} ended ${formatEventTime(season.salesEndAt, season.zone)}.`,
      details,
    );
  }
}

/** FR-014 (R6): `maxPassesPerCustomer` over the caller's active passes of the Season. */
export async function assertPassLimit(tx: Tx, season: PassSeason, customerSub: string) {
  const active = await tx.seasonPass.count({
    where: { seasonId: season.id, customerSub, status: 'ACTIVE' },
  });
  const problem = passLimitProblem(active, season.maxPassesPerCustomer);
  if (!problem) return;
  const passes = (n: number) => `${n} ${n === 1 ? 'pass' : 'passes'}`;
  throw conflict(
    'PASS_LIMIT_REACHED',
    `${season.name} allows ${passes(problem.limit)} per customer, and you already have ` +
      `${problem.held}.`,
    problem,
  );
}

/** FR-014 (R6): each event's `016` limit, the pass counted as one ticket, valid tickets only. */
export async function assertTicketLimit(tx: Tx, event: PassEvent, customerSub: string) {
  const limit = event.maxTicketsPerCustomer;
  if (limit === null) return;
  const held = await customerHeld(tx, event.id, customerSub);
  const problem = ticketLimitProblem(held, limit);
  if (!problem) return;
  throw conflict('TICKET_LIMIT_REACHED', limitMessage(event.name, limit, held, 1), {
    eventId: event.id,
    ...problem,
  });
}

/**
 * R4: every locked pass path first ends, at each of the Season's events, the reservations whose 5
 * minutes ran out; then the caller's pass hold of the Season if it is no longer live (so it never
 * blocks a new one); then the leftovers of every pass hold that has ended. Returns the freed seats
 * per event, and the caller's live pass hold, if any.
 */
export async function closeForPass(
  tx: Tx,
  locks: PassLocks,
  customerSub: string,
): Promise<{ freed: Map<string, SeatMove[]>; current: { id: string; seatId: string } | null }> {
  const freed = new Map<string, SeatMove[]>(locks.events.map((e) => [e.id, []]));
  for (const e of locks.events) freed.get(e.id)!.push(...fromHeld(await closeRunOut(tx, e.id)));
  let current = await currentPassHold(tx, locks.season.id, customerSub);
  if (current && !current.live) {
    await endPassHolds(tx, Prisma.sql`p."id" = ${current.id}::uuid`);
    current = null;
  }
  for (const e of locks.events) {
    freed.get(e.id)!.push(...fromHeld(await closeEndedPassHolds(tx, e.id)));
  }
  return {
    freed,
    current: current && current.seatId ? { id: current.id, seatId: current.seatId } : null,
  };
}

/** Each event's moves as its changes, one `seq` per event under its lock (spec 038 R12). */
export async function publishable(
  tx: Tx,
  locks: PassLocks,
  opened: Map<string, SeatMove[]>,
  moved: {
    to: 'reserved' | 'sold';
    seatId: string;
    from: 'open' | 'reserved';
    at: string[];
  } | null,
): Promise<PassLocked<null>['published']> {
  const published: PassLocked<null>['published'] = [];
  for (const e of locks.events) {
    const changes = [
      ...(await toChanges(tx, e.layoutId, opened.get(e.id) ?? [], 'open')),
      ...(moved && moved.at.includes(e.id)
        ? await toChanges(tx, e.layoutId, [{ seatId: moved.seatId, from: moved.from }], moved.to)
        : []),
    ];
    published.push({ eventId: e.id, changes: await sequence(tx, e.id, changes) });
  }
  return published;
}

/**
 * Spec 042 FR-006 to FR-010, FR-014 to FR-016 (research R2–R6): holding one seat at every event of
 * a Season under one 5-minute timer, all or nothing; replacing it in the same step; reading and
 * releasing it. Every write runs under `lockPass` (R2); seat changes are published per event only
 * after the commit (spec 015 R9).
 */
@Injectable()
export class PassHoldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seatEvents: SeatEventsService,
  ) {}

  /** `holdSeasonSeat`: `201` for a new pass hold, `200` for the seat already held (a retry). */
  async hold(
    principal: Principal,
    seasonId: string,
    dto: PassHoldInputDto,
  ): Promise<{ status: HttpStatus.OK | HttpStatus.CREATED; passHold: PassHoldResponse }> {
    for (let attempt = 1; ; attempt++) {
      try {
        const { result, published } = await this.prisma.$transaction(
          (tx) => this.holdLocked(tx, principal, seasonId, dto),
          LOCKING_TX,
        );
        for (const p of published) this.seatEvents.publish(p.eventId, p.changes);
        return result;
      } catch (err) {
        if (!isHoldCollision(err) || attempt >= 2) throw err;
      }
    }
  }

  private async holdLocked(
    tx: Tx,
    principal: Principal,
    seasonId: string,
    dto: PassHoldInputDto,
  ): Promise<
    PassLocked<{ status: HttpStatus.OK | HttpStatus.CREATED; passHold: PassHoldResponse }>
  > {
    // 1. Every lock (R2), then what ran out or ended elsewhere (R4).
    const locks = await lockPass(tx, seasonId);
    const { season, live } = locks;
    assertNotDraft(season);
    const sub = principal.sub;
    const { freed, current } = await closeForPass(tx, locks, sub);

    // 2. The Season (FR-015), before anything is held or given back: a retry too is refused once
    //    the Season is off sale or its pass sales have ended (042 review).
    assertSelling(locks);

    // 3. A retry of the seat already held gets that pass hold back, unchanged (FR-007).
    const named = season.layoutId ? await this.findSeat(tx, season.layoutId, dto) : null;
    if (current && named && current.seatId === named.seatId) {
      return {
        result: { status: HttpStatus.OK, passHold: await readPassHold(tx, current.id) },
        published: await publishable(tx, locks, freed, null),
      };
    }

    // 4. General admission, the passes per customer (FR-014).
    if (!season.layoutId) {
      throw badSeats(
        `${season.name} is general admission: it has no seats to hold. Buy its pass by ticket type.`,
      );
    }
    const seat = named ?? (await this.notInLayout(tx, season.layoutId, dto));
    await assertPassLimit(tx, season, sub);

    // 5. The seat at every event not cancelled, all or nothing (FR-006), and each event's limit.
    for (const e of live) await this.assertOpenAt(tx, e, seat, sub, dto);
    for (const e of live) await assertTicketLimit(tx, e, sub);

    // 6. Writes, every lock held: the replaced pass hold ends as released (its seat waits 2
    //    minutes for this customer, as 033), then the new pass hold, then its reservations.
    if (current) {
      for (const e of locks.events) {
        const mine = (await liveHolds(tx, e.id)).filter((h) => h.passHoldId === current.id);
        await endHolds(tx, e.id, mine, 'RELEASED');
        freed.get(e.id)!.push(...fromHeld(mine));
      }
      await endPassHolds(tx, Prisma.sql`p."id" = ${current.id}::uuid`);
    }
    const [{ id }] = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO "SeasonPassHold" ("id", "seasonId", "customerSub", "seatId", "createdAt", "expiresAt")
      VALUES (gen_random_uuid(), ${season.id}::uuid, ${sub}, ${seat.seatId}::uuid,
              now(), now() + interval '5 minutes')
      RETURNING "id"::text AS "id"`;
    for (const e of live) {
      const [reservation] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO "SeatReservation" ("id", "eventId", "customerSub", "createdAt", "expiresAt",
                                       "passHoldId")
        SELECT gen_random_uuid(), ${e.id}::uuid, ${sub}, p."createdAt", p."expiresAt", p."id"
        FROM "SeasonPassHold" p WHERE p."id" = ${id}::uuid
        RETURNING "id"::text AS "id"`;
      await tx.$executeRaw`
        INSERT INTO "SeatHold" ("id", "reservationId", "eventId", "seatId", "seatSection",
                                "seatRow", "seatNumber", "createdAt")
        VALUES (gen_random_uuid(), ${reservation.id}::uuid, ${e.id}::uuid, ${seat.seatId}::uuid,
                ${seat.section}, ${seat.row}, ${seat.seat}, now())`;
    }
    return {
      result: { status: HttpStatus.CREATED, passHold: await readPassHold(tx, id) },
      published: await publishable(tx, locks, freed, {
        to: 'reserved',
        seatId: seat.seatId,
        from: 'open',
        at: live.map((e) => e.id),
      }),
    };
  }

  /**
   * FR-006 (research R3): the seat is open at this event for this customer: on sale, not sold, not
   * held by anyone (the caller's own single reservation included), and not waiting for them (the
   * 2-minute wait over both kinds of reservation). Each refusal names the event.
   */
  private async assertOpenAt(
    tx: Tx,
    event: PassEvent,
    seat: ResolvedSeat,
    sub: string,
    dto: PassHoldInputDto,
  ): Promise<void> {
    const label = labelOf(seat);
    const off = await tx.eventOffSaleSeat.findUnique({
      where: { eventId_seatId: { eventId: event.id, seatId: seat.seatId } },
    });
    if (off) {
      throw conflict('SEAT_OFF_SALE', `${seatText(seat)} is not on sale for ${event.name}.`, {
        eventId: event.id,
        seats: [dto.seat],
      });
    }
    const sold = await tx.ticket.count({
      where: { eventId: event.id, seatId: seat.seatId, status: 'VALID' },
    });
    if (sold > 0) {
      throw conflict('SEAT_TAKEN', `${seatText(seat)} is already taken for ${event.name}.`, {
        eventId: event.id,
        seats: [label],
      });
    }
    // Any live hold of the seat at the event, after closeRunOut and closeEndedPassHolds.
    const [held] = await tx.$queryRaw<{ customerSub: string; passHoldId: string | null }[]>`
      SELECT r."customerSub", r."passHoldId"::text AS "passHoldId"
      FROM "SeatHold" h JOIN "SeatReservation" r ON r."id" = h."reservationId"
      WHERE h."eventId" = ${event.id}::uuid AND h."seatId" = ${seat.seatId}::uuid
        AND h."releasedAt" IS NULL
      LIMIT 1`;
    if (held) {
      const inCart = held.customerSub === sub && held.passHoldId === null;
      throw conflict(
        'SEAT_TAKEN',
        inCart
          ? `${seatText(seat)} is in your cart for ${event.name}: release it from your cart; ` +
              'you can hold it for a pass 2 minutes later.'
          : `${seatText(seat)} is reserved by another customer for ${event.name}.`,
        { eventId: event.id, seats: [label], reserved: [label] },
      );
    }
    const [waiting] = await waitingSeats(tx, event.id, sub, [seat.seatId], 'any');
    if (waiting) {
      throw conflict(
        'SEAT_COOLDOWN',
        `Your reservation of ${seatText(seat)} for ${event.name} ended less than 2 minutes ago. ` +
          `You can hold it for a pass again at ${utcTime(waiting.availableAt)}.`,
        { eventId: event.id, seats: [label], availableAt: waiting.availableAt.toISOString() },
      );
    }
  }

  /** The named seat of the Season's layout, with its labels and level, or `null`. */
  private async findSeat(
    tx: Tx,
    layoutId: string,
    dto: PassHoldInputDto,
  ): Promise<ResolvedSeat | null> {
    const c = dto.seat;
    const [seat] = await tx.$queryRaw<ResolvedSeat[]>`
      SELECT s."id"::text AS "seatId", sec."id"::text AS "sectionId", sec."name" AS "section",
             r."number" AS "row", s."number" AS "seat", r."label" AS "rowLabel",
             s."label" AS "seatLabel", pl."id"::text AS "levelId", pl."name" AS "levelName"
      FROM "Section" sec
      JOIN "SeatRow" r ON r."sectionId" = sec."id" AND r."number" = ${c.row}::int
      JOIN "Seat" s ON s."rowId" = r."id" AND s."number" = ${c.seat}::int
      JOIN "PriceLevel" pl ON pl."id" = ${SEAT_LEVEL_SQL}
      WHERE sec."id" = ${c.sectionId}::uuid AND sec."layoutId" = ${layoutId}::uuid`;
    return seat ?? null;
  }

  /** `400` for a seat `findSeat` did not find, saying whether its section is of the layout. */
  private async notInLayout(tx: Tx, layoutId: string, dto: PassHoldInputDto): Promise<never> {
    const c = dto.seat;
    const section = await tx.section.findFirst({
      where: { id: c.sectionId, layoutId },
      select: { name: true },
    });
    throw badSeats(
      section
        ? `${seatText({ section: section.name, row: c.row, seat: c.seat })} is not in the layout`
        : `section ${c.sectionId} is not part of this Season's layout`,
    );
  }

  /**
   * `releaseSeasonSeat`: ends the caller's pass hold of the Season and its reservations as a
   * release (the 2-minute wait applies, as 033). Nothing to release is not an error (`204`).
   */
  async release(principal: Principal, seasonId: string): Promise<void> {
    const published = await this.prisma.$transaction(async (tx) => {
      const locks = await lockPass(tx, seasonId);
      assertNotDraft(locks.season);
      const { freed, current } = await closeForPass(tx, locks, principal.sub);
      if (current) {
        for (const e of locks.events) {
          const mine = (await liveHolds(tx, e.id)).filter((h) => h.passHoldId === current.id);
          await endHolds(tx, e.id, mine, 'RELEASED');
          freed.get(e.id)!.push(...fromHeld(mine));
        }
        await endPassHolds(tx, Prisma.sql`p."id" = ${current.id}::uuid`);
      }
      return publishable(tx, locks, freed, null);
    }, LOCKING_TX);
    for (const p of published) this.seatEvents.publish(p.eventId, p.changes);
  }

  /** `getMyPassHold`: the caller's live pass hold of the Season (R4's rule), or `404`. */
  async mine(principal: Principal, seasonId: string): Promise<PassHoldResponse> {
    const current = await currentPassHold(this.prisma, seasonId, principal.sub);
    if (!current || !current.live) {
      throw new NotFoundException('You have no seat held for a pass of this Season.');
    }
    return readPassHold(this.prisma, current.id);
  }
}
