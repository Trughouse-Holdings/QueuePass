import { Prisma } from '@prisma/client';

/**
 * Spec 042 (research R6, R8, R12): the pure rules of a Season pass. No database, no floating
 * point: prices are `Prisma.Decimal` throughout.
 */

/** A seat's state at one event, as `038` names them. */
export type SeatState = 'open' | 'reserved' | 'sold' | 'offSale';

/**
 * R12 (FR-012): the pass price split evenly over `n` events in whole cents, rounded down, with the
 * cents left over on the first (the earliest event, `byPassEventOrder`). `total` has the column's
 * two decimals, so `total × 100` is a whole number of cents. The parts always sum to `total`.
 */
export function splitPassPrice(total: Prisma.Decimal, n: number): Prisma.Decimal[] {
  if (!Number.isInteger(n) || n < 1) throw new Error(`splitPassPrice: ${n} events`);
  const cents = total.mul(100);
  const each = cents.divToInt(n);
  const first = cents.sub(each.mul(n - 1));
  return Array.from({ length: n }, (_, i) => (i === 0 ? first : each).div(100));
}

/** R12: the order the split and the pass's orders follow: `startsAt`, then id. */
export function byPassEventOrder(
  a: { id: string; startsAt: Date },
  b: { id: string; startsAt: Date },
): number {
  return a.startsAt.getTime() - b.startsAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

const STATE_ORDER: readonly SeatState[] = ['offSale', 'sold', 'reserved', 'open'];

/**
 * R8 (contract 2.2.1): a seat's state across a Season's events not cancelled: `offSale` if off
 * sale at any, else `sold` if sold at any, else `reserved` if held at any, else `open`, the order
 * `038` uses for one event.
 */
export function combineSeatState(states: readonly SeatState[]): SeatState {
  return STATE_ORDER.find((s) => states.includes(s)) ?? 'open';
}

/**
 * R6 (FR-014): `maxPassesPerCustomer` caps the caller's active passes of the Season; the
 * refusal's `details` (`409 PASS_LIMIT_REACHED`), or `null` when one more pass is allowed.
 */
export function passLimitProblem(
  active: number,
  max: number | null,
): { limit: number; held: number } | null {
  if (max === null || active < max) return null;
  return { limit: max, held: active };
}

/**
 * R6 (FR-014): an event's `016` limit counts the pass as one ticket, valid tickets only; the
 * refusal's `details` (`409 TICKET_LIMIT_REACHED`, the caller adds `eventId`), or `null`.
 */
export function ticketLimitProblem(
  held: number,
  limit: number | null,
): { limit: number; held: number; remaining: number; requested: 1 } | null {
  if (limit === null || held + 1 <= limit) return null;
  return { limit, held, remaining: Math.max(0, limit - held), requested: 1 };
}
