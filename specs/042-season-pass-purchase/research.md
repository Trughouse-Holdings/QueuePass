# Research: Season Pass Purchase (Customer Side)

**Feature**: `042-season-pass-purchase` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)

Each decision below is cited by the plan, the contract notes, the parity rows and the tasks as
`R<n>`. Paths are relative to the repository root; line numbers are `main` at `a52dcb3`.

## What exists

- **041's shared model** (`backend/prisma/schema.prisma`, migration `20261127120000_seasons`;
  `specs/041-season-setup/data-model.md`): `Season`, `SeasonEvent`, `SeasonPrice`, `SeasonPass`
  (written by 042), `SeasonPassHold` (written by 042: one live per customer per Season,
  `season_pass_hold_one_live`; `expiresAt = createdAt + 5 minutes`; a live one keeps its seat,
  `season_pass_hold_live_has_seat`), `Order.seasonPassId` (one order per event per pass,
  `order_one_per_event_per_pass`), `SeatReservation.passHoldId`, and `seat_reservation_one_active`
  now per kind: one live single and one live pass reservation per customer per event.
- **041's code** (`backend/src/seasons/`): `seasons.controller.ts` (the seven 041 operations),
  `seasons.service.ts` (`cancel` ends live pass holds and their reservations, about line 265;
  `update` at about 150–200 does not touch pass holds), `season-lock.ts` (`lockSeasonWrite`: venue
  share, Season `FOR UPDATE`, events in id order), `season-view.ts` (`Season` responses;
  `salesOpen` by the database's clock). `Event.season` and `Event.singleSalesOpenAt` on every event
  read (`events.service.ts` about 73–170); `Order.seasonPass` (`orders.service.ts` 55–147).
- **Holds** (`backend/src/reservations/`): `holds.ts` (`closeRunOut`, `liveHolds`, `endHolds`,
  `closeHolds`, `seatsTaken`; every function takes a transaction already holding `lockEvent`),
  `reservations.service.ts` (`reserveLocked` steps 1–7, `assertNoWait` the 2-minute wait,
  `release`, `listMine`, `releaseAllMine` for logout, `salesClosed`), `hold-sweeper.ts` (every
  second, per event under its lock). None of them knows about pass holds yet: `findFirst({eventId,
  customerSub, endedAt: null})` at about lines 108 and 264 would find a pass reservation.
- **Orders** (`backend/src/orders/orders.service.ts`): `create` (name rule, retries on code,
  `requestId` and seat collisions), `createLocked` (`requestId` replay first, cancelled, sales
  closed, tiers, `seatsFor`, `016` limit via `customerHeld`, prices, `endHolds(... 'BOUGHT')`),
  `seatsFor` (about 430; `mine = held.filter(h => h.customerSub === buyer.sub)`, which would let a
  customer buy their own pass-held seat singly), `reservationRanOut`.
- **Events** (`backend/src/events/events.service.ts` `cancel`, about 640–700): `closeHolds(tx, id)`
  ends only that event's reservations; nothing outside `src/seasons` reads `passHoldId`.
- **Seat states** (`backend/src/seating/seat-levels.ts`): `SEAT_STATE_SQL` and `SEAT_STATE_JOINS`
  (off sale, then sold, then held, else open, for one event), `countSeatStates`,
  `sectionSeatStates`; `venue-map.service.ts` builds `VenueMap` and `VenueMapSection` from them.
- **Attempt limits** (`backend/src/attempt-limits/`): `@AttemptLimit('HOLD' | 'BUY')` on a handler;
  the guard counts one attempt per request; the route-coverage test matches decorators to the
  contract's `x-attempt-limit`.
- **Customer app** (`customer-app/src/`): `App.tsx` routes and nav; `pages/EventList.tsx`
  (filters in the address, `useLoad`), `pages/EventDetail.tsx` and `components/GetTickets.tsx`
  (the seated flow: `VenueMap` from `packages/shared/src/web/venue-map/`, `use-hold-queue.ts`,
  `use-seat-stream.ts` from `packages/shared/src/web/`; the Name on tickets field written inline in
  `GetTickets.tsx` and `Cart.tsx`; the Rust app has it as `components/holder_name_field.rs`),
  `components/HoldCountdown.tsx`
  (`clock`, `ONE_MINUTE_LEFT`), `use-buy.ts` (requestId, retries, the unknown outcome),
  `pages/Cart.tsx` (reads every second while visible, `READ_EVERY_MS`), `pages/MyTickets.tsx`
  (`OrderCard`), `release-on-logout.ts`.
- **Rust Customer app** (`customer-rust-app/`): `core` (pure logic and API ops; `cargo test`,
  80% floor) and `app` (Leptos 0.8 views; `app/src/routes.rs`, `shell.rs`, `pages/`,
  `components/get_tickets/`, `venue_map/`). Parity is item by item
  (`specs/040-rust-customer-app/contracts/parity-checklist.md`).
- **Browser tests**: `e2e/tests/040-same-layout.spec.ts` S11 (`const routes = [...]` at about line
  285, both apps at 1280 and 375 px; times masked on `/cart` and `/events/…` routes); `@customer`
  tests run in the `chromium` (React) and `customer-rust` projects; `e2e/fixtures/api.ts`
  `seasonOnSale` (seated, Basketball only); `017-check-in.spec.ts` for the Ticket Booth look-up.
- **Fixtures** (`backend/test/setup/season-fixtures.ts`): `seasonWithSoldPass(ctx, {kind, sold,
  passPrice, singleSalesOpenAt, status})`: one level "Lower", one 3 × 4 section, 3 events, no pass
  hold; `splitPassPrice` works in floats (`Math.round(Number(total) * 100)`).
- **#182 / PR #188** (open, not merged at `a52dcb3`): `NAME_NEEDED_TO_BUY` and `nameNeededToBuy`
  in `packages/shared/src/holder-name.ts`, ported to `customer-rust-app/core/src/holder_name.rs`;
  the line "Enter the name on tickets above to buy." beside Buy, linked by `aria-describedby`;
  `.btn:disabled` styling in `theme.css`.

## R1. One pass service in the Backend's `seasons` module, built on the hold functions

**Decision**: `backend/src/seasons/passes/` holds 042's Backend: `passes.controller.ts` (six of
the seven 042 operations; `@Controller('seasons/:id')` paths `venue-map`,
`venue-map/sections/:sectionId`, `pass-hold`, `pass-hold/release`, `passes`) and
`my-passes.controller.ts` (`me/passes`),
`pass-holds.service.ts`, `pass-purchase.service.ts`, `season-map.service.ts`, `pass-lock.ts`,
`pass-rules.ts` (pure: the split, the limit counts, the state combination) and DTOs. They call the
existing `holds.ts` functions and `seat-rules.ts` (`resolveSeats`, `soldSeats`) rather than copying
them. The single-ticket changes stay in their own files (`reservations/`, `orders/`, `events/`).

