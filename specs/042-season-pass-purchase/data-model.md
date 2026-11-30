# Data Model: Season Pass Purchase (Customer Side)

**Feature**: `042-season-pass-purchase` | **Date**: 2026-11-30 | **Research**: R2–R4, R6, R7, R12

**No schema change and no migration.** 042 writes the tables 041 declared for it
(`specs/041-season-setup/data-model.md`, migration `20261127120000_seasons`): `SeasonPass`,
`SeasonPassHold`, `Order.seasonPassId`, `SeatReservation.passHoldId`. This file states how 042
writes and reads them, and the rules the Backend keeps under its locks (R2) that no constraint can
state.

## SeasonPassHold (one customer's hold of one seat for a Season)

| Field | 042 writes | Rule |
| --- | --- | --- |
| `seasonId`, `customerSub` | on hold | one live per customer per Season (`season_pass_hold_one_live`) |
| `seatId` | on hold | the chosen seat; one seat of the Season's layout |
| `createdAt`, `expiresAt` | on hold, `now()` and `now() + 5 minutes` | `season_pass_hold_five_minutes`; the reservations get the same two values (one transaction's `now()`) |
| `endedAt` | when it ends | run out: `expiresAt` (the sweep, or the caller's next hold of the Season if the sweep hasn't run); every other ending (bought, released, replaced, event cancelled, logout, Season edited or cancelled, found not live by the next hold): `greatest(now(), createdAt)`, since a pass hold made by a transaction that started later can have a `createdAt` after this one's `now()` (`season_pass_hold_ended_after_start`; `holds.ts` `endHolds` does the same) |

**Live** (R4): `endedAt IS NULL AND expiresAt > now()` and every reservation of it for an event not
cancelled has `endedAt IS NULL`. Every path that reads "the caller's pass hold" uses this rule.

**State transitions**: none → live (`holdSeasonSeat`) → ended (any reason above). An ended pass hold
is never revived; a new hold is a new row, inserted after every lock and check and before its
reservations (they reference it). Statements ending several pass hold rows lock them in id order
first (research R2).

## SeatReservation and SeatHold of a pass hold

- One `SeatReservation` per event of the Season not cancelled, with `passHoldId`, `customerSub`,
  `tierId` `NULL` (seated), `createdAt`/`expiresAt` as the pass hold; one `SeatHold` each for the
  seat, with its labels (as `reserveLocked` inserts them).
- `seat_reservation_one_per_pass_hold_event` and the per-kind `seat_reservation_one_active` (041)
  allow one single and one pass reservation per customer per event.
- **Leftovers** (R4): a live `SeatHold` whose reservation's pass hold has ended is ended `CLOSED`
  by `closeEndedPassHolds(tx, eventId)` under that event's lock (every locked path, and the sweep).

## SeasonPass (one purchase)

| Field | 042 writes |
| --- | --- |
| `customerSub`, `customerUsername` | from the token, as `Order` |
| `holderName` | `normalizeHolderName(dto.holderName)` after `holderNameProblem` (`017`) |
| `seatId`, `seatSection`, `seatRowLabel`, `seatLabel`, `levelId` | seated: the held seat, its labels and resolved level now |
| `tierName` | general admission: the Season price's name as stored (its case) |
| `totalPrice` | the Season's price for the level or name, read under the locks |
| `status` | `ACTIVE` |
| `requestId` | `dto.requestId ?? null`; unique per customer (`(customerSub, requestId)`) |

## Order and Ticket of a pass (one per event not cancelled)

| Field | Value |
| --- | --- |
| `Order.seasonPassId` | the pass (`order_one_per_event_per_pass`) |
| `Order.requestId` | `NULL`: the pass carries the request id; an order's `requestId` stays the single-order namespace |
| `Order.quantity` | 1 |
| `Order.tierId` | seated `NULL`; general admission: that event's ticket type of the chosen name |
| `Order.holderName` | the pass's |
| `Order.totalPrice`, `unitPrice`, `Ticket.price` | the event's share (R12) |
| `Ticket.seat*`, `levelName` | seated: the seat's `seatId`, `seatSection`, `seatRow`, `seatNumber`, `seatRowLabel`, `seatLabel`, `levelName`, as `038` copies them |
| `Ticket.code`, `entrySecret` | as any ticket (`ticketCode()`, `018`) |

## Rules kept under the locks (R2, R6)

- **All or nothing**: the seat is open at every event not cancelled (not sold, no live hold of
  anyone's after `closeRunOut` and `closeEndedPassHolds`, not off sale, not waiting for this
  customer) or nothing is written.
- **016**: per event, valid tickets of the customer `+ 1 <= maxTicketsPerCustomer`.
- **Passes per customer**: active passes of the customer for the Season `< maxPassesPerCustomer`.
- **General admission capacity**: per event, valid tickets `<` capacity and, for the ticket type,
  valid tickets of that type `<` its quantity.
- **Split** (R12): integer cents; orders by `startsAt`, then id; the first gets the remainder.

## Derived values (no columns)

- **Season seat state** (R8, contract 2.2.1): over the events not cancelled, `offSale` if off sale
  at any, else `sold` if sold at any, else `reserved` if held at any, else `open` (`seat-levels.ts`
  `SEAT_STATE_SQL`'s order for one event, so both maps read alike).
- **The caller's pass ticket label** in My tickets: `Order.seasonPass.seasonName` (041's field).
