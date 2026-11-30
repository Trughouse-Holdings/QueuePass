import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Reservation } from '@queuepass/shared';
import { RESERVATION_LIMITS } from '@queuepass/shared';
import type { Principal } from '../auth/principal';
import { conflict, eventCancelled } from '../common/conflict';
import { LOCKING_TX, customerHeld, lockEvent, type LockedEvent } from '../common/event-lock';
import { limitMessage } from '../common/ticket-limit';
import { PrismaService } from '../prisma/prisma.service';
import { SeatEventsService } from '../seating/seat-events.service';
import { SEAT_LEVEL_SQL } from '../seating/seat-levels';
import { sequence, toChanges, type SeatChanges } from '../seating/seat-changes';
import {
  badSeats,
  labelOf,
  resolveSeats,
  seatText,
  soldSeats,
  sortSeats,
  type ResolvedSeat,
} from '../seating/seat-rules';
import { ReservationInputDto } from './dto/reservation-input.dto';
import { ReservationReleaseDto } from './dto/reservation-release.dto';
import {
  closeEndedPassHolds,
  closeRunOut,
  endHolds,
  endPassHolds,
  fromHeld,
  liveHolds,
  presaleRefusal,
  presaleUntil,
  seatsTaken,
  waitingSeats,
} from './holds';

type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;

/**
 * What a locked path did, and the seat changes to publish once it has committed, with the seq its
 * transaction set (spec 038 research R12).
 */
interface Locked<T> {
  result: T;
  changes: SeatChanges;
}

/**
 * Research R2, T027: a unique index refused a hold or a second active reservation. Under the event
 * lock only a write from outside the Backend can cause it; the retry's checks then name the seat.
 */
const isHoldCollision = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError &&
  /seat_hold_one_live_per_seat|seat_reservation_one_active/.test(
    `${err.message} ${JSON.stringify(err.meta ?? {})}`,
  );

/** `HH:MM:SS UTC` of a time, for refusal messages; the apps show it in the viewer's own zone. */
const utcTime = (d: Date): string => `${d.toISOString().slice(11, 19)} UTC`;

/**
 * Spec 015 US1 (research R5â€“R8): reserving seats for 5 minutes, adding to and releasing them, and
 * releasing them all on logout. Every write takes the event's row lock first, the lock orders take
 * (research R2), then closes run-out reservations (research R3). Seat changes are published only
 * after the transaction commits (research R9).
 */
