# Tasks: Season Pass Purchase (Customer Side)

**Input**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md) (R1–R17),
[data-model.md](./data-model.md), [contracts/README.md](./contracts/README.md) (contract 2.2.1),
[contracts/parity-rows.md](./contracts/parity-rows.md) (SP1–SP16, SL13–SL16),
[quickstart.md](./quickstart.md) (S1–S10). 58 tasks; T001–T002 are done in the spec PR.

**Issue**: [#193](https://github.com/Trughouse-Holdings/QueuePass/issues/193). The implementation
PR's **description** closes the issue with GitHub's closing keyword ("fixes" followed by the issue
number). No commit message on either branch, and nothing in the spec PR, may contain a closing
keyword for the issue. Cite it as plain `#193`.

**Tests**: **REQUIRED and written first** (Constitution VI). Write each task marked *(test first)*
and see it **fail** before the task it covers. Backend tests use the real database
(Testcontainers) and the shared fixtures in `backend/test/setup/season-fixtures.ts`; browser tests
make Seasons through the API (`seasonOnSale`), never through the Admin app. Two kinds of task
have no failing test of their own: the Rust views (`app/`), which are thin over the tested `core`
and are checked by the cross-app comparison and the `@customer` browser tests; and the browser
tests of the integration step, written once A, B and C are merged (they then pass or fail against
the whole feature).

## Ground rules

- **Commits**: `Impl 042: <what> (T0xx–T0yy, #193)`; the body names the FR or R it rests on.
- **Contract**: build against 2.2.1 as merged. Remove an operation's `x-planned: '042'` in the
  commit that serves it, regenerate `packages/shared/src/api-schema.ts` (`npm run generate:api`)
  and rebuild the shared package (backend tests read its `dist`). Anything else the contract seems
  to need goes back to a spec-PR change, not into the implementation (Constitution I).
- **041's files**: only `backend/src/seasons/seasons.service.ts` `update` and `cancel` (T025; R2,
  R7), `seasons.module.ts` (T008), the fixture file and the constraints test (T005). Nothing in
  `admin-app/`, `admin-rust-app/`, reports or the demo reset.
- **Ticking**: sessions don't edit this file (they would conflict); each lists its done tasks in its
  merge commit, and the integration step ticks them all (T056).
- **Both Customer apps**: every page lands in React (session B) and Rust (session C) in the same
  implementation PR (FR-026), built from the parity rows: same element structure, `class` values,
  accessible names and texts, so the shared styles apply and the `@customer` browser tests drive
  both.
- **#182 / PR #188** is not merged (its test job fails and its work stopped): plan for it staying
  so. Phase 0 (T003) adds what 042 needs from it before the sessions branch; if #188 merges first,
  Phase 0 shrinks to nothing (R15).
- **Two pull requests** (Constitution III): this spec PR and `042-season-pass-purchase-impl`, cut
  from `main` once this PR merges, written in fresh sessions from the spec and plan only. One
  independent review of each. No merge, no push to `main`.

## Parallel sessions

Phase 0 (T003) is one commit on `042-season-pass-purchase-impl`, made before anything else.
Then three implementer sessions can work at once, each on its own branch cut from it and merged
back into it, because their files don't overlap:

| Session | Tasks | Owns | Needs from the others |
| --- | --- | --- | --- |
| **A, Backend** | T004–T027 | `backend/`, `contracts/openapi.yaml` (markers), `packages/shared/src/api-schema.ts` | nothing |
| **B, React app** | T028–T039 | `customer-app/`, `customer-app/src/styles.css` | nothing to build and unit-test (the contract types exist); A's Backend to try it by hand |
| **C, Rust app** | T040–T050 | `customer-rust-app/`, `specs/040-rust-customer-app/contracts/parity-checklist.md` | nothing to build and unit-test; B's finished pages to compare structure (S11) before T050 |
| **Integration** | T051–T058 | `e2e/`, this folder's `quickstart.md` and `tasks.md`, `README.md` | A, B and C merged |

Within a session, `[P]` marks tasks on different files that can run side by side.

## Phase 1: Spec PR (done)

- [X] T001 Contract 2.2.0 → 2.2.1 (descriptions of the 042 operations, `updateSeason`,
  `createOrder`, `reserveSeats`, the Seasons paragraph; `buySeasonPass`'s `400` → `OrderRejected`,
  `holdSeasonSeat`'s `200`, `SeasonPassInput.holderName`'s bounds),
  `contracts/openapi-2.2.1.diff`, regenerated `api-schema.ts` (R11)