**Rationale**: 041 owns the module's Season CRUD; a subfolder keeps 042's files apart so the two
specs' later fixes don't collide, and one module keeps the Season row reads in one place.

**Alternatives**: a new `passes` module beside `seasons`: a second module importing the Season
reads; no gain.

## R2. Lock order and deadlock freedom

**Decision**: `lockPass(tx, seasonId)`: `SELECT … FROM "Season" WHERE id = $1 FOR SHARE`, then
`SELECT id FROM "Event" WHERE id IN (every SeasonEvent of the Season, cancelled included) ORDER BY
id FOR UPDATE`, returning the locked rows (as `lockEvent` returns one). Then, under those locks: `closeRunOut` and
`closeEndedPassHolds` (R4) for each event, the caller's run-out pass hold for the Season ended
(`endedAt = expiresAt`; R4), every check, and only then the writes: the new `SeasonPassHold` row
first (its reservations reference it; `SeatReservation_passHoldId_fkey` is not deferrable), then
one reservation and hold per event. After commit, publish each event's seat changes (`SeatEventsService`,
one `sequence` per event under its lock, as today).

Why no deadlock:

- **Event rows**: every path holding more than one event lock takes them in id order (pass paths,
  Season writes; logout and the sweep take one event per transaction); a Season row lock is only
  ever taken before event locks (Season writes `FOR UPDATE`, pass paths `FOR SHARE`), and event
  writes never lock a Season (041 R2).
- **`SeasonPassHold` rows after event rows**: a pass path writes a pass hold row only once it holds
  every event lock of its Season; `cancelEvent` writes pass hold rows while holding its one event
  lock, and any pass path that could hold those rows would need that same event lock first, so it
  is not holding them; Season writes hold every event lock of the Season too. Nothing takes an
  event lock while holding a pass hold row.