@Injectable()
export class ReservationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seatEvents: SeatEventsService,
  ) {}

  async reserve(
    principal: Principal,
    eventId: string,
    dto: ReservationInputDto,
  ): Promise<{ status: HttpStatus.OK | HttpStatus.CREATED; reservation: Reservation }> {
    for (let attempt = 1; ; attempt++) {
      try {
        const { result, changes } = await this.prisma.$transaction(
          (tx) => this.reserveLocked(tx, principal, eventId, dto),
          LOCKING_TX,
        );
        this.seatEvents.publish(eventId, changes);
        return result;
      } catch (err) {
        if (!isHoldCollision(err) || attempt >= 2) throw err;
      }
    }
  }

  /**
   * Research R5, steps 1 to 7, in order (spec 033 research R4 renumbered 4 and 5: the sold or taken
   * check now runs before the 2-minute wait). All or nothing: any refusal rolls everything back.
   */
  private async reserveLocked(
    tx: Tx,
    principal: Principal,
    eventId: string,
    dto: ReservationInputDto,
  ): Promise<Locked<{ status: HttpStatus.OK | HttpStatus.CREATED; reservation: Reservation }>> {
    // 1. Lock, then close what has run out, so its seats are free for this request. Spec 042
    //    (research R4): and the leftovers of pass holds that have ended.
    const event = await lockEvent(tx, eventId);
    const freed = [
      ...(await closeRunOut(tx, eventId)),
      ...(await closeEndedPassHolds(tx, eventId)),
    ];

    // 2. The event itself. Sales close by the database's clock (research R3).
    if (event.status === 'CANCELLED') throw eventCancelled(event.name);
    if (await salesClosed(tx, eventId)) {
      throw conflict('SALES_CLOSED', `Sales for ${event.name} closed when it ended.`);
    }
    // Spec 042 FR-018: the Season's presale, after the cancelled and sales-closed refusals.
    const presale = await presaleUntil(tx, eventId);
    if (presale) throw presaleRefusal(event.name, presale);
    if (!event.reservedSeating) {
      throw badSeats('seats can only be reserved for an event with reserved seating');
    }

    // 3. The order's seat rules (seat-rules.ts), then this customer's active reservation.
    // Spec 042 (research R3; 041 R7): this customer's single reservation, never a pass one.
    const holds = await liveHolds(tx, eventId);
    const active = await tx.seatReservation.findFirst({
      where: { eventId, customerSub: principal.sub, endedAt: null, passHoldId: null },
    });
    const mine = active ? holds.filter((h) => h.reservationId === active.id) : [];
    // Spec 038 (research R10): any seats of the event on sale, of any levels; off sale is 409.
    const seats = await resolveSeats(tx, event, dto.seats);
    const already = seats.filter((s) => mine.some((h) => h.seatId === s.seatId));
    if (already.length > 0) {
      throw badSeats(`${seatText(already[0])} is already in your reservation`);
    }

    // 4. Seats sold, or in another customer's reservation (FR-002). Before the wait, so a seat
    //    both taken and waiting is refused as taken, the truer reason (spec 033 research R4).
    //    Spec 042 (research R3): a seat in any pass hold, the caller's own included, is taken.
    const sold = await soldSeats(tx, eventId, seats);
    const named = holds.filter((h) => seats.some((s) => s.seatId === h.seatId));
    const others = named.filter((h) => h.customerSub !== principal.sub);
    const inMyPass = named.filter((h) => h.customerSub === principal.sub && h.passHoldId !== null);
    if (sold.length > 0 || others.length > 0 || inMyPass.length > 0) {
      throw seatsTaken(sold, others, inMyPass);
    }

    // 5. The 2-minute wait on seats of this customer's recently ended reservations (FR-004a, as
    //    spec 033 FR-006 amends it; research R4).
    await this.assertNoWait(tx, eventId, principal.sub, seats);

    // 6. At most 10 seats, and no more than the 016 limit allows, counting valid tickets only.
    const total = mine.length + seats.length;
    if (total > RESERVATION_LIMITS.maxSeats) {
      throw badSeats(
        `a reservation holds at most ${RESERVATION_LIMITS.maxSeats} seats; ` +
          `this one would hold ${total}`,
      );
    }
    const limit = event.maxTicketsPerCustomer;
    if (limit !== null) {
      const held = await customerHeld(tx, eventId, principal.sub);
      const remaining = Math.max(0, limit - held);
      if (total > remaining) {
        throw conflict('TICKET_LIMIT_REACHED', limitMessage(event.name, limit, held, total), {
          limit,
          held,
          remaining,
          requested: total,
        });
      }
    }

    // 7. A new reservation, or the seats added to the active one with its expiresAt unchanged.
    const reservationId = active?.id ?? (await this.insertReservation(tx, event, principal));
    await this.insertHolds(tx, eventId, reservationId, seats);

    const reservation = await loadReservation(tx, reservationId);
    if (!reservation) throw new Error(`Reservation ${reservationId} vanished in its transaction.`);
    // Spec 038 research R12: one seq for this transaction's changes, under the event lock.
    const changes = [
      ...(await toChanges(tx, event.layoutId, fromHeld(freed), 'open')),
      ...(await toChanges(
        tx,
        event.layoutId,
        seats.map((s) => ({ seatId: s.seatId, from: 'open' as const })),
        'reserved',
      )),
    ];
    return {
      result: { status: active ? HttpStatus.OK : HttpStatus.CREATED, reservation },
      changes: await sequence(tx, eventId, changes),
    };
  }

  /**
   * Spec 033 FR-006 (research R4): a seat waits when it left one of this customer's reservations
   * released, run out, or on logout, less than 2 minutes ago (`waitingSeats`). A seat released
   * from the still-active reservation is not blocked: it can be held again at once, into it. Spec
   * 042 (research R3): single reservations only; a seat that left a pass hold doesn't wait here.
   */
  private async assertNoWait(
    tx: Tx,
    eventId: string,
    customerSub: string,
    seats: ResolvedSeat[],
  ): Promise<void> {
    const waiting = await waitingSeats(
      tx,
      eventId,
      customerSub,
      seats.map((s) => s.seatId),
      'single',
    );
    if (waiting.length === 0) return;
    const labels = sortSeats(waiting.map(labelOf));
    const availableAt = new Date(Math.max(...waiting.map((h) => h.availableAt.getTime())));
    throw conflict(
      'SEAT_COOLDOWN',
      `Your reservation of ${labels.map(seatText).join('; ')} ended less than 2 minutes ago. ` +
        `You can reserve ${labels.length === 1 ? 'it' : 'them'} again at ${utcTime(availableAt)}.`,
      { seats: labels, availableAt: availableAt.toISOString() },
    );
  }

  /** Spec 038 research R10: a seated event's reservation has no tier (`tierId` NULL). */
  private async insertReservation(
    tx: Tx,
    event: LockedEvent,
    principal: Principal,
  ): Promise<string> {
    const [{ id }] = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO "SeatReservation" ("id", "eventId", "customerSub", "createdAt", "expiresAt")
      VALUES (gen_random_uuid(), ${event.id}::uuid, ${principal.sub},
              now(), now() + interval '5 minutes')
      RETURNING "id"`;
    return id;
  }

  private async insertHolds(
    tx: Tx,
    eventId: string,
    reservationId: string,
    seats: ResolvedSeat[],
  ): Promise<void> {
    for (const s of seats) {
      await tx.$executeRaw`
        INSERT INTO "SeatHold" ("id", "reservationId", "eventId", "seatId", "seatSection",
                                "seatRow", "seatNumber", "createdAt")
        VALUES (gen_random_uuid(), ${reservationId}::uuid, ${eventId}::uuid, ${s.seatId}::uuid,
                ${s.section}, ${s.row}, ${s.seat}, now())`;
    }
  }

  /**
   * Research R8: releases the listed seats, or all of them, with `RELEASED`, and ends the
   * reservation once no seat is left; its released seats then wait 2 minutes from that end (spec
   * 033 research R4). Without an active reservation nothing happens, so a repeat is harmless.
   */
  async release(
    principal: Principal,
    eventId: string,
    dto: ReservationReleaseDto,
  ): Promise<{ reservation: Reservation | null }> {
    const { result, changes } = await this.prisma.$transaction(async (tx) => {
      const event = await lockEvent(tx, eventId);
      // Spec 042 (research R3, R4): leftovers of ended pass holds end too; the single
      // reservation is the one released, never a pass one.
      const freed = [
        ...(await closeRunOut(tx, eventId)),
        ...(await closeEndedPassHolds(tx, eventId)),
      ];
      const active = await tx.seatReservation.findFirst({
        where: { eventId, customerSub: principal.sub, endedAt: null, passHoldId: null },
      });
      const opened = await toChanges(tx, event.layoutId, fromHeld(freed), 'open');
      if (!active) {
        return { result: { reservation: null }, changes: await sequence(tx, eventId, opened) };
      }

      const mine = (await liveHolds(tx, eventId)).filter((h) => h.reservationId === active.id);
      let targets = mine;
      if (dto.seats) {
        const sections =
          event.layoutId === null
            ? []
            : await tx.section.findMany({ where: { layoutId: event.layoutId } });
        targets = dto.seats.map((c) => {
          const name = sections.find((s) => s.id === c.sectionId)?.name;
          const hold = mine.find((h) => h.section === name && h.row === c.row && h.seat === c.seat);
          if (!hold) {
            const label = name ? seatText({ section: name, row: c.row, seat: c.seat }) : null;
            throw badSeats(
              label
                ? `${label} is not in your reservation`
                : `section ${c.sectionId} is not part of this venue's layout`,
            );
          }
          return hold;
        });
      }
      await endHolds(tx, eventId, targets, 'RELEASED');
      const released = await toChanges(tx, event.layoutId, fromHeld(targets), 'open');
      return {
        result: { reservation: await loadReservation(tx, active.id) },
        changes: await sequence(tx, eventId, [...opened, ...released]),
      };
    }, LOCKING_TX);
    this.seatEvents.publish(eventId, changes);
    return result;
  }

  /**
   * Research R8: the caller's active reservations, for every event, newest first. Spec 042 (041
   * R7): single reservations only; a pass hold never shows in the cart.
   */
  listMine(principal: Principal): Promise<Reservation[]> {
    return loadReservations(
      this.prisma,
      Prisma.sql`r."customerSub" = ${principal.sub} AND r."endedAt" IS NULL AND now() < r."expiresAt"
                 AND r."passHoldId" IS NULL`,
    );
  }

  /**
   * Research R8: logout. Ends every active reservation of the caller with `LOGOUT`, one event at a
   * time in event-id order, each in its own transaction under that event's lock.
   */
  async releaseAllMine(principal: Principal): Promise<{ released: number }> {
    // Spec 042 research R2, R4: first the caller's live pass holds end whole, their rows locked in
    // id order, in a transaction of their own that takes no event lock and commits before the
    // loop (nothing may take an event lock while holding a pass hold row).
    await this.prisma.$transaction(
      (tx) => endPassHolds(tx, Prisma.sql`p."customerSub" = ${principal.sub}`),
      LOCKING_TX,
    );
    const events = await this.prisma.seatReservation.findMany({
      where: { customerSub: principal.sub, endedAt: null },
      select: { eventId: true },
      distinct: ['eventId'],
      orderBy: { eventId: 'asc' },
    });
    let released = 0;
    for (const { eventId } of events) {
      try {
        const { result, changes } = await this.prisma.$transaction(async (tx) => {
          const event = await lockEvent(tx, eventId);
          const freed = await closeRunOut(tx, eventId);
          // Every live hold of the caller, single and pass, ends LOGOUT (the 2-minute wait
          // applies, 033); only then other customers' leftovers of ended pass holds (spec 042
          // R4), so the caller's pass seats are never ended CLOSED.
          const mine = (await liveHolds(tx, eventId)).filter(
            (h) => h.customerSub === principal.sub,
          );
          await endHolds(tx, eventId, mine, 'LOGOUT');
          const leftovers = await closeEndedPassHolds(tx, eventId);
          const opened = await toChanges(
            tx,
            event.layoutId,
            fromHeld([...freed, ...mine, ...leftovers]),
            'open',
          );
          return { result: mine.length, changes: await sequence(tx, eventId, opened) };
        }, LOCKING_TX);
        released += result;
        this.seatEvents.publish(eventId, changes);
      } catch (err) {
        // Deleted meanwhile: its reservations went with it (research R11).
        if (!(err instanceof NotFoundException)) throw err;
      }
    }
    return { released };
  }
}

