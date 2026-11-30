# Implementation Plan: Season Pass Purchase (Customer Side)

**Branch**: `042-season-pass-purchase-spec` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md) |
**Issue**: [#193](https://github.com/Trughouse-Holdings/QueuePass/issues/193)

**Input**: Feature specification from `specs/042-season-pass-purchase/spec.md`; issue #193 and
Mahdi's decisions there (2026-11-30); spec 041 and its merged code; the independent review of 041
(2026-11-30).

## Summary

- **Backend** (research R1–R7, R12): a `seasons/passes/` part of the `seasons` module serving 041's
  seven planned operations: the Season seat map (a seat open only if open at every event), the pass
  hold (Season `FOR SHARE`, every event `FOR UPDATE` in id order, all or nothing, one HOLD attempt,
  replace in one step), the pass purchase (one transaction: pass, one order and ticket per event,
  the split in exact cents, `016` and `maxPassesPerCustomer`, idempotent by `requestId`, one BUY
  attempt), my pass hold, release, my passes. The single-ticket paths learn about pass
  reservations (041 R7's list) and the presale refusal (`409 SEASON_PRESALE`). A pass hold ends
  whole on event cancel, logout, the sweep and a Season edit (R4, R7).
- **Customer app (React)** (R8–R10, R14): the Events sub-tabs, the Season tickets list grouped by
  sport and team with Other last, the Season page with the polled seat map, the Your pass box
  (countdown, name, Buy pass disabled with the #182 line), general admission by ticket type name,
  the Pass bought confirmation, the presale notice on event pages, the Season pass entry in My
  tickets.
- **Rust Customer app** (R14): the same, item by item (contracts/parity-rows.md), in the same
  implementation PR.
- **Browser tests** (R16): buy a pass and admit one of its tickets at the Ticket Booth, the
  grouping, the presale notice; all `@customer`; `040 S11` gains the Season routes.
- **Contract 2.2.1** (R11, this PR): descriptions and three details of planned operations, exact patch
  committed; **Nate reviews**.
- **Constitution 3.12.2** (R17, this PR): roadmap row 042 restated with Mahdi's decisions.

## Technical Context

**Language/Version**: TypeScript 5.7 (strict), Node.js 22 LTS; NestJS 11, Prisma 6 (Backend);
React 19, Vite 6 (Customer app); Rust stable with Leptos 0.8 (Rust Customer app, `040`).

**Primary Dependencies**: none new.

**Storage**: PostgreSQL 17. No schema change: 041's tables (data-model.md).

**Testing**: Jest with a real PostgreSQL per run (Testcontainers) for the Backend; Vitest and
Testing Library for the Customer app; `cargo test` / `cargo llvm-cov` (80% lines) for the Rust
core; Playwright (`022`), every `@customer` test also run against the Rust Customer app.

**Target Platform**: Docker Compose locally; GitHub Actions CI.

**Project Type**: web application (Backend + several front ends, one repository).

**Performance Goals**: a 16-event pass hold or purchase commits in under 1 second without
contention; a Season section read (300 seats × 16 events) under 50 ms and the overview (the demo
layout × 3 events) under 200 ms on CI's database (R8; the implementer records both).

**Constraints**: React and Rust Customer pages match box for box (`040 S11`, 1280 and 375 px);
every refusal shown in words; times in the venue's zone (`020`); 041's files touched only where
R2, R4, R7 and R13 say (`seasons.service.ts` `update` and `cancel`'s ordered pass-hold lock,
`seasons.module.ts`, `season-fixtures.ts`, `seasons.constraints.e2e-spec.ts`; nothing in the Admin
apps); deadlock-free lock order (R2).

**Scale/Scope**: 7 operations served, 7 changed in behaviour (contracts/README.md); 2 Customer apps × (sub-tabs, Season
tickets, Season page, presale notice, My tickets entry); 3 browser tests and S11 routes.

## Constitution Check

*Gate: before Phase 0 and again after Phase 1.*

| Principle / rule | Status | How |
|---|---|---|
| I. API only, contract first | ✅ | Every operation was declared by 041 (2.2.0); this PR makes their descriptions exact (2.2.1) with the patch committed (`contracts/openapi-2.2.1.diff`) before any code. Both Customer apps call the API only, with generated types. |
| II. One command, reproducible | ✅ | No new service, variable or migration. |
| III. Two PRs, reviews, citations | ✅ | This spec PR (`042-season-pass-purchase-spec`) and `042-season-pass-purchase-impl`, one independent review each, a fresh implementer; commits cite `042` and `#193`; the issue-closing keyword for #193 only in the implementation PR's description. |
| IV. Server-authoritative, database-guaranteed | ✅ | All or nothing in one transaction; no seat sold or held twice (041's unique indexes); sums and counts under event row locks in one order (R2, R6). Client checks (name, Buy disabled) are previews. |
| V. Sign-in, least privilege | ✅ | Pass writes `customer` only; map reads any signed-in role; `listMyPasses` and `getMyPassHold` read only the token's subject; route coverage checks roles. |
| VI. Test-first, real database, 80% | ✅ | Every task group starts with failing tests (tasks.md): Backend integration on a real database, React and Rust unit tests, browser tests. |
| VII. One shared look | ✅ | Existing theme and `038` map component; the Rust app loads the React app's styles (`040`). |
| VIII. YAGNI | ✅ | No Season stream (R8), no pass card, no cart line, no search on Season tickets, no new schema. |
| Roadmap | ✅ | Row `042` reserved by 041 (3.12.1), restated here (3.12.2). |
| Shared-surface approval | ⚠️ | `constitution.md`, `openapi.yaml`, `packages/shared/` change in this PR: every team member approves it. |

**Result**: passes. **Re-check after Phase 1**: unchanged; the design adds no rule an
application-only check carries under concurrency without a lock (R2, R6).

## Project Structure

### Documentation (this feature)

```text
specs/042-season-pass-purchase/
├── spec.md
├── plan.md                      # this file
├── research.md                  # R1–R17
├── data-model.md                # how 042 writes 041's tables; rules under locks
├── quickstart.md                # S1–S10 and the Automation table
├── contracts/README.md          # 2.2.0 → 2.2.1: what is served, what changed
├── contracts/openapi-2.2.1.diff # the exact contract patch (applied in this PR)
├── contracts/parity-rows.md     # SP1–SP16, SL13–SL16 for 040's checklist
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
backend/
├── src/seasons/passes/                          # impl, session A: controller(s), services, pass-lock.ts, pass-rules.ts, DTOs (R1)
├── src/seasons/seasons.module.ts                # impl A: registers the pass controllers and services
├── src/seasons/seasons.service.ts               # impl A: update ends live pass holds (R7; Nate reviews)
├── src/reservations/holds.ts                    # impl A: closeEndedPassHolds; liveHolds gains passHoldId (R3, R4)
├── src/reservations/reservations.service.ts     # impl A: single-only paths, presale, logout (R3, R4)
├── src/reservations/hold-sweeper.ts             # impl A: leftovers and run-out pass holds (R4)
├── src/orders/orders.service.ts                 # impl A: presale, pass-held seats taken (R3)
├── src/events/events.service.ts                 # impl A: cancel ends whole pass holds (R4)
├── src/seating/seat-levels.ts                   # impl A: Season seat states over N events (R8)
└── test/
    ├── setup/season-fixtures.ts                 # impl A: levels, events, passHoldFor, decimal split (R12, R13)
    ├── unit/pass-rules.spec.ts                  # impl A
    └── integration/passes*.e2e-spec.ts, presale.e2e-spec.ts, rate-limits.pass.e2e-spec.ts  # impl A
contracts/openapi.yaml                           # spec PR: 2.2.1; impl A removes the '042' markers
packages/shared/src/api-schema.ts                # spec PR: regenerated; impl A regenerates after markers
packages/shared/src/holder-name.ts, web/theme.css  # impl Phase 0, before the sessions (#188's pieces, R15)
customer-app/src/                                # impl B
├── App.tsx                                      # routes /events/seasons, /events/seasons/:id
├── components/EventsTabs.tsx, SeasonPassBox.tsx, PassConfirmation.tsx, GetTickets.tsx (presale)
├── pages/SeasonTickets.tsx, SeasonPage.tsx, EventList.tsx (tabs), MyTickets.tsx (Season pass), Cart.tsx (presale message)
├── season-groups.ts, use-pass-hold.ts, use-season-map.ts
└── styles.css                                   # .subtabs, .season-card
customer-app/test/                               # impl B: season-tickets, season-page, pass-box, presale, my-tickets
customer-rust-app/                               # impl C
├── core/src/seasons.rs, pass_hold.rs, api/ (ops), holder_name.rs (Phase 0)
├── core/tests/seasons.rs, pass_hold.rs
└── app/src/routes.rs, pages/season_tickets.rs, season_page.rs, pages/event_list.rs, my_tickets.rs,
    components/events_tabs.rs, season_pass_box.rs, pass_confirmation.rs, get_tickets/ (presale)
e2e/                                             # impl, integration step (after A, B, C)
├── fixtures/api.ts                              # seasonOnSale options; holdPassSeat, buyPass (R13)
├── tests/042-season-pass-purchase.spec.ts       # S1, S3, S6 (@customer)
└── tests/040-same-layout.spec.ts                # S11 routes (R16)
specs/040-rust-customer-app/contracts/parity-checklist.md  # impl C: SP1–SP16, SL13–SL16 added and ticked
specs/042-season-pass-purchase/quickstart.md, tasks.md     # impl: Automation rows, ticks
.specify/memory/constitution.md, README.md                 # spec PR: 3.12.2
```

**Structure Decision**: the existing web-application layout. Three implementer sessions work in
parallel on disjoint folders (tasks.md "Parallel sessions"): **A** Backend (`backend/`,
`contracts/`, `packages/shared/src/api-schema.ts`), **B** React (`customer-app/`, and
`packages/shared/src/holder-name.ts` only if #188 isn't merged), **C** Rust (`customer-rust-app/`,
040's parity checklist). The integration step (`e2e/`, quickstart, README) runs after all three
merge into the implementation branch. B and C build against the contract (2.2.1, already
regenerated) and the parity rows, not against A's code; they run against A's Backend once it lands.

## Complexity Tracking

| Violation | Why needed | Simpler alternative rejected because |
|---|---|---|
| 042 edits two functions in 041's `seasons.service.ts` (`update` ends live pass holds; `cancel` locks pass holds in id order) and one sentence of 041's `updateSeason` contract text | The 041 review found a pass hold can outlive a price or event change (R7); the review of this spec found unordered multi-row pass-hold updates could deadlock (R2) | Refusing the buy on a price change needs a new error code and still strands the customer's hold; leaving it lets a customer pay a withdrawn price |
