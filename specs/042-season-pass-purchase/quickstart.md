# Quickstart: Season Pass Purchase (Customer Side)

**Feature**: `042-season-pass-purchase` | **Spec**: [spec.md](./spec.md) | **Contract**:
[contracts/README.md](./contracts/README.md) | **UI**: [contracts/parity-rows.md](./contracts/parity-rows.md)

Walk these once 042's implementation is running. Each scenario names the user story or
requirement it proves. Do every Customer step in the **Customer app** (http://localhost:5174) and
again in the **Rust Customer app** (http://localhost:5177): they must behave the same (FR-026).

## Prerequisites

- A fresh clone, `.env` from `.env.example`, `docker compose up --build`, seed done.
- The demo reset run once (`029`), so the demo Season "Louisville Cardinals Basketball 2026–27" is
  on sale with its presale running.
- Sign in as `customer1` (see the README for the password); `admin1` for the API set-up below.
- For S3, S5, S7, S8 and S9, make Seasons through the API as an admin (`POST /seasons`, `POST
  /seasons/{id}/publish`), never through the Admin app: see 041's quickstart S1 for the body. S8
  needs 3 events, S9 a Season with `maxPassesPerCustomer` 1 and one with 16 events.

## S1. Season tickets, grouped (US1, FR-001, FR-002)

Open **Events**: Single tickets is current and the list is as before. Open **Season tickets**:
Basketball → Louisville Cardinals → "Louisville Cardinals Basketball 2026–27", "Season ticket: 3
home games at KFC Yum! Center", its price range and pass sales end. With a Season without a sport
on sale, it is listed last under Other. A Season whose sales have ended is not listed.

## S2. The Season page and its map (US2, FR-003, FR-004)

Open the demo Season: its details, the note "Single tickets for these events go on sale …", its 3
games, and the Basketball map priced at pass prices. Buy a single seat for one game? Refused during
the presale (S6). As an admin, take one seat off sale for one game: on the Season map that seat is
not open, within 5 seconds.

## S3. Buy a seated pass and scan it (US2, US3, SC-001, SC-002)

On a Season whose first event starts within the hour (sales ending at its start), click an open
seat: "Your pass" shows the seat, the pass price, "For 2 events", the countdown at 5:00, and Buy
pass disabled with "Enter the name on tickets above to buy.". Type a name: the line goes and Buy
pass is enabled. Buy: "Pass bought" lists both events with prices summing to the pass price. My
tickets shows two cards, each with "Season pass" and the Season's name. At the Ticket Booth
(http://localhost:5175, `agent1`), look up the first event's ticket code: admitted; again: already
used.

## S4. Holding: swap, release, reload, run out (US2, FR-006 to FR-010)

Click a seat, then another: the hold moves (the first seat opens for others). Reload: the same seat
and countdown. Release seat: the box empties. Hold a seat and wait 5 minutes: the run-out alert,
and clicking the same seat says it can be held again in 2 minutes. In a second browser as
`customer2`, a seat held by `customer1` is not open.

## S5. A general-admission pass (US4, FR-011)

On a general-admission Season (ticket type "General" priced), the page shows Ticket type with
"General, $…", no map. Type a name, Buy pass: one order per event, each one "General" ticket.

## S6. The presale (US5, FR-018, FR-025)

Open one of the demo Season's games: Get tickets says "Single tickets on sale from …" in Eastern
time with "Buy a season pass"; no seats or Confirm order. Through the API, `POST
/events/{id}/reservation` and `POST /events/{id}/orders` as `customer1` are `409 SEASON_PRESALE`.

## S7. Sales ended, cancelled (FR-005, R9)

Open a Season whose sales have ended by its link: "Pass sales ended …", no map. As an admin, cancel
a Season while `customer1` holds a seat on its page: Buy pass is refused and the page says "This
Season is no longer on sale.".

## S8. The hold ends whole (FR-009, SC-005)

While `customer1` holds a seat on a 3-event Season: as an admin cancel the second event: within
seconds (at most 5) the page says "Your hold ended because the Season changed. Pick a seat again." and the
seat is open on the map for all three events. Hold again, then change the Season's price as an
admin: the same. Hold again, then log out: the seat opens.

## S9. Limits and attempts (FR-014, FR-016, SC-004)

Set one event's tickets per customer to 1 and buy a single ticket for it: holding a pass seat is
refused naming that event. With `maxPassesPerCustomer` 1 and a pass bought, holding another is
refused with the limit. Holding a pass of a 16-event Season ten times in a row is never refused
for the attempt limit on the first request.

## S10. Both Customer apps match (FR-026, SC-006)

The `040 S11` browser check passes with the Season routes in its list.

## Automation

Which scenarios a browser test walks on every pull request (spec `022`), and why the rest stay
manual. `npm test` checks this table against `e2e/tests`. Until 042's implementation adds
`e2e/tests/042-season-pass-purchase.spec.ts`, every row is Manual; the implementation turns S1, S3
and S6 Automated with the browser tests' exact titles (tagged `@customer`, so they also run against
the Rust Customer app).

| Scenario | Browser test |
| --- | --- |
| S1 | Manual: until 042's implementation adds its browser test (the implementation makes it Automated) |
| S2 | Manual: off-sale changes need the Admin app; covered by the Backend `passes.map` test and the React and Rust Season page tests |
| S3 | Manual: until 042's implementation adds its browser test (the implementation makes it Automated) |
| S4 | Manual: a 5-minute wait; covered by the Backend `passes.hold` and sweep tests and the React and Rust pass box tests |
| S5 | Manual: covered by the Backend `passes.buy` general-admission test and the pass box tests |
| S6 | Manual: until 042's implementation adds its browser test (the implementation makes it Automated) |
| S7 | Manual: covered by the Backend `passes.buy` refusal tests and the Season page state tests |
| S8 | Manual: covered by the Backend `passes.lifecycle` tests |
| S9 | Manual: covered by the Backend `passes.hold`, `passes.buy` and `rate-limits.pass` tests |
| S10 | Manual: the `040 S11` test itself is the check; its route list gains the Season routes |