- [X] T002 Constitution 3.12.2 (row 042) and the README's version reference (R17)

## Phase 0: The #188 pieces, before the sessions branch (R15)

- [X] T003 One commit on `042-season-pass-purchase-impl` (`Impl 042: what 042 needs from #188`),
  in #188's files and words, each with its test first: `NAME_NEEDED_TO_BUY` and `nameNeededToBuy` in
  `packages/shared/src/holder-name.ts` (`holder-name.test.ts`); `NAME_NEEDED_TO_BUY`,
  `name_needed_to_buy` and `HolderNameField::needed_to_buy` in
  `customer-rust-app/core/src/holder_name.rs` with the test that reads the TS text; `.btn:disabled
  { opacity: 0.55; cursor: not-allowed; }` and the `.btn` `:hover`/`:active` rules skipping
  `:disabled` in `packages/shared/src/web/theme.css` (with #188's theme test). If #188 has merged,
  skip this task

## Phase 2: Session A, Backend foundations (blocks every Backend story)

- [X] T004 *(test first)* `backend/test/unit/pass-rules.spec.ts`: `splitPassPrice` in exact cents
  (`100.00/3` → 33.34, 33.33, 33.33; `0.00/3`; `0.01/3` → 0.01, 0.00, 0.00; `99999999.99/16`;
  `n = 1`; sum always equals the total), events ordered by `startsAt` then id; `combineSeatState`
  (`offSale` > `sold` > `reserved` > `open`, 038's order); `passLimitProblem(active, max)` and
  `ticketLimitProblem(held, limit)` returning the contract's `details` (R6, R8, R12)
- [X] T005 `backend/src/seasons/passes/pass-rules.ts` to pass T004 (pure, `Prisma.Decimal`, no
  floats); rewrite `splitPassPrice` in `backend/test/setup/season-fixtures.ts` to call it, keeping
  its `string[]` result for 041's tests; add the
  fixture options `levels: 2` (Lower and Upper, a 3 × 4 section each, both priced) and `events: n`,
  and `passHoldFor(ctx, fixture, customer, seat)` writing a live pass hold with one reservation and
  hold per event (R13); extend `backend/test/integration/seasons.constraints.e2e-spec.ts` so the new
  fixtures satisfy every constraint
- [X] T006 *(test first)* `backend/test/integration/holds.pass-kind.e2e-spec.ts`: `liveHolds`
  reports each hold's `passHoldId`; `closeEndedPassHolds` ends `CLOSED` the live holds of
  reservations whose pass hold has ended, returns their seats, starts no 2-minute wait, and leaves
  live pass holds and single reservations alone (R4)
- [X] T007 `backend/src/reservations/holds.ts`: `liveHolds` gains `passHoldId`;
  `closeEndedPassHolds(tx, eventId)` to pass T006
- [X] T008 `backend/src/seasons/passes/` controllers (`passes.controller.ts` on `seasons/:id`,
  `my-passes.controller.ts` on `me/passes`) with empty handlers, services and DTOs
  (`pass-hold-input.dto.ts` as `PassHoldInput`, `season-pass-input.dto.ts` as `SeasonPassInput`,
  `additionalProperties: false`), registered in `seasons.module.ts`; markers stay

**Checkpoint**: the module loads; route coverage passes (no marker removed yet).

## Phase 3: Session A, single tickets beside passes (US5, FR-018, FR-019)

- [X] T009 [P] *(test first)* `backend/test/integration/reservations.pass-kind.e2e-spec.ts` (with
  `passHoldFor`): `reserveSeats` and `releaseSeats` act on the single reservation only, even with a
  live pass hold for the event; `listMyReservations` omits pass reservations; the 2-minute wait
  ignores pass reservations; `reserveSeats` and `createOrder` refuse the caller's own pass-held
  seat `409 SEAT_TAKEN` (never a 500);
  a run-out pass hold doesn't make `RESERVATION_REQUIRED` say `expired` for a single order (R3)
- [X] T010 [P] *(test first)* `backend/test/integration/presale.e2e-spec.ts`: with
  `seasonWithSoldPass({singleSalesOpenAt: tomorrow})`, `reserveSeats` and `createOrder` (seated and
  general admission) are `409 SEASON_PRESALE` with `details.singleSalesOpenAt`; cancelled first
  (`EVENT_CANCELLED`), ended first (`SALES_CLOSED`); a reservation made before the Season went on
  sale is refused at checkout with the same code; with the time moved into the past, a draft Season,
  or no time, both work; a `requestId` repeat of an earlier order is still returned (FR-018)
- [X] T011 `backend/src/reservations/reservations.service.ts` and
  `backend/src/orders/orders.service.ts`: the single-only filters (041 R7's list: `findFirst`
  `passHoldId: null` in `reserveLocked` and `release`; `listMine`; `assertNoWait`; `seatsFor` treats
  pass-held seats as taken; `reservationRanOut`), `reserveLocked` treating a seat in any pass hold,
  the caller's own included, as taken (R3), `closeEndedPassHolds` after every `closeRunOut`,
  and the presale refusal (`presaleUntil(tx, eventId)` by the database's clock, after the cancelled
  and sales-closed checks, before seats) to pass T009 and T010

## Phase 4: Session A, the Season map and the pass hold (US2, FR-004, FR-006 to FR-010, FR-014 to FR-016)

- [X] T012 [P] *(test first)* `backend/test/integration/passes.map.e2e-spec.ts` (fixture `levels: 2`):
  a seat sold at one event is `sold`, held at one `reserved`, off sale at one `offSale`, else
  `open`; a cancelled event is ignored; level prices are pass prices; counts per section and level
  agree with the seats; `eventId` is the earliest event not cancelled and `seq` is `0`; `404` for a
  general-admission Season, every event cancelled, a draft or cancelled Season for a customer, an
  unknown section; any signed-in role can read it
- [X] T013 `backend/src/seating/seat-levels.ts` (Season states over N events in one statement) and
  `backend/src/seasons/passes/season-map.service.ts`; serve `getSeasonVenueMap` and
  `getSeasonVenueMapSection`, remove their markers; record the section and overview read times on
  the demo Season in the PR (plan's performance goal)
- [X] T014 [P] *(test first)* `backend/test/integration/passes.hold.e2e-spec.ts`: a hold makes one
  reservation per event not cancelled with one `expiresAt`, `201` `PassHold` with seat, level, pass
  price, event ids and `secondsLeft`; the seat sold, held by another, in the caller's own single
  reservation, off sale, or waiting (2 minutes after the caller's release) at **one** event → `409`
  with `details.eventId` and nothing held anywhere; replacing moves the hold (old seat released and
  waiting for the caller), a refused replacement keeps the old hold and its `expiresAt`;
  holding the seat already held again → `200`, the same pass hold and `expiresAt`, no wait started;
  a seat the caller released from a single reservation less than 2 minutes ago → `SEAT_COOLDOWN`;
  `getMyPassHold` `200`/`404`; release `204` twice; a hold that ran out with the sweep off, then a
  new hold by the same customer → `201` (the run-out row is ended first); likewise after one of its
  reservations ended another way (logout racing, an event cancel) → `201`; no ending ever fails
  `season_pass_hold_ended_after_start`; a draft → `404`, a
  cancelled Season → `SEASON_NOT_ON_SALE`; `SEASON_SALES_CLOSED`
  (past sales end; every event cancelled), general admission `400`; `TICKET_LIMIT_REACHED` naming
  the event at its `016` limit; `PASS_LIMIT_REACHED` at `maxPassesPerCustomer` active passes (a
  refunded pass doesn't count); seat changes published on each event's `streamSeatMap` after commit
- [X] T015 [P] *(test first)* `backend/test/integration/passes.concurrency.e2e-spec.ts` (fixture
  `events: 16`): two customers hold the same seat at once, 20 runs: exactly one `201`, the other
  `409 SEAT_TAKEN` with nothing held; a pass hold racing a `reserveSeats` for the same seat at one
  event: exactly one wins; pass holds racing `updateSeason`, `cancelSeason` and `cancelEvent`, and
  two buys by one customer at `maxPassesPerCustomer` 1: no deadlock (`40P01`), no lock timeout, one
  consistent outcome each (SC-003, R2)
- [X] T016 [P] *(test first)* `backend/test/integration/rate-limits.pass.e2e-spec.ts` (fake attempt
  clock, fixture `events: 16`): ten 16-event pass holds in 5 seconds pass, the 11th is `429 HOLD`;
  the HOLD allowance is shared with `reserveSeats`; three buys pass, the 4th is `429 BUY`; release,
  `getMyPassHold`, the maps and `listMyPasses` never count (R5, SC-004)
- [X] T017 `backend/src/seasons/passes/pass-lock.ts` (`lockPass(tx, seasonId)`: the Season `FOR
  SHARE`, then every `SeasonEvent`'s event, cancelled included, `FOR UPDATE` in id order, R2) and
  `pass-holds.service.ts`: hold (with replace), release, mine, under `lockPass`, then `closeRunOut`
  and `closeEndedPassHolds` per event, then the caller's pass hold for the Season ended if it isn't
  live (`expiresAt` if run out, else `greatest(now(), createdAt)`), a hold of the same seat returned
  unchanged; every check (the wait over both kinds of reservation); then the pass hold row, then its
  reservations and holds;
  serve `holdSeasonSeat` (`@AttemptLimit('HOLD')`), `releaseSeasonSeat`, `getMyPassHold`; remove
  their markers; to pass T014 and T015

## Phase 5: Session A, buying (US2, US3, US4, FR-011 to FR-017)

- [X] T018 [P] *(test first)* `backend/test/integration/passes.buy.e2e-spec.ts`: seated: one
  `SeasonPass`, one order per event not cancelled (`seasonPassId` set, `requestId` null, quantity
  1), one ticket each with the seat's labels and level, prices split as T004 summing to the pass
  price, the hold ended `BOUGHT`, seats `sold` on each event's stream and the Season map; a
  cancelled event gets no order and the split is over the rest; `HOLDER_NAME_INVALID` before any
  lock; no hold, an expired hold (`expired: true`), a hold ended by an admin (`expired: false`) →
  `RESERVATION_REQUIRED`; the same `requestId` again → `200` and the same pass, also after the sales
  end has passed and after one of the events was cancelled; another Season, ticket type or name with
  it → `409 REQUEST_ID_REUSED`; an empty or 101-character name → `HOLDER_NAME_INVALID`; general admission: `tierName` (any case) buys one ticket of that type per
  event, `SOLD_OUT` naming the event when one is full, an unpriced name `400`; both limits at buy;
  `SEASON_NOT_ON_SALE`, `SEASON_SALES_CLOSED`; `GET /me/orders` shows each order's `seasonPass`;
  `listMyPasses` newest first with orders and tickets, refunded included, only the caller's
- [X] T019 [P] *(test first)* `backend/test/integration/passes.gate.e2e-spec.ts`: a bought pass's
  ticket is admitted once at its own event by code (`017`) and by rotating code (`018`), refused at
  another event of the Season, and refunded with its event's cancellation while the others stay
  valid (US3)
- [X] T020 `backend/src/seasons/passes/pass-purchase.service.ts` (under `lockPass`, the `requestId`
  replay first, before the Season's state, sales end and hold; endings with `greatest(now(),
  createdAt)`; retry once on a ticket-code,
  `requestId` or seat collision, as `OrdersService.create`) and `my-passes`; serve `buySeasonPass`
  (`@AttemptLimit('BUY')`) and `listMyPasses`; remove their markers; to pass T018 and T019

## Phase 6: Session A, the pass hold ends whole (FR-009, SC-005; 041 review points 2 and 3)

- [X] T021 [P] *(test first)* `backend/test/integration/passes.lifecycle.e2e-spec.ts` (with
  `passHoldFor` and `holdSeasonSeat`): the sweep ends a run-out pass hold whole (`endedAt =
  expiresAt`, every reservation `EXPIRED`); `cancelEvent` on one event ends the whole pass hold at
  once (`getMyPassHold` `404`, buy `RESERVATION_REQUIRED` `expired: false`), and one sweep later
  every leftover reservation is `CLOSED`; a leftover never refuses another customer's hold or order
  on its event; logout (`releaseAllMyReservations`) ends the caller's pass holds whole and their
  single reservations; `updateSeason` changing a price, the events or the layout ends live pass
  holds with no 2-minute wait, a rename or sport change doesn't; `cancelSeason` still ends them;
  logout's pass seats end `LOGOUT` and wait 2 minutes for that customer; with the sweep running
  (interval 50 ms), 20 runs of `cancelEvent` and `cancelSeason` racing run-out pass holds of the
  same Season: no deadlock (`40P01`) and every pass hold ended once
- [X] T022 `backend/src/reservations/hold-sweeper.ts`: the `due` query also selects events with
  leftovers; each event's sweep calls `closeEndedPassHolds`; then run-out pass holds ended, locked
  `ORDER BY id FOR UPDATE SKIP LOCKED` (R2, R4)
- [X] T023 `backend/src/events/events.service.ts` `cancel`: after `closeHolds`, end every live pass
  hold that had a reservation for the event, its rows locked in id order first (R2, R4)
- [X] T024 `backend/src/reservations/reservations.service.ts` `releaseAllMine`: first, in a
  transaction of its own that takes no event lock and commits before the loop, lock the caller's live
  pass hold rows in id order and end them (`greatest(now(), createdAt)`); then the per-event loop
  ending the caller's holds `LOGOUT`, and `closeEndedPassHolds` only after that (R2, R4)
- [X] T025 `backend/src/seasons/seasons.service.ts`: `update`, when events, layout or any price
  change, ends the Season's live pass holds as `cancel` does (R7); `cancel` locks the pass hold rows
  in id order before ending them (R2); flag both in the PR for Nate

## Phase 7: Session A, contract and coverage

- [X] T026 Route coverage and response-schema tests pass with every `'042'` marker gone;
  `api-schema.ts` regenerated; `npm run lint` and the Backend's 80% floor
- [X] T027 Session A's checkpoint: `npm test --workspace @queuepass/backend` three times, and with
  `node scripts/test-tz.mjs` in at least two zones; merge into `042-season-pass-purchase-impl`

## Phase 8: Session B, React Customer app (US1–US5)

- [X] T028 [P] *(test first)* `customer-app/test/season-groups.test.ts`: sport order, teams A to Z
  ignoring case, Other last without teams, `salesOpen` only, empty groups dropped, the card's
  "home games"/"events" text and price range (SP2, SP3)
- [X] T029 `customer-app/src/season-groups.ts` to pass T028
- [X] T030 *(test first)* `customer-app/test/season-tickets.test.tsx` and an `app.test.tsx` case:
  the sub-tabs on `/`, `/events`, `/events/seasons` with `aria-current`; Single tickets unchanged;
  the grouped list and empty text; Events current in the top nav on Season pages; `/events/seasons`
  never opens the event page (SP1–SP3)
- [X] T031 `customer-app/src/components/EventsTabs.tsx`, `pages/SeasonTickets.tsx`, routes in
  `App.tsx`, the tabs in `pages/EventList.tsx`, `.subtabs` and `.season-card` in `styles.css`, to
  pass T030
- [X] T032 *(test first)* `customer-app/test/season-page.test.tsx`: SP4 and SP5 for each state of
  research R9 (open, sales ended, every event cancelled, `404`), the presale note, the event list;
  `use-season-map` with fake timers: section every 1 s, overview every 5 s, paused while hidden,
  back-off after a failure, re-read after an action (SP6)
- [X] T033 `customer-app/src/pages/SeasonPage.tsx`, `use-season-map.ts` to pass T032
- [X] T034 *(test first)* `customer-app/test/pass-box.test.tsx`: SP7–SP14: click holds, click another
  replaces, one request at a time, the held seat drawn in the map's `mine` state ("held by you"), the
  countdown and the 1-minute warning, restore on load, the 5-second `getMyPassHold` read and, when
  it finds the hold gone with time left, the "Your hold ended because the Season changed" alert and
  the Season read again (SP10), Release seat, the run-out alert, Buy pass disabled with the needs-name
  line and `aria-describedby` until a valid name, the buy with one `requestId` and retries, the
  unknown outcome, Pass bought (with the price-changed line when the price charged differs), each
  refusal of SP14 (texts, reloads, waits), general admission (SP11, the Season re-read every 5 s)
- [X] T035 `customer-app/src/components/SeasonPassBox.tsx`, `PassConfirmation.tsx`,
  `use-pass-hold.ts` (reusing `HoldCountdown`, `use-buy.ts`, `WaitMessage`), and a new
  `components/HolderNameField.tsx` used by `SeasonPassBox` only (the inline fields of
  `GetTickets.tsx` and `Cart.tsx` stay as they are; R14), to pass T034
- [X] T036 [P] *(test first)* `customer-app/test/presale.test.tsx` and a `my-tickets.test.tsx`
  case: Get tickets during a presale (SP15), the cart's `SEASON_PRESALE` message, the "Season pass"
  entry (SP16)
- [X] T037 `customer-app/src/components/GetTickets.tsx`, `pages/Cart.tsx`, `pages/MyTickets.tsx` to
  pass T036
- [X] T038 `npm test --workspace @queuepass/customer-app` with its 80% floor, lint and format
- [X] T039 Session B's checkpoint: walk quickstart S1–S7 by hand against session A's Backend (once
  merged); merge into `042-season-pass-purchase-impl`

## Phase 9: Session C, Rust Customer app (US1–US5)

Expect conflicts in `customer-rust-app/core/tests/*` only with branches cut before 041 merged
(#188): rebase onto `main`, keep both sides' JSON fields (R15).

- [X] T040 [P] *(test first)* `customer-rust-app/core/tests/seasons.rs`: T028's cases and SP4/SP5's
  page states and texts
- [X] T041 `customer-rust-app/core/src/seasons.rs` and the seven pass operations in `core/src/api/`
  (typed from the contract, as the other ops) to pass T040
- [X] T042 [P] *(test first)* `customer-rust-app/core/tests/pass_hold.rs`: the hold state machine of
  SP7–SP14 (click, replace, in flight, restore, release, run out, refusal → text and action), the Buy
  enable rule and needs-name line, the polling schedule and back-off (SP6), the 5-second hold read and the admin-ended alert with the
  Season reload (SP10), the countdown and warning
- [X] T043 `customer-rust-app/core/src/pass_hold.rs` to pass T042
- [X] T044 `customer-rust-app/app/src/routes.rs` (`events/seasons` and `events/seasons/:id` declared
  before `events/:id`), `components/events_tabs.rs`, `pages/event_list.rs` (tabs),
  `pages/season_tickets.rs` (SP1–SP3, SL13, SL14); views over the tested `core`, checked by T049
  and the browser tests
- [X] T045 `customer-rust-app/app/src/pages/season_page.rs`, `components/season_pass_box.rs`,
  `components/pass_confirmation.rs`, the map wired to the polled Season reads (SP4–SP14, SL15, SL16)
- [X] T046 `customer-rust-app/app/src/components/get_tickets/` (presale, SP15), `pages/cart.rs`
  (`SEASON_PRESALE` message), `pages/my_tickets.rs` (SP16)
- [X] T047 [P] Parity rows: add contracts/parity-rows.md's SP1–SP16 as a section "Season tickets and
  passes (042)" and SL13–SL16 to `specs/040-rust-customer-app/contracts/parity-checklist.md` (SL2
  amended by SL13)
- [X] T048 `npm test --workspace @queuepass/customer-rust-app` (`cargo test`, `cargo llvm-cov` 80%
  floor), `cargo fmt --check`, `cargo clippy -D warnings`
- [X] T049 Compare every new page with session B's in a browser at 1280 and 375 px; fix structure
  differences in the Rust app (the React app is the reference)
- [X] T050 Session C's checkpoint: tick every new parity row (E, U, M or N/A); merge into
  `042-season-pass-purchase-impl`

## Phase 10: Integration (after A, B and C are merged)

- [X] T051 `e2e/fixtures/api.ts`: `seasonOnSale` gains optional `sport` and `team` (both `null` for
  Other), `kind: 'ga'` with `tierPrices`, and `singleSalesOpenAt`; new `holdPassSeat` and `buyPass`
  through the API (R13)
- [X] T052 `e2e/tests/042-season-pass-purchase.spec.ts`,
  `{ tag: '@customer' }`: `042 S3: a customer buys a seated pass, and one of its tickets is admitted
  at the Ticket Booth`: a 2-event Season made through the API (first event starting in 1 hour,
  sales ending at its start); on the Season page pick a seat, Buy pass disabled with the needs-name
  line, type a name, buy; Pass bought lists both events; My tickets shows the first event's card
  with "Season pass"; read its code; sign in to the Ticket Booth as a gate agent, choose the event,
  look the code up: admitted; again: already used (FR-027)
- [X] T053 [P] same file, `@customer`: `042 S1: Season tickets groups Seasons by sport
  and team, with Other last` (two Basketball teams and a Season with no sport, made through the API;
  a Season whose pass sales end a few seconds after it is put on sale is absent once they have)
- [X] T054 [P] same file, `@customer`: `042 S6: during a presale the event page offers
  no single tickets and links to the pass`
- [X] T055 `e2e/tests/040-same-layout.spec.ts` S11: create a seated Season, a general-admission
  Season and a Season whose sales have ended (through the API, its sales end a few seconds after
  it is put on sale; the test waits for it) in its set-up; add
  `/events/seasons`, `/events/seasons/{seated}`, `/events/seasons/{ga}`,
  `/events/seasons/{ended}` and `/events/seasons/{no-such-id}` to `routes`; extend the
  reload-until-same rule (`path === '/venues'`, about line 131) to `/events/seasons`; the ended Season's sales
  over before the route loop starts; add a step per width comparing the seated Season page with a
  held seat's section open, a different seat at each width, released at the end of the step (R16,
  SC-006)
- [X] T056 `quickstart.md` Automation: S1, S3 and S6 Automated with T052–T054's exact titles;
  README: the Season tickets line in the Customer app's row; tick every task in this file
- [ ] T057 Run everything: `npm run ci` locally; the e2e suite in both Customer projects three
  times; the Backend suite in several time zones (`scripts/test-tz.mjs`); walk quickstart S1–S10 in
  both apps by hand; CI green on the final head
- [X] T058 Independent review of the implementation branch (a separate session); fix its findings;
  open the implementation PR with the closing keyword for #193 in its description, naming T025 (041's `update` and `cancel`) for
  Nate's review

## Implementation notes

Decisions the implementation made where the spec left a choice, recorded as the Ground rules ask
(the implementation PR lists them too). Spec PR: #197; implementation PR: #199.

**Phase 0 and sessions**

- T003 took #188's shared and Rust-core pieces word for word (`holder-name.ts`, `holder_name.rs`,
  `theme.css` and their tests); #188's wiring of the line into `GetTickets` and `Cart` stays with
  #188, as FR-021 covers the pass box only.
- T049 was done as a file-by-file structure comparison of each Rust view with session B's React
  component (elements, classes, ids, aria, texts, order); the browser comparison at 1280 and 375 px
  is `040 S11` with T055's Season routes, run by CI. This PC can't build the app images.
- Where the React app as built differs from the parity rows, the corrections are listed under "As
  built" in `contracts/parity-rows.md` and under the SP table in 040's checklist.

**Backend (session A)**

- A pass hold counts as ended when its row is marked ended or one of its reservations ended before
  its `expiresAt` (`PASS_HOLD_ENDED_SQL`); `closeEndedPassHolds` and the sweep's due query use it,
  so leftovers of a logout racing a hold, or of an admin taking a seat off sale, are cleaned up too.
  A run-out reservation stays with `closeRunOut` (`EXPIRED`).
- Every ending of a pass hold sets `endedAt = least(expiresAt, greatest(now(), createdAt))`
  (`endPassHolds`), locking the rows in id order (the sweep with `SKIP LOCKED`): R4's rule with a
  run-out ending at its `expiresAt` whichever path finds it, logout's first step included; and
  041's `cancel` now ends an already run-out pass hold at its `expiresAt` (T025).
- `holdSeasonSeat` checks in this order: a retry of the seat already held (`200`); draft `404`;
  `SEASON_NOT_ON_SALE`; `SEASON_SALES_CLOSED` (every event cancelled before the sales end); general
  admission `400`; a seat not in the layout `400`; `PASS_LIMIT_REACHED`; then per event in start
  order `SEAT_OFF_SALE`, `SEAT_TAKEN`, `SEAT_COOLDOWN`; then each event's `TICKET_LIMIT_REACHED`.
  `SEAT_TAKEN` details carry `eventId`, `seats` and `reserved`.
- `buySeasonPass` checks the name first, before any lock or Season read (an unknown Season with a
  bad name is `400`); then the `requestId` replay (ticket type names compared ignoring case; a
  seated pass replayed with a `tierName` is `REQUEST_ID_REUSED`); draft `404`; the Season's state;
  `tierName` rules (`400` when sent for a seated Season, missing or unpriced for general admission);
  `RESERVATION_REQUIRED` (also when the hold has fewer live reservations than events not cancelled;
  `expired` when the caller's latest pass hold ended exactly at its `expiresAt`); the pass limit;
  per event (general admission `SOLD_OUT`, then the ticket limit).
- The Season map shows a level's price only while it has seats on sale (as the event map); admins
  can read a draft Season's map, as `getSeason`.
- `update` (T025) compares prices by level, or ticket type name trimmed and ignoring case, at two
  decimals; a change of only the name, sport, team, times or passes per customer keeps the holds.
  The layout case is unit-tested in `passTermsChanged` only (changing the layout moves every event).
- Accepted: between logout's first transaction and its per-event loop, a running sweep may end the
  caller's pass seats `CLOSED` without the 2-minute wait.
- The fixture's 16 events are a day apart, so a Season stays inside its 30-day slot;
  `createTestApp` takes `sweepIntervalMs` for T021's race.

**Customer apps (sessions B and C; the same in both)**

- Polling: one read at a time; stopped while hidden and read at once on visible; after a failure
  1, 2, 4, 8, then 10 s; a success returns to the normal interval. A hold read that started before
  the latest hold or release is ignored; a `404` within 2 s of the countdown's end is the run-out,
  not "the Season changed". A refusal for the HOLD limit doesn't read the map again.
- General admission reads the Season every 5 s starting 5 s after load (and stops once bought); any
  refused buy reads it again. A map `404` reads the Season again.
- Texts the rows didn't give: "The seat map is unavailable right now. Try again later.", "Loading
  the seat map…", "Your click on {seat} didn't go through. Try again.", "{seat} couldn't be held.",
  "The purchase was refused.", "Your seat couldn't be released.", "Release seat didn't go through.
  Try again."; the unknown outcome reuses the event page's box and words ("order", Check again).
- Buy pass reads "Buying…" while in flight; Release seat is disabled then; a buy in flight holds
  back the run-out until its answer, as the cart does. A new hold starts a new purchase (new
  request id).
- The Venue entry links to `/venues/{locationId}`; Pass price is left out for a Season without
  prices; price ranges use `usd` with cents; singular "1 home game", "1 event", "For 1 event".
- A presale is judged by the browser's clock against `singleSalesOpenAt`; the closed states
  (cancelled, ended, sold out) win over the presale line; a seated event in a presale opens no seat
  map or stream.
- React: `use-buy.ts` became a generic `usePurchase(post, waits)` with `useBuy` a thin wrapper.
  Rust: the pass buy is its own `PassBuy` (existing `core::buy::Buy` untouched), and the purchase
  state lives at page level (a hold is dropped without a message when the section closes).

**Integration**

- `040 S11` makes its three Seasons in its set-up (the seated one on its seated event's layout),
  waits for the ended Season's sales end (the next whole minute, as times go on a minute) before the
  route loop, and holds Row 2 Seat 2 (1280 px) or Seat 3 (375 px) in the React app, both apps
  showing it held within one hold read; its timeout went from 420 s to 600 s.
- The 042 browser tests use customer indices 13, 17 and 18 and agent index 1.
- `040 S11` also buys a pass in its set-up (My tickets' "Season pass", SP16) and opens a seated
  event in its presale (SP15); Pass bought (SL16) appears only after a buy in the page, so `042 S3`
  checks it in each Customer app rather than S11 box for box. Its timeout is 900 s.
- CI's `test` job runs close to its 30-minute limit (main's took 20–30 minutes; one run of this
  branch was cancelled at the limit while passing). The limit is a rule of specs 011 and 022,
  checked by `scripts/test`, so it is left for its own change.
- The second independent review: while a buy's outcome is unknown (or its request is in flight),
  a change of the name or ticket type starts no new purchase, and Check again sends the first
  request again as it was (body and request id), in both apps' pass box (`usePurchase`,
  `PassBuy::body`); else a changed name could buy a second general-admission pass. A retried hold
  of the seat already held is refused once the Season is off sale or its pass sales have ended (the
  Season check now comes before the retry). Its finding 2 is a follow-up issue (#200).
- The third review (of that fix): Get tickets and the cart swap their form for the unknown outcome,
  but their form stays open while the request is in flight, so in the Rust app a name changed then
  could still start a new purchase (`Buy::reset` had no guard), and the Rust cart's Check again
  rebuilt its body from the page and the seats read since (same id, another body: 409
  REQUEST_ID_REUSED). Now `Buy::reset` is ignored while confirming or unknown and `Buy::body`
  sends the first body again, as `PassBuy`; the cart uses it too, and its name stays editable. In
  both apps Get tickets' name, quantity and ticket type are disabled while a buy is confirming,
  and the pass box's name and ticket type while it is confirming or its outcome unknown. If a
  Season read drops the type sent while the outcome is unknown, the general-admission box shows
  the type left (and its total) though Check again buys the one sent; nothing is bought twice and
  Pass bought shows the price charged. Pass bought compares the
  price charged with the one shown when the buy was first sent, so Check again after another type
  was picked says no false "The price changed". A request id lost by leaving the page is older
  than 042 (#202).
- T057 stays open for its hand walk of quickstart S1–S10 in both apps: this PC can't build the
  app images for a running stack. Everything else in it is done: `npm run ci` three times, the
  Backend suite in UTC, Los Angeles and Honolulu, and the e2e suite in both Customer projects on
  CI, where S1, S3 and S6 are walked in both apps and `040 S11` compares the Season pages.
- The independent review (T058) found 11 points; all fixed except its finding 3, the logout race
  noted under Backend above, which R4's two-transaction logout (required by R2) implies.