/**
 * Research R3: whether the event has ended, by the database's clock (spec 034 FR-001, FR-003;
 * its research R1: sales close at `endsAt`, half-open).
 */
export async function salesClosed(tx: Tx, eventId: string): Promise<boolean> {
  const [row] = await tx.$queryRaw<{ closed: boolean }[]>`
    SELECT now() >= "endsAt" AS "closed" FROM "Event" WHERE "id" = ${eventId}::uuid`;
  return row?.closed ?? false;
}

/** One reservation as the API returns it, or `null` once it has ended. */
async function loadReservation(db: Db, id: string): Promise<Reservation | null> {
  const [reservation] = await loadReservations(
    db,
    Prisma.sql`r."id" = ${id}::uuid AND r."endedAt" IS NULL`,
  );
  return reservation ?? null;
}

/**
 * Reservations as the API returns them (contracts/openapi.yaml `Reservation`), newest first, with
 * their live seats in layout order. `secondsLeft` is the database's (research R3), clamped to the
 * contract's 0â€“300 for a reservation made by a transaction that started after this one.
 */
async function loadReservations(db: Db, where: Prisma.Sql): Promise<Reservation[]> {
  const rows = await db.$queryRaw<
    {
      id: string;
      eventId: string;
      tierId: string | null;
      createdAt: Date;
      expiresAt: Date;
      secondsLeft: number;
    }[]
  >`
    SELECT r."id", r."eventId", r."tierId", r."createdAt", r."expiresAt",
           greatest(0, least(300, floor(extract(epoch FROM r."expiresAt" - now()))))::int
             AS "secondsLeft"
    FROM "SeatReservation" r
    WHERE ${where}
    ORDER BY r."createdAt" DESC, r."id" DESC`;
  if (rows.length === 0) return [];
  const ids = Prisma.join(rows.map((r) => Prisma.sql`${r.id}::uuid`));
  // Spec 038 (research R10): each seat by its own row, with its labels, its resolved level and
  // that level's price for the event now (a live hold always has its seat, seat_hold_live_has_seat).
  const seats = await db.$queryRaw<
    {
      reservationId: string;
      sectionId: string;
      section: string;
      row: number;
      seat: number;
      rowLabel: string;
      seatLabel: string;
      levelName: string;
      price: Prisma.Decimal | null;
    }[]
  >`
    SELECT h."reservationId", sec."id"::text AS "sectionId", sec."name" AS "section",
           r."number" AS "row", s."number" AS "seat", r."label" AS "rowLabel",
           s."label" AS "seatLabel", pl."name" AS "levelName", p."price"
    FROM "SeatHold" h
    JOIN "Seat" s ON s."id" = h."seatId"
    JOIN "SeatRow" r ON r."id" = s."rowId"
    JOIN "Section" sec ON sec."id" = s."sectionId"
    JOIN "PriceLevel" pl ON pl."id" = ${SEAT_LEVEL_SQL}
    LEFT JOIN "EventLevelPrice" p ON p."eventId" = h."eventId" AND p."levelId" = pl."id"
    WHERE h."reservationId" IN (${ids}) AND h."releasedAt" IS NULL
    ORDER BY sec."position", r."number", s."number"`;
  return rows
    .map((r) => ({
      eventId: r.eventId,
      tierId: r.tierId,
      seats: seats
        .filter((s) => s.reservationId === r.id)
        .map((s) => ({
          sectionId: s.sectionId,
          section: s.section,
          row: s.row,
          seat: s.seat,
          rowLabel: s.rowLabel,
          seatLabel: s.seatLabel,
          levelName: s.levelName,
          // Every level with seats on sale has a price (research R8); 0.00 only if one had none.
          price: (s.price ?? new Prisma.Decimal(0)).toFixed(2),
        })),
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
      secondsLeft: r.secondsLeft,
    }))
    .filter((r) => r.seats.length > 0);
}
