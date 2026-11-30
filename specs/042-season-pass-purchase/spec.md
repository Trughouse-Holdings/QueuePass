# Feature Specification: Season Pass Purchase (Customer Side)

**Feature Branch**: `042-season-pass-purchase-spec`

**Created**: 2026-11-30

**Status**: Draft

**Issue**: [#193](https://github.com/Trughouse-Holdings/QueuePass/issues/193)

**Input**: The "Season Pass — Feature Proposal" doc (Nate and Mahdi, 2026-11-24), its section
"Spec 042: Season pass purchase (customer side)", summarised in issue #193, which is the scope;
Mahdi's decisions of 2026-11-30 in [the issue's comment](https://github.com/Trughouse-Holdings/QueuePass/issues/193#issuecomment-7292973405);
spec `041-season-setup` (merged), whose shared contract this spec builds on; and the independent
review of 041 (2026-11-30), whose points for 042 are folded in below. A season pass lets a
customer buy one seat (or one general-admission place) for every event of a **Season** in one
purchase. 041 gave admins Seasons; this spec lets customers find them and buy passes.

## Context

Builds on `006` (orders, idempotent confirmations), `015` (seat holds of 5 minutes, the 2-minute
wait), `016` (tickets per customer), `017` (the name on tickets, checked at the gate), `018`
(rotating entry codes), `020` (venue time zones), `026` (attempt limits), `033` (holding each seat
as it is clicked, the countdown, the cart), `038` (seat maps, price levels, seats off sale), `040`
(the Rust Customer app, which must match the Customer app page for page) and `041` (Seasons, their
events and prices, the presale window, the even price split, and the shared data model and API,
whose customer operations are declared `x-planned: '042'`).

A pass is a wrapper: buying one writes one ordinary order with one ticket per event, so My
tickets, entry codes, the gate, refunds and reports keep working unchanged. Nothing changes in the
Ticket Booth app.

## Clarifications

### Session 2026-11-30 (Mahdi's decisions)

Mahdi answered the proposal's open questions that land in 042 in a comment on #193
([link](https://github.com/Trughouse-Holdings/QueuePass/issues/193#issuecomment-7292973405)). They
are still to be ticked in the proposal doc; the comment is the record.

- Q: (Proposal question "Pass in the cart") Is a pass one cart line, or bought from the Season
  page? → A: **No cart for passes** (Mahdi). The pass is bought straight from the Season page: pick
  one seat, the 5-minute countdown (`033`) starts, enter the name on tickets, Buy. Buy stays
  disabled until a valid name is entered, with a line saying why, as #182 (PR #188) does for the
  cart. The cart keeps single-ticket reservations only.
- Q: (Proposal question 6) My tickets: per event, or one pass card? → A: **Per event, as today**
  (Mahdi). Each pass ticket stays under its own event's order card, labelled "Season pass" with the
  Season's name. There is no pass card.
- Q: Non-sports Seasons in the Season tickets sub-tab? → A: **An "Other" group at the end** (Mahdi).
- Q: Buying after the first event has started? → A: **No** (Mahdi), as 041 already set: pass
  sales end no later than the first event's start.
- Q: Both Customer apps now or later? → A: **Both, in the same implementation PR** (Mahdi). CI's
  `040 S11` page comparison fails otherwise.

### Rules 041 decided, applied here (not re-decided)

- **Presale** (041, Nate): while a Season is on sale and its single-ticket time is in the future,
  holding seats or ordering single tickets for its events is refused, saying when single tickets go
  on sale. 042 enforces it on `reserveSeats` and `createOrder` (so the cart's checkout too).
- **Price split** (041, Nate): the pass price divided evenly over the events not cancelled,
  rounded down to the cent, the cents left over on the earliest event. 042 applies it at confirm.
- **Pass sales end** no later than the first event's start (041).
- **Venue and layout are locked** for a Season's events (041); a pass seat is the same seat at
  every event.
- **General admission** Seasons price ticket type names (041); a customer picks one name.

### Design points the issue left to this spec (decided here; reasons in research)

- Q: A customer already holds single seats for one of the Season's events. → A: **Both may exist
  at once** (041's per-kind reservation index). The single reservation is untouched and stays in
  the cart; the pass hold is separate. A seat in the customer's own single reservation is taken
  for a pass (they release it first; the 2-minute wait of `033` then applies to them for that
  seat). The pass hold never appears in the cart (research R3).
- Q: Locking N events without deadlocks? → A: the Season row `FOR SHARE`, then **every** event of
  the Season, cancelled ones included, `FOR UPDATE` **in event-id order**; the pass hold row is
  written only after every event lock is held. Nothing takes a Season lock after an event lock
  (research R2).
- Q: Attempt limits? → A: a pass hold is **one** HOLD attempt and a pass purchase **one** BUY
  attempt, however many events (research R5).
- Q: Per-customer limits? → A: each event's `016` limit counts a pass as **one ticket** for that
  event (valid tickets only, as today), checked at hold and at buy; `maxPassesPerCustomer` counts
  the customer's **active passes** of the Season, not a live pass hold (a customer has at most one
  per Season), checked at hold and at buy; a general-admission pass has no hold, so it and its
  capacity are checked at buy only (research R6).
- Q: What does the Season page show once sales have ended or the Season is cancelled? → A: Sales
  ended: the Season's details and events, "Pass sales ended {time}.", and no seat map or Buy. The
  Season tickets sub-tab lists only Seasons whose sales are open. Cancelled (or a draft): the page
  says "This Season is no longer on sale." with a link to Season tickets, as an event page says
  for a missing event; a purchase in progress is refused and says so (research R9).
- Q: General-admission Seasons? → A: no seat and no hold: the customer picks a ticket type name
  (radio list with each name's pass price), enters the name on tickets, and buys; capacity is
  checked per event at buy (`SOLD_OUT` naming the event) (research R10).
- Q: API shape? → A: **041's planned operations, unchanged in shape.** Their descriptions were
  ambiguous on several points, so this spec PR carries a small contract update (descriptions, and
  three details of the planned operations: `buySeasonPass`'s `400` pointing at `OrderRejected`,
  `holdSeasonSeat`'s `200` for a retry, `SeasonPassInput.holderName` bounded as `OrderInput`'s)
  **2.2.0 → 2.2.1** (contracts/README.md, exact patch in `contracts/openapi-2.2.1.diff`) for
  **Nate to review**: the Season map's `eventId`, `seq` and seat-state rule; replacing a pass hold;
  the limit counts; `RESERVATION_REQUIRED`'s `expired`; the presale refusal named on `createOrder`
  and `reserveSeats` (research R11).

### Defaults for the spec PR's two open questions (open to Mahdi's review)

- Q: A general-admission Season repriced between page load and Buy? → A: **Default: accepted for
  v1** (payment is simulated). The page re-reads the Season every 5 seconds so the price shown stays
  current, and the confirmation says so when the price charged differs from the one shown. Follow-up
  (not in 042): an optional `expectedPrice` on `buySeasonPass`, a MINOR contract change, refusing a
  mismatch before payments are real. No new error code now (research R7).
- Q: A seat in the customer's own cart, wanted for a pass? → A: **Default: release it, then wait 2
  minutes.** Dropping the wait would let a customer keep a seat indefinitely by switching between a
  single hold and a pass hold. The refusal says: "release it from your cart; you can hold it for a
  pass 2 minutes later" (research R3).

### Points from the independent review of 041 (2026-11-30)

- Q: Who ends the whole pass hold when one of its events is cancelled, on logout, and when the hold
  sweep runs? → A: **042** (it owns `reservations/` and is the first to write pass holds). Event
  cancel marks the pass hold ended under its one event lock, ends that event's reservation, and the
  pass hold's other reservations end within seconds (each event's next locked path and the sweep);
  logout ends the caller's pass holds first, then every reservation event by event; the sweep ends
  run-out pass holds as a whole (research R4).
- Q: A Season edit while a pass hold is live (price or events changed)? → A: **The edit ends the
  Season's live pass holds** when it changes the events, layout or any price, as `cancelSeason`
  already ends them; the customer picks again and sees the new price. This touches 041's
  `seasons.service.ts` `update` and `updateSeason`'s description: **needs Nate's review**
  (research R7). The alternative, refusing a buy whose price changed, leaves the customer stuck on
  a hold they can't buy.
- Q: How does the Season's seat map stay current without a stream? → A: **Polling** in both
  Customer apps: the open section every second and the overview every 5 seconds while the page is
  visible, as the cart (`033`) reads every second; at once after each hold, release, refusal or
  run-out. Subscribing to every event's stream needs up to 50 connections (browsers allow 6 per
  host); a new Season stream is a new contract operation and Backend fan-in for no customer gain
  (research R8).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A customer finds season tickets (Priority: P1)

On Events, the customer sees two sub-tabs at the top, **Single tickets** (today's list and
filters, open by default) and **Season tickets**. Season tickets lists every Season whose pass
sales are open, grouped by sport (in the contract's order), then team (A to Z); Seasons without a
sport come last under **Other**, without a team level. Each Season shows its name, "Season ticket:
16 home games at KFC Yum! Center" (or "16 events at …" under Other), its pass price (a range when
levels differ), when pass sales end, and a link to its Season page. A sport with nothing on sale is
not shown.

**Why this priority**: Customers can't buy what they can't find. The top navigation stays Events,
Venues, My tickets, Cart.

**Independent Test**: With two sports Seasons (two teams of one sport) and one without a sport on
sale, and one whose sales have ended, open Events → Season tickets in either Customer app: the
groups, order and texts are as described; the ended one is absent.

**Acceptance Scenarios**:

1. **Given** the customer opens Events, **When** the page loads, **Then** Single tickets is
   current and the list and filters are as before.
2. **Given** Seasons on sale for Basketball (two teams) and one with no sport, **When** the
   customer opens Season tickets, **Then** Basketball shows its two teams A to Z, each with its
   Season, and Other comes last with the third Season.
3. **Given** a Season whose pass sales have ended, **When** the customer opens Season tickets,
   **Then** it is not listed; with nothing on sale the tab says "No season tickets are on sale."

---

### User Story 2 - A customer buys a seated pass (Priority: P1) 🎯 MVP

The Season page lists the Season's events (cancelled ones marked) and the `038` seat map, where a
seat is open only if it is open for every event not cancelled, priced at its level's pass price.
The customer clicks one seat: it is held at every event under one 5-minute countdown, all or
nothing. Clicking another seat swaps the hold to it; Release seat lets it go. The customer enters
the name on tickets; Buy pass stays disabled, with "Enter the name on tickets above to buy." beside
it, until the name is valid. Buy pass writes one order with one ticket per event, each priced at
its share of the pass price, and shows a confirmation listing the events with a link to My
tickets.

**Why this priority**: The issue's "done when": a customer buys a pass and one of its tickets
scans at the gate.

**Independent Test**: With a 3-event seated Season on sale (fixture or API), in either Customer
app, pick a seat, enter a name, buy: three orders, one ticket each, prices summing to the pass
price, all in My tickets; then one ticket is admitted at the Ticket Booth.

**Acceptance Scenarios**:

1. **Given** a seat sold for one event of the Season, **When** the customer opens the seat's
   section, **Then** that seat is not open (shown sold) and can't be chosen.
2. **Given** an open seat, **When** the customer clicks it, **Then** it is held at every event,
   the countdown starts at 5:00, and the map shows it as theirs.
3. **Given** the seat was taken at one event a moment earlier, **When** the customer clicks it,
   **Then** nothing is held at any event, the refusal names the event, and the map refreshes.
4. **Given** a held seat and no valid name, **When** the customer looks at Buy pass, **Then** it is
   disabled with the line saying a name is needed; typing a valid name enables it.
5. **Given** a held seat and a valid name, **When** the customer buys, **Then** one pass, one order
   per event not cancelled and one ticket each are recorded in one step, the hold ends as bought,
   and the confirmation lists every event.
6. **Given** a confirmation sent twice with the same request id (a network retry), **When** both
   arrive, **Then** one pass exists and both get it.
7. **Given** the countdown reaches 0, **When** the customer looks, **Then** "Your hold ran out, so
   the seat was released. You can hold it again in 2 minutes, or pick another seat now." shows,
   Buy pass is gone, and the seat is open again for others.
8. **Given** a held seat, **When** the customer reloads the page, **Then** the same seat and the
   same countdown come back.

---

### User Story 3 - Pass tickets in My tickets and at the gate (Priority: P1)

Each pass ticket shows in My tickets under its own event's order card, as today, with a "Season
pass" line naming the Season. Its live entry code (`018`), printable ticket (`017`) and check-in
(`017`) work as for any ticket: admitted once, for that event only.

**Why this priority**: A pass that can't get its holder in is worthless; this is the issue's done
condition.

**Independent Test**: Buy a pass for a Season whose first event starts within the hour; in My
tickets find that event's card labelled Season pass; type its code at the Ticket Booth: admitted;
again: already used. A ticket of the Season's second event is refused at the first event's gate.

**Acceptance Scenarios**:

1. **Given** a bought pass for 3 events, **When** the customer opens My tickets, **Then** three
   order cards (one per event) each show "Season pass" with the Season's name and one ticket.
2. **Given** a pass ticket, **When** a gate agent looks it up at its event, **Then** it is admitted
   once, as `017`.
3. **Given** a pass ticket for another event of the Season, **When** looked up at this event,
   **Then** it is refused as a ticket for another event, as today.

---

### User Story 4 - A customer buys a general-admission pass (Priority: P2)

A general-admission Season's page lists its events and, instead of a map, its priced ticket type
names with their pass prices. The customer picks one, enters the name on tickets and buys. There is
no hold and no countdown.

**Why this priority**: 041 lets admins sell them; the seated pass comes first.

**Independent Test**: With the fixture's general-admission Season, pick "General", enter a name,
buy: one order per event, each for one ticket of that name.

**Acceptance Scenarios**:

1. **Given** a general-admission Season on sale, **When** the customer opens its page, **Then** a
   Ticket type choice lists each priced name with its pass price, and no seat map.
2. **Given** the chosen name is sold out at one event, **When** the customer buys, **Then** it is
   refused naming that event, and nothing is bought.

---

### User Story 5 - The presale holds single tickets back (Priority: P2)

While a Season's presale runs, its events' Get tickets section says "Single tickets on sale from
{time}." in the venue's time zone, with a link to buy a season pass, and offers no seats, quantity
or Confirm order. The Backend refuses single-ticket holds and orders for those events until then,
the cart's checkout included.

**Why this priority**: Nate's presale window (041) is only real once the purchase paths refuse.

**Independent Test**: Through the API, with a Season whose single tickets open tomorrow, a
`reserveSeats` and a `createOrder` for one of its events are `409 SEASON_PRESALE` naming the time;
the event page in either app shows the notice and the link.

**Acceptance Scenarios**:

1. **Given** an event of a Season in presale, **When** anyone tries to hold seats or order single
   tickets for it, **Then** it is refused `409 SEASON_PRESALE` with the time single tickets go on
   sale, after the cancelled and sales-closed refusals.
2. **Given** a reservation made before the presale started (the Season went on sale later), **When**
   the customer buys from the cart, **Then** it is refused with the same code and message.
3. **Given** the presale's time has passed, **When** the customer holds or orders, **Then** it works
   as before.

---

### Edge Cases

- **A single reservation for one of the events**: kept, still in the cart; the pass hold is
  separate; the reserved seat is taken for a pass, even for its own customer, and the refusal says:
  release it from your cart; you can hold it for a pass 2 minutes later.
- **Two customers click the same seat at once**: exactly one gets the pass hold; the other is
  refused naming the event, and nothing is held for them. Two customers holding different seats of
  the same Season never wait on each other beyond the event locks, and never deadlock.
- **Swapping seats**: the new seat is held and the old one released in one step; if the new seat
  is refused the old hold stays as it was. The released seat waits 2 minutes for this customer
  (`033`).
- **An event of the Season is cancelled while the customer holds a seat**: the whole pass hold
  ends; the Season page says "Your hold ended because the Season changed. Pick a seat again." and
  the cancelled event is marked (within 5 seconds, by the page's regular read of the hold); a
  pass bought afterwards covers the events not cancelled.
- **The admin changes the Season's events, layout or prices during a hold**: the hold ends as
  above; the customer sees the new events and prices (research R7).
- **The Season is cancelled during a hold or before Buy**: the hold ends; Buy is refused; the page
  says "This Season is no longer on sale." (R9).
- **Sales end during a hold**: Buy at or after the sales end is refused ("Pass sales for this
  Season have ended."), the hold ends with its timer.
- **Logout during a hold**: the pass hold ends whole, with the single reservations (`015`).
- **Network failure at Buy**: the page retries with the same request id, as Confirm order does
  (`006`), and says when it can't tell; a pass is never bought twice.
- **Limits**: at the `016` limit for one event, the hold is refused naming that event; at
  `maxPassesPerCustomer` active passes, the hold (or a general-admission buy) is refused with the
  limit.
- **Rate limit**: a 16-event pass hold is one HOLD attempt; at the HOLD limit the page shows the
  wait as the event page does (`026`).
- **Every event of the Season cancelled**: the Season page shows no map and no Buy ("Every event of
  this Season has been cancelled."); holds and buys are refused.
- **A pass ticket's event is later cancelled**: as `005`/041: that order is refunded, the card
  shows the event cancelled; the other tickets stay valid.

## Requirements *(mandatory)*

### Functional Requirements

**Finding Seasons (both Customer apps)**

- **FR-001**: Events MUST have two sub-tabs at its top, Single tickets (current at `/` and
  `/events`, today's list and filters unchanged) and Season tickets (`/events/seasons`); the top
  navigation MUST stay Events, Venues, My tickets, Cart, with Events current on every Season page.
- **FR-002**: Season tickets MUST list the Seasons whose pass sales are open (`salesOpen`), grouped
  by sport in the contract's order and then team A to Z, Seasons without a sport last under
  "Other"; each with its name, its number of events not cancelled and venue, its pass price or
  price range, when pass sales end (venue time zone, `020`), and a link to its page. Groups with
  nothing to show MUST be hidden; with nothing at all, "No season tickets are on sale."

**The Season page**

- **FR-003**: The Season page (`/events/seasons/:id`) MUST show the Season's name, venue, sport and
  team, pass sales end, pass prices, its events (name linked to the event page, start in the venue's
  zone, cancelled ones marked), and, while sales are open, the means to buy.
- **FR-004**: A seated Season's page MUST show the `038` seat map of the Season's layout where a
  seat is open only if open (not sold, not held, not off sale) at every event not cancelled, each
  level at its pass price; it MUST stay current by reading again (the open section every second,
  the overview every 5 seconds while visible, and at once after every hold, release, refusal or
  run-out).
- **FR-005**: Once sales have ended the page MUST say so with the time and offer no map or Buy; a
  Season the customer can't see (cancelled, draft, missing) MUST show "This Season is no longer on
  sale." with a link to Season tickets.

**Holding a seat for a pass (Backend)**

- **FR-006**: A pass hold MUST hold the chosen seat at every event of the Season not cancelled, as
  one seat reservation per event grouped by one pass hold with one 5-minute timer, all or nothing:
  if the seat is not open at any event (sold, held by anyone including the caller's own single
  reservation, off sale, or waiting for this customer: the 2-minute wait counts a seat that left
  any of the caller's reservations for that event, single or pass, released, run out or on logout,
  less than 2 minutes ago), nothing is held and the refusal names the event.
- **FR-007**: A customer MUST have at most one live pass hold per Season; holding another seat MUST
  replace it in the same step (the old one ends released, its seat waiting 2 minutes for them), and
  a refused replacement MUST leave the old hold unchanged. Holding the seat already in the caller's
  live pass hold (a retry) MUST return that hold unchanged, with the same end time.
- **FR-008**: A pass hold and a pass purchase MUST lock the Season row `FOR SHARE` and then every
  event of the Season, cancelled ones included, `FOR UPDATE` in event-id order, and write nothing
  before every lock is held; statements ending several pass holds MUST lock them in id order; under
  concurrent requests no seat is ever held or sold twice for an event and no two requests deadlock.
- **FR-009**: A pass hold MUST end whole: when bought, released, replaced, run out (the sweep ends
  the pass hold with its reservations), on logout, when the Season is cancelled, when one of its
  events is cancelled, or when the Season is saved with other events, layout or prices. Once ended
  (or once any of its reservations for an event not cancelled has ended), it MUST count as ended
  everywhere; its leftover reservations MUST end within seconds (maps may show them held until
  then) and never refuse another customer's hold or order meanwhile.
- **FR-010**: The caller's live pass hold MUST be readable (`getMyPassHold`), so the page restores
  the seat and countdown after a reload and notices within 5 seconds a hold an admin ended;
  releasing MUST be idempotent; a run-out pass hold not yet swept MUST never block a new one.

**Buying a pass (Backend)**

- **FR-011**: Buying MUST, in one transaction, write the pass, one order per event not cancelled
  (each with the pass set) with one ticket, and end the pass hold as bought. Seated: it requires the
  caller's live pass hold; each ticket copies the seat and level as `038` does. General admission:
  it takes a priced ticket type name and checks each event's capacity for it.
- **FR-012**: Each order's and ticket's price MUST be the even split of the pass price at the
  moment of buying, in exact cents: rounded down, the remainder on the earliest event (`startsAt`,
  then id); the orders MUST sum to the pass price.
- **FR-013**: The name on tickets MUST follow `017`'s rule (`HOLDER_NAME_INVALID`) and go on every
  ticket; the buy MUST be idempotent by `requestId` (a repeat returns the same pass; a different
  body with the same id is refused).
- **FR-014**: Each event's per-customer limit (`016`) MUST count the pass as one ticket for that
  event, valid tickets only, at hold and at buy; `maxPassesPerCustomer` MUST cap the caller's active
  passes of the Season, at hold and at buy, a live pass hold not counted.
- **FR-015**: Holding and buying MUST be refused for a Season not on sale, at or after its sales
  end, or with every event cancelled, each with its contract code.
- **FR-016**: A pass hold MUST count as one HOLD attempt and a pass purchase as one BUY attempt
  (`026`), however many events; releasing and reading MUST never count.
- **FR-017**: The caller's passes MUST be listed newest first with their orders and tickets
  (`listMyPasses`).

**Single tickets alongside passes (Backend)**

- **FR-018**: `reserveSeats` and `createOrder` MUST refuse an event in a Season's presale with
  `409 SEASON_PRESALE` and the time, after `EVENT_CANCELLED` and `SALES_CLOSED`.
- **FR-019**: Single-ticket paths MUST ignore pass reservations as the contract says: holding and
  releasing act on the single reservation only; the cart lists single reservations only; the
  2-minute wait counts single reservations only; a single hold and an order treat a seat in any
  pass hold, the caller's own included, as taken.

**The purchase screens (both Customer apps)**

- **FR-020**: Clicking an open seat MUST hold it for the pass; the held seat, its level, the pass
  price and the number of events, the countdown (`033`, with its 1-minute warning "1 minute left to
  buy your pass."), Name on tickets, Buy pass and Release seat MUST show in a "Your pass" box.
  Exact texts and structure for both apps: contracts/parity-rows.md.
- **FR-021**: Buy pass MUST be disabled until the name is valid, with "Enter the name on tickets
  above to buy." beside it (`aria-describedby`) while the name is the only blocker, as #182/PR #188.
- **FR-022**: Every refusal MUST be shown in words beside the box (the Backend's message), with the
  map refreshed; the HOLD and BUY waits MUST be shown as the event page and cart show them.
- **FR-023**: A confirmed pass MUST show "Pass bought" with the Season, the seat or ticket type,
  the name on tickets, the total, each event with its ticket's price, and a link to My tickets.
- **FR-024**: My tickets MUST show, on each order bought on a pass, a "Season pass" entry naming the
  Season; nothing else in My tickets, the printable ticket or the entry code changes.
- **FR-025**: An event's Get tickets section MUST, while its `singleSalesOpenAt` is in the future,
  say "Single tickets on sale from {time}." in the venue's zone, link "Buy a season pass" to its
  Season page, and offer no seat, quantity or order controls.

**Parity and tests**

- **FR-026**: The Rust Customer app MUST have the same pages and behaviour in the same
  implementation PR; `040 S11`'s route list MUST include the Season tickets sub-tab and Season
  pages; the parity rows (contracts/parity-rows.md) MUST be added to 040's checklist and ticked.
- **FR-027**: A browser test MUST buy a pass and admit one of its tickets at the Ticket Booth, tagged
  so it runs against both Customer apps.

### Key Entities

Defined by 041 (data-model.md there); 042 writes them.

- **Season pass**: one customer's purchase of a Season; the name on tickets, the seat or ticket type
  name, the total price, active or refunded, the confirmation's request id.
- **Pass hold**: one customer's live hold of one seat for every event of a Season, 5 minutes, with
  one seat reservation per event.
- **Order** (existing): one per event per pass, with the pass set; one ticket each.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A customer finds a Season and buys a seated pass in under 2 minutes in either Customer
  app, with no API use.
- **SC-002**: For every bought pass, the orders' prices sum to the pass price to the cent, and
  each ticket is admitted at its own event's gate exactly once.
- **SC-003**: Two customers racing for one seat of a 16-event Season: exactly one pass hold
  succeeds, the other holds nothing, in every one of 20 repeated runs, with no deadlock or timeout.
- **SC-004**: A 16-event pass hold and purchase each count as one attempt; a customer can hold and
  buy a 16-event pass without reaching any attempt limit.
- **SC-005**: After a pass hold ends for any reason, no reservation of it holds a seat for more than
  5 seconds (with the sweep running).
- **SC-006**: The `040 S11` comparison passes with the Season routes included, at both widths.
- **SC-007**: Each workspace stays at or above the 80% line coverage floor.

## Assumptions

- Payment stays simulated, as for every order.
- The Season's lists and page come from 041's `listSeasons` and `getSeason`; customers see only
  Seasons on sale.
- Season tickets has no search or filters in v1; the lists are short.
- The seat map's polling cost is acceptable for Seasons of up to 50 events (research R8).
- PR #188 (#182) is not merged and may stay so; the implementation's Phase 0 adds the pieces 042
  needs from it in #188's files and words (research R15).

## Out of Scope

- Putting a pass in the cart, a pass card in My tickets, transferring or reselling passes, partial
  or flex passes, payment plans, renewals (proposal non-goals and Mahdi's decisions).
- Any change to the Admin apps, reports or demo data (041), except the one-line hold ending in
  041's `updateSeason` (research R7), which needs Nate's review.
- A live stream of a Season's map (research R8).
- The Ticket Booth app (unchanged; pass tickets are ordinary tickets).