- **`SeasonPassHold` rows among themselves**: every statement that ends several pass hold rows
  (the sweep, `cancelEvent`, logout, `cancelSeason`, `updateSeason`) first locks them `SELECT id
  … ORDER BY id FOR UPDATE` and then updates them, so two of them meet in the same order; the
  sweep adds `SKIP LOCKED` and leaves a row another statement is ending to that statement (review
  of this spec, finding 5). 041's `cancelSeason` (`seasons.service.ts` about 271–273) gets the
  same ordered lock in T025.

So no cycle can form.

Locking cancelled events too keeps the lock set fixed for a Season: two pass requests on one
Season always meet on the same first event, so the `maxPassesPerCustomer` count (R6) is serialised
even though the Season row is only shared.

**Rationale**: the issue's "one fixed order (by event id)"; 041 R2's rule; `FOR SHARE` on the
Season lets pass buyers of one Season run side by side except where they meet on event rows.

**Test**: two customers, one seat, a 16-event Season, 20 runs: one `201`, one `409 SEAT_TAKEN`;
and a pass hold racing a single `reserveSeats` for the same seat at one event, and racing
`updateSeason` and `cancelSeason`: no `40P01` (deadlock) and no lock timeout (SC-003).

## R3. A customer with single seats for one of the Season's events

