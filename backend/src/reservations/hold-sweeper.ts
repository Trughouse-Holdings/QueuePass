import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LOCKING_TX, lockEvent } from '../common/event-lock';
import { PrismaService } from '../prisma/prisma.service';
import { SeatEventsService } from '../seating/seat-events.service';
import { sequence, toChanges } from '../seating/seat-changes';
import {
  PASS_HOLD_ENDED_SQL,
  closeEndedPassHolds,
  closeHolds,
  closeRunOut,
  endPassHolds,
  fromHeld,
} from './holds';
import { salesClosed } from './reservations.service';

/**
 * Spec 015 research R4: how often the sweep runs, in milliseconds. A provider rather than an
 * environment variable (Constitution II); `createTestApp` sets it to 0, which starts no timer, and
 * tests call `sweepOnce()` themselves.
 */
export const HOLD_SWEEP_INTERVAL_MS = Symbol('HOLD_SWEEP_INTERVAL_MS');

/**
 * Spec 015 research R4 (SC-003): ends run-out reservations on events where nobody else acts, and
 * tells viewers. Rules never depend on it: every locked path closes run-out reservations first
 * (research R3). One indexed query a second when nothing has run out.
 */
@Injectable()
export class HoldSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HoldSweeper.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly seatEvents: SeatEventsService,
    @Inject(HOLD_SWEEP_INTERVAL_MS) private readonly intervalMs: number,
  ) {}

  onModuleInit(): void {
    if (this.intervalMs <= 0) return;
    this.timer = setInterval(() => {
      // A failing sweep is logged and tried again next time; it never crashes the Backend.
      this.sweepOnce().catch((err: unknown) =>
        this.logger.error('Seat hold sweep failed', err instanceof Error ? err.stack : err),
      );
    }, this.intervalMs);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /**
   * One pass: each event with a run-out reservation, or a leftover of an ended pass hold (spec 042
   * research R4), in its own transaction under its lock; then the run-out pass holds, as a whole.
   */
  async sweepOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // seat_reservation_open_by_expiry serves both: run out, or their event has ended
      // (FR-016, research R11; spec 034 FR-004, its research R3). Spec 042 (research R4, SC-005):
      // and a reservation of a pass hold that has ended under another event's lock, so it ends
      // within a second even if nobody acts on its event.
      const due = await this.prisma.$queryRaw<{ eventId: string }[]>`
        SELECT DISTINCT r."eventId" FROM "SeatReservation" r JOIN "Event" e ON e."id" = r."eventId"
        WHERE r."endedAt" IS NULL
          AND (r."expiresAt" <= now() OR e."endsAt" <= now()
               OR (r."passHoldId" IS NOT NULL AND ${PASS_HOLD_ENDED_SQL}))
        ORDER BY r."eventId"`;
      for (const { eventId } of due) {
        // One event failing (a lock timeout, say) never holds up the others (review T047).
        await this.sweepEvent(eventId).catch((err: unknown) =>
          this.logger.error(
            `Seat hold sweep failed for event ${eventId}`,
            err instanceof Error ? err.stack : err,
          ),
        );
      }
      // Spec 042 research R4: then every run-out pass hold ends whole, at its expiresAt (its
      // reservations ended above, each under its event's lock). Locked in id order, skipping a
      // row another statement is ending (R2), in a transaction that takes no event lock.
      await this.prisma.$transaction((tx) =>
        endPassHolds(tx, Prisma.sql`p."expiresAt" <= now()`, { skipLocked: true }),
      );
    } finally {
      this.running = false;
    }
  }

  private async sweepEvent(eventId: string): Promise<void> {
    try {
      const changes = await this.prisma.$transaction(async (tx) => {
        const event = await lockEvent(tx, eventId);
        const freed: { seatId: string | null }[] = await closeRunOut(tx, eventId);
        // Spec 042 research R4: the leftovers of pass holds that have ended, CLOSED.
        freed.push(...(await closeEndedPassHolds(tx, eventId)));
        // Sales close when the event ends (spec 034): what is still reserved ends CLOSED.
        if (await salesClosed(tx, eventId)) freed.push(...(await closeHolds(tx, eventId)));
        // Spec 038 research R12: one seq for the sweep of this event, under its lock.
        const opened = await toChanges(tx, event.layoutId, fromHeld(freed), 'open');
        return sequence(tx, eventId, opened);
      }, LOCKING_TX);
      this.seatEvents.publish(eventId, changes);
    } catch (err) {
      // Deleted meanwhile: its reservations went with it.
      if (!(err instanceof NotFoundException)) throw err;
    }
  }
}