**Decision**: both may exist (041's per-kind index). The pass hold checks each event's live holds
(after closing ended ones) and treats any live hold on the seat, the caller's own single one
included, as taken (`409 SEAT_TAKEN`, `details.eventId`; when it is the caller's own the message
says "{seat} is in your cart for {event}: release it from your cart; you can hold it for a pass 2
minutes later."). The single reservation is untouched and stays in the cart. Single-ticket paths
change as 041 R7 lists, plus one case 041 missed: `reserveLocked` treats a seat in any pass hold,
the caller's own included, as taken (`409 SEAT_TAKEN`, "… is in your season pass hold" when it is
the caller's; today `others` skips the caller's holds, so the insert would hit
`seat_hold_one_live_per_seat` and end in a 500 after the retry); `reserveLocked`'s and `release`'s
`findFirst` add `passHoldId: null`;
`listMine` filters `passHoldId IS NULL`; `assertNoWait` joins only reservations with `passHoldId IS
NULL`; `OrdersService.seatsFor` treats holds whose reservation has a `passHoldId` as taken even for
the buyer (`liveHolds` gains the reservation's `passHoldId`); `reservationRanOut` looks at single
reservations only.

The pass hold's own wait check (`SEAT_COOLDOWN`) looks at **both** kinds: a seat the customer just
released from the cart, or from a replaced pass hold, waits 2 minutes for them, as `033` intends
(the wait stops a customer from cycling one seat: without it a customer could keep a seat
indefinitely by switching between a single hold and a pass hold; a default open to Mahdi's review),
and the reverse is not needed (single paths
ignore pass reservations, so a seat released from a pass hold doesn't wait for a single hold; the
pass seat was open to all customers anyway).

**Rationale**: the least surprising rule: nothing the customer already holds disappears, and a seat
is never in two of their reservations for one event (the per-seat unique index would refuse it
anyway).

**Alternatives**: move the single seat into the pass hold: needs a seat in two reservations or a
transfer, and changes the cart behind the customer's back. Refuse the pass hold while any single
reservation exists for the Season's events: blocks the common case for no reason.

## R4. The pass hold's lifecycle: ending it whole

**Decision**: a pass hold is **live** while `SeasonPassHold.endedAt IS NULL`, `expiresAt > now()`,
and each of its reservations for an event not cancelled is live. Ending one:

- **Bought, released, replaced** (pass paths, holding every event lock): `endHolds` per event with
  `BOUGHT` or `RELEASED`, then `endedAt = greatest(now(), "createdAt")` on the pass hold. Every
  ending except a run-out uses `greatest(now(), "createdAt")`: a pass hold made by a transaction
  that started after this one has a later `createdAt` than this one's `now()`, and `endedAt` before
  `createdAt` fails `season_pass_hold_ended_after_start` (a 500); `holds.ts` `endHolds` guards the
  same way. A run-out ends at `expiresAt`.
- **Not live but not marked ended**: `season_pass_hold_one_live` is unique on `(customerSub,
  seasonId) WHERE endedAt IS NULL`, with no expiry condition, so a stale row would block the next
  hold: one that ran out before the sweep, or one whose reservation ended another way (logout in
  another tab racing this hold, an event cancel). The hold path, under its locks and before
  inserting, ends the caller's pass hold for the Season whenever the live rule above says it isn't
  live: `endedAt = expiresAt` if it ran out, else `greatest(now(), "createdAt")`; its reservations
  are ended by `closeRunOut` and `closeEndedPassHolds`. The tests run with the sweep off, so they
  cover this path.
- **Run out** (`hold-sweeper.ts`): each event's sweep already ends run-out reservations (all N of a
  pass hold share one `expiresAt`, set by one transaction's `now()`). After the per-event loop,
  `sweepOnce` ends run-out pass holds in one statement: `UPDATE "SeasonPassHold" SET "endedAt" =
  "expiresAt" WHERE "endedAt" IS NULL AND "expiresAt" <= now()`. The 2-minute wait runs from the
  reservations' end, unchanged.
- **One event cancelled** (`EventsService.cancel`, which holds only that event's lock): after
  `closeHolds(tx, id)`, set `endedAt = greatest(now(), "createdAt")` on every live pass hold that had
  a reservation for the event (one statement, no further event lock, so R2's order holds). The other
  events' reservations of those pass holds are left for **`closeEndedPassHolds(tx, eventId)`**, a new
  `holds.ts` function that every locked path on an event calls right after `closeRunOut`
  (`reserveLocked`, `release`, `createLocked`, the sweep, the pass paths, event cancel; logout calls
  it last, below): it ends, with `CLOSED` (no 2-minute wait),
  the live holds of reservations whose pass hold has ended, and returns their seats to publish as
  open. The sweep's `due` query also selects events with such reservations, so they end within a
  second even if nobody acts on the event (SC-005).
- **Logout** (`releaseAllMine`): first, in a transaction of its own that takes no event lock and
  commits before the loop starts, lock the caller's live pass hold rows in id order and end them
  (`endedAt = greatest(now(), "createdAt")`); R2's proof needs that nothing takes an event lock
  while holding a pass hold row. Then the existing per-event loop ends every live hold of the caller,
  single and pass, with `LOGOUT` (so the 2-minute wait applies, as `033` says for logout), and only
  then calls `closeEndedPassHolds` for other customers' leftovers; called before, it would end the
  caller's pass seats `CLOSED` and skip the wait.
- **Season cancelled**: 041's `cancel` already ends them (no change).
- **Season edited** (R7): ends them under the edit's own locks, as `cancel` does.

A `holdSeasonSeat` naming the seat already in the caller's live pass hold (a retry after a lost
answer) returns that pass hold unchanged, `200`, with the same `expiresAt`: no replace, so no
release, no 2-minute wait and no new timer.

Every reader of "my live pass hold" (`getMyPassHold`, the buy, the replacement) uses the live rule
above, so a pass hold whose event was cancelled counts as ended at once, before its leftovers are
cleaned up. Under the event lock, `closeEndedPassHolds` runs before any check, so leftovers never
refuse another customer's hold or order; the unlocked map reads may show them held for up to a
second. Admin paths that refuse a held seat (taking a seat off sale, `event-seating.ts` about
270–288) don't call it, so a leftover can refuse an admin's off-sale change for up to a second;
accepted, the admin retries.

**Rationale**: the 041 review's point 2: the contract promises the pass hold ends whole, but a
cancel holds one event lock and can't take the others without breaking R2's order. Marking the
group ended and letting each event's next locked path (or the sweep) end its part keeps the order
and needs no second lock.

**Alternatives**: event cancel takes the other events' locks: lock order violation (it holds a
higher or lower id already). A database trigger ending sibling reservations: writes to other
events' rows without their locks, racing their locked paths.

## R5. Attempt limits: one per request

**Decision**: `holdSeasonSeat` has `@AttemptLimit('HOLD')` and `buySeasonPass` `@AttemptLimit('BUY')`;
the guard counts each request once, however many events it touches. Release, `getMyPassHold`, the
Season maps and `listMyPasses` have no decorator. The services never call the attempt-limit
service themselves.

**Rationale**: the issue: a 16-game pass would otherwise trip `HOLD: { perFiveSeconds: 10 }` on its
own. The limits protect the Backend from request floods; one pass request is one request.

**Test**: `rate-limits.pass.e2e-spec.ts`: with the fake attempt clock, 10 pass holds of a 16-event
Season in 5 seconds pass and the 11th is `429` (`details.action: HOLD`); 3 buys in 5 seconds pass
and the 4th is `429 BUY`; a single `reserveSeats` after 10 pass holds in the same 5 seconds is `429`
(one shared allowance).

## R6. Per-customer limits

**Decision**:

- **`016` per event**: at hold and at buy, for each event not cancelled with a
  `maxTicketsPerCustomer`: `customerHeld(tx, eventId, sub) + 1 <= limit`, valid tickets only (as
  `createLocked` counts; reservations never count toward the limit, single or pass). Refusal `409
  TICKET_LIMIT_REACHED` with `limitMessage(event.name, limit, held, 1)` and `details.eventId`,
  `limit`, `held`, `remaining`, `requested: 1`.
- **`maxPassesPerCustomer`**: at hold and at buy, the caller's `ACTIVE` passes of the Season
  (`SeasonPass` rows); refused `409 PASS_LIMIT_REACHED` when `active >= limit`, `details.limit`,
  `details.held` (= active). A live pass hold is not counted: there is at most one per customer per
  Season (`season_pass_hold_one_live`), and it is the purchase being made. A refunded pass doesn't
  count; a pass with one event's order refunded (that event cancelled) is still active and counts.
- **General admission** has no hold (`season_pass_hold_live_has_seat` needs a seat; 041 R7), so
  both limits and each event's capacity for the ticket type (`SOLD_OUT`, `details.eventId`,
  `available`, `requested: 1`; the type's own quantity and the event's capacity, as `createLocked`)
  are checked at buy only, under R2's locks.

**Replay first** (S5 of this spec's second review): `buySeasonPass` takes `lockPass`, then looks up
`(customerSub, requestId)` before any other rule, as `createLocked` does (`006` FR-005): a repeat
after the sales end, after an event's cancellation or after the hold ended still returns the same
pass (`200`); a different Season, ticket type or `holderName` with that id is `409
REQUEST_ID_REUSED`. The seat is not compared: a seated buy names no seat, and after a buy there is no
hold to compare with.

Both counts run under the first event's lock (R2), so two concurrent buys by one customer can't
both pass.

## R7. A Season edit ends its live pass holds (041's file; Nate reviews)

**Decision**: in `SeasonsService.update` (`backend/src/seasons/seasons.service.ts`, after `plan`,
about line 192), when the saved event ids, layout or any price differ from the stored ones, end
every live `SeasonPassHold` of the Season and its reservations exactly as `cancel` does (`CLOSED`,
no wait; freed seats published per event after commit). `update` already holds the Season `FOR
UPDATE` and every stored and new event lock in id order, so nothing new is locked. The contract's
`updateSeason` description says so (2.2.1).

**Rationale**: the 041 review's point 3: `PassHold.price` shows the price at hold time and
`buySeasonPass` charges the current one; and before the first sale an admin may change the event
list under a live hold, so the hold would no longer cover the Season's events. Ending the hold
makes the customer pick again on the new terms, which they see on the refreshed page; it reuses
`cancel`'s code and adds no client rule.

**Alternatives**: the buy refuses when the price changed (a new `PASS_PRICE_CHANGED` code): the
customer must release and pick again anyway, and the event-list case needs its own check; more
contract for the same outcome. Keep the hold-time price: the customer would pay a price the admin
withdrew.

General admission has no hold: a price change between loading the page and Buy charges the new
price. **Default, open to Mahdi's review: accepted for v1**, since payment is simulated, with two
client measures: the general-admission Season page re-reads `getSeason` every 5 seconds, so the
price shown stays current; and Pass bought says "The price changed to {price} before your purchase."
when the pass's `totalPrice` differs from the price shown at Buy (parity SP13). Follow-up, not in
042: an optional `expectedPrice` on `SeasonPassInput` (a MINOR contract change) refusing a mismatch,
before payments are real. No new error code now.

## R8. Keeping the Season's map current: polling

**Decision**: no stream. The Season page reads `getSeasonVenueMapSection` for the open section
every second and `getSeasonVenueMap` with `getMyPassHold` every 5 seconds while the document is
visible (so a hold ended by an admin shows within 5 seconds, parity SP10; paused on
`visibilitychange`, as the cart), with the cart's back-off after a failed read (1 s doubling to
10 s), and at once after every hold, release, refusal and run-out. The map response's `seq` is `0`
and ignored; each read replaces the last.

**Rationale**: it works the same way in both Customer apps with code they already have (the cart's
timer; `useLoad`/`load.rs`), adds no contract operation, and is current to a second where it
matters (the section with the seats the customer is choosing). The state of each seat is decided
again under the locks at hold time anyway, so a stale map can only cause a refusal with a reason,
never a wrong sale.

**Alternatives**:

- **Subscribe to every event's `streamSeatMap`**: up to 50 Server-Sent-Event connections per page;
  browsers allow 6 HTTP/1.1 connections per host, so the page's own requests would starve; each
  client would also have to merge N sequences.
- **A new `streamSeasonSeatMap` operation**: a contract change and a Backend fan-in of N event
  streams with its own sequence; worth it only if polling proves too slow or costly.
- **Read once, refresh only on refusal**: customers would see seats as open long after they were
  taken in a busy on-sale.

**Cost**: one section read is one statement over the section's seats × the Season's events
(`SEAT_STATE_JOINS` for each event, combined), indexed by `(eventId, seatId)` on tickets, holds and
off-sale seats; for a 300-seat section and 16 events, about 5,000 index probes, well under 50 ms.
The overview every 5 seconds counts the whole layout × events (a 20,000-seat arena × 16 events is
heavier, about 320,000 probes), hence the slower rate. The plan's performance goal states the
budget; the implementer measures it on the demo Season.

## R9. The Season page's states

| State | How it is known | The page shows |
| --- | --- | --- |
| On sale, sales open | `getSeason`: `salesOpen` | details, events, the map (seated) or Ticket type (GA), the purchase box |
| Sales ended | `salesOpen` false | details, events, "Pass sales ended {salesEndAt}." in a note; no map, no purchase box |
| Every event cancelled | all `events[].status` `CANCELLED` | details, events marked, "Every event of this Season has been cancelled."; no map or purchase box |
| Cancelled, draft, missing | `getSeason` `404` (customers see only `ON_SALE`) | "This Season is no longer on sale." and a link "All season tickets" |
| Hold or buy refused because the Season went off sale | `409 SEASON_NOT_ON_SALE` | the refusal's message, then the page reloads the Season and shows the row above |
| Hold or buy at or after sales end | `409 SEASON_SALES_CLOSED` | "Pass sales for this Season have ended." then the sales-ended state |

The Season tickets sub-tab lists only `salesOpen` Seasons (FR-002): a Season whose sales ended is
reachable only by a kept link.

The two answers for a cancelled Season differ on purpose: `getSeason` is `404` for customers (041:
they see only Seasons on sale), while a hold or buy of a cancelled Season is `409
SEASON_NOT_ON_SALE`, which tells a customer mid-purchase why it failed; the page then reads the
Season, gets the `404`, and shows "This Season is no longer on sale." A draft is `404` for both, as
customers never saw it.

## R10. General-admission Seasons

**Decision**: the page shows a fieldset "Ticket type" with one radio per `Season.prices` entry
(`tierName`, "{name}, ${price}"), the first chosen by default when there is only one; Name on
tickets; the Total ("${price} for {n} events"); Buy pass. `buySeasonPass` gets `{holderName,
tierName, requestId}`. `SeasonPassInput.holderName` has `OrderInput.holderName`'s bounds
(`maxLength: 400`, no `minLength`), so an empty or long name is `400 HOLDER_NAME_INVALID` (`MISSING`,
`TOO_LONG`) for both, never `VALIDATION_FAILED` (contract 2.2.1). Each event's ticket type of that name (case-insensitive, as 041 matches
names) supplies the order's `tierId`; capacity per R6. No map, no countdown, no hold.

## R11. The contract: 041's operations, descriptions made exact (2.2.0 → 2.2.1)

**Decision**: no operation, schema, field or error code is added, removed or renamed. Three
details of the planned operations change: `buySeasonPass`'s `400` becomes `OrderRejected` (which
declares `HOLDER_NAME_INVALID`, as `createOrder`'s does) instead of `ValidationFailed`;
`holdSeasonSeat` gains a `200` (a retry of the same seat); `SeasonPassInput.holderName` takes
`OrderInput.holderName`'s bounds. The operations are still `x-planned`, so nothing served changes. The 042 operations' descriptions
(and `updateSeason`'s, `createOrder`'s, `reserveSeats`'s, and the Seasons paragraph) state what was
ambiguous: the Season map's seat-state combination, `eventId` (the earliest event not cancelled)
and `seq` (`0`); polling; replacing a pass hold; the lock covering every event; the limit counts;
`TICKET_LIMIT_REACHED` on hold; `RESERVATION_REQUIRED`'s `expired` (and no `details.seats`); `HOLDER_NAME_INVALID` and
`REQUEST_ID_REUSED` on the buy; `TICKET_LIMIT_REACHED`'s full details on the hold; a draft is `404`
for hold and buy, as `getSeason`; the caller's run-out pass hold never blocks a new one;
`reserveSeats` treats a seat in any pass hold as taken; a retried hold of the same seat returns it
unchanged (`200`); the hold's 2-minute wait counts both kinds of reservation; the buy's replay comes
first; `SeasonPassInput.holderName` bounded as `OrderInput`'s; the map's state order as `038`'s;
the split in exact decimals;
the whole pass hold ending on an event cancel; `updateSeason` ending pass holds; `SEASON_PRESALE`
named on `createOrder` and `reserveSeats`. The exact patch is in
[contracts/openapi-2.2.1.diff](./contracts/openapi-2.2.1.diff) and applied in this spec PR, with
`api-schema.ts` regenerated, so the implementer builds against it. **Nate reviews it** (spec
Assumptions of 041: 042 may change the customer side in a small contract change 041's author
reviews; `updateSeason` is 041's operation).

`PassHold.seat` is a `SeatLabel` (section name, row and seat numbers); the page finds the section's
id by name in the map (section names are unique per layout, `038`). No `sectionId` is added.

**Alternatives**: a `SeasonVenueMap` schema without `eventId`/`seq`: a shape change for two fields
the shared map component reads but does not need here.

## R12. The price split in exact cents

**Decision**: `pass-rules.ts` `splitPassPrice(total: Prisma.Decimal, n: number): Prisma.Decimal[]`:
`cents = total.mul(100)` (an integer by the column's scale), `each = cents.divToInt(n)`, the first
gets `cents - each × (n - 1)`; each `/ 100`. Order by `startsAt`, then id. Unit test with
`100.00/3` (33.34, 33.33, 33.33), `0.00/3`, `0.01/3` (0.01, 0.00, 0.00), `99999999.99/16`, and
`n = 1`. The fixture's float `splitPassPrice` (`season-fixtures.ts`) is rewritten to call the
production function and keeps its `string[]` result (`.toFixed(2)`), which 041's tests use, so
tests and code can't drift (041 review point 6).

## R13. Test fixtures

**Decision**: `backend/test/setup/season-fixtures.ts` gains (041 review point 6):

- `levels` option on `seasonWithSoldPass`: a layout with two levels ("Lower", "Upper") and two
  sections (3 × 4 each), each priced; default unchanged (one level).
- `events` option: the number of events (default 3; up to 16 for the race and rate-limit tests).
- `passHoldFor(ctx, fixture, customer, seat)`: writes a live `SeasonPassHold` with one reservation
  and hold per event straight to the database (as `seasonWithSoldPass` writes its pass), for tests
  of the sweep, logout, event cancel and Season edit without going through `holdSeasonSeat`.

The e2e helper `seasonOnSale` (`e2e/fixtures/api.ts`) gains optional `sport`, `team` (null for
Other), `kind: 'ga'` with `tierPrices`, and `singleSalesOpenAt`; plus `holdPassSeat` and `buyPass`
helpers through the API.

## R14. The Customer apps: routes and pages

**Decision** (both apps, same structure, class names and accessible names; exact texts in
[contracts/parity-rows.md](./contracts/parity-rows.md)):

- Routes `/events/seasons` (the Season tickets sub-tab) and `/events/seasons/:id` (the Season page).
  Under `/events/`, so the top nav's Events stays current by its prefix rule and S11's time masking
  for `/events/…` covers the countdown. React Router ranks the static `seasons` segment above
  `:id`; in the Rust app (`leptos_router` 0.8) the two Season routes are declared before
  `events/:id`, and a core routing test or S11 proves `/events/seasons` doesn't open the event page.
- A sub-tab nav `<nav aria-label="Events view" class="subtabs">` under the Events heading on `/`,
  `/events` and `/events/seasons`, two links with `aria-current="page"` on the current one.
- React: `pages/SeasonTickets.tsx`, `pages/SeasonPage.tsx`, `components/SeasonPassBox.tsx`,
  `components/EventsTabs.tsx`, `components/HolderNameField.tsx` (new, used by `SeasonPassBox`
  only; the inline fields of `GetTickets.tsx` and `Cart.tsx` are left alone, as #188 also edits
  them), `season-groups.ts` (pure grouping), `use-pass-hold.ts`,
  `use-season-map.ts` (polling); `GetTickets.tsx` presale notice; `MyTickets.tsx` Season pass entry.
- Rust: `core/src/seasons.rs` (grouping, page state, texts), `core/src/pass_hold.rs`
  (countdown, refusal texts, buy rules), API ops in `core/src/api/`; `app/src/pages/season_tickets.rs`,
  `season_page.rs`, `app/src/components/season_pass_box.rs`, `events_tabs.rs`; the presale notice
  in `components/get_tickets/`; the My tickets entry in `pages/my_tickets.rs`.
- New styles, if any (`.subtabs`), go in `customer-app/src/styles.css`, which the Rust app loads.

## R15. #188 and merge conflicts

**Decision**: plan for PR #188 staying unmerged (its test job fails and its work stopped). A
**Phase 0** commit on `042-season-pass-purchase-impl`, made before sessions A, B and C branch, adds
what 042 needs from it, in #188's files and words: `NAME_NEEDED_TO_BUY` and `nameNeededToBuy` in
`packages/shared/src/holder-name.ts` with its test; `NAME_NEEDED_TO_BUY`, `name_needed_to_buy` and
`HolderNameField::needed_to_buy` in `customer-rust-app/core/src/holder_name.rs` with the test that
reads the TS text; and the `.btn:disabled` rule (and `:hover`/`:active` skipping `:disabled`) in
`packages/shared/src/web/theme.css`, which no session owns. B and C then don't depend on each other.
If #188 merges first, Phase 0 shrinks to nothing. Either way the implementation PR notes that #188
will conflict trivially (identical lines).

041's implementation edited `customer-rust-app/core/tests/*` (test data for `Event.season`,
`singleSalesOpenAt`, `Order.seasonPass`) and `buy.rs`; 042's Rust session builds on `main` after
041, so its own branch starts with those edits. Conflicts are expected only with branches cut
before 041 merged (#188's `core/tests/holder_name.rs`): rebase onto `main`, keep both sides' JSON
fields.

## R16. Browser tests and S11

**Decision**: `e2e/tests/042-season-pass-purchase.spec.ts`, every test `{ tag: '@customer' }`:

- `042 S3: a customer buys a seated pass, and one of its tickets is admitted at the Ticket Booth`:
  a Season of 2 events made through the API (`seasonOnSale`, first event starting in 1 hour so its
  entry window is open, `025`; sales end at its start), the customer picks a seat on the Season
  page, sees Buy disabled with the line, types a name, buys, finds the first event's card labelled
  Season pass in My tickets, reads its code; a gate agent looks it up at the first event: admitted;
  again: already used.
- `042 S1: Season tickets groups Seasons by sport and team, with Other last`.
- `042 S6: during a presale the event page offers no single tickets and links to the pass`.

`040-same-layout.spec.ts` S11 gains routes `/events/seasons`, `/events/seasons/{seated}`,
`/events/seasons/{general admission}`, `/events/seasons/{sales ended}` and
`/events/seasons/{no-such-id}`, and a step per width with a held seat on the seated Season's page.
The sales-ended Season is put on sale with its sales ending a few seconds later, and the set-up
waits for that before the route loop, so it never changes during a comparison. The held-seat step
holds a different seat at each width and releases it at the end of the step, so no hold runs out
or waits between the two apps' reads (as the existing seated step uses seats 9 and 10). The
sub-tab lists every Season on sale, as `/venues` lists every venue, and other tests' Seasons come
and go on the shared stack, so S11's reload-until-same rule for `/venues` (`040-same-layout.spec.ts`
about line 131, `path === '/venues'`) is extended to `/events/seasons`.

## R17. Versions

**Decision**: contract 2.2.0 → **2.2.1** (descriptions and three details of planned operations, R11). Constitution 3.12.1 → **3.12.2**
(PATCH): row `042` restates its scope with Mahdi's decisions (no cart, "Season pass" in My tickets,
the Other group, general admission, the pass hold's lifecycle); the next free number stays `043`.
