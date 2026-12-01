# UI Contract: Season Pass Parity Rows

**Feature**: `042-season-pass-purchase` | Spec FR-001 to FR-005, FR-020 to FR-026 | Research R8–R10, R14

These rows are added, in the implementation PR, to
`specs/040-rust-customer-app/contracts/parity-checklist.md` as a new section **"Season tickets and
passes (042)"** (behaviour rows `SP1`–`SP16`; 040 already uses `P1`–`P11`) and new **Same layout** rows (`SL13`–`SL16`), and ticked
there as that checklist says (**E**, **U**, **M** or **N/A**). They are the UI contract both
Customer apps are built from in parallel: the React app is still the reference, and where it and
these rows disagree once built, the row is corrected in the implementation PR. Texts in quotes are
exact (`…` is U+2026, `–` in ranges U+2013, apostrophes straight); `{…}` is a value. Times are in the
venue's zone with its abbreviation (`020`, the existing `when` format). Prices use the existing
`usd` format. Source paths are the React files the plan names (research R14).

## Season tickets and passes (042)

| # | Behavior | Specs | Source |
|---|---|---|---|
| SP1 | Under the h1 "Events" on `/`, `/events` and `/events/seasons`: `<nav aria-label="Events view" class="subtabs">` with links "Single tickets" (`/events`, keeps no filters) and "Season tickets" (`/events/seasons`); the current one has `aria-current="page"` and class `subtab--active` (Single tickets on `/` and `/events`). The rest of `/events` is unchanged. The top nav's Events is current on every `/events/…` page | 042 FR-001 | `components/EventsTabs.tsx`, `pages/EventList.tsx`, `App.tsx` |
| SP2 | `/events/seasons` loads `listSeasons`, keeps those with `salesOpen`, and groups them: one `<section aria-labelledby>` per sport with an h2 of the sport's name ("Basketball", "Football", "Baseball", "Soccer", "Hockey", "Volleyball", in that order), inside it one h3 per team, A to Z (case-insensitive), then the team's Seasons in the API's order; Seasons with `sport: null` last under h2 "Other", with no team level. Empty groups are not rendered. Nothing at all: "No season tickets are on sale." Loading, unreachable: as the event list | 042 FR-002 | `pages/SeasonTickets.tsx`, `season-groups.ts` |
| SP3 | A Season card (`article.card.card--padded.season-card`, `aria-labelledby` its heading): heading link "{name}" to `/events/seasons/{id}` (h3 under Other, h4 under a team); "Season ticket: {n} home games at {venueName}" for a sport, "{n} events at {venueName}" under Other, `n` = events not cancelled, "1 home game"/"1 event" when one; a `dl`: "Pass price" "{price}" or "{min}–{max}"; "Pass sales end" "{salesEndAt}" | 042 FR-002 | `pages/SeasonTickets.tsx` |
| SP4 | `/events/seasons/:id` loads `getSeason`. `404`: "This Season is no longer on sale." and the link "All season tickets" (`/events/seasons`). Else: h1 "{name}"; an unpadded card with a `dl`: "Venue", "Team" ("{Sport} · {team}", only with a sport), "Pass sales end", "Pass price" (as SP3); then, when `singleSalesOpenAt` is in the future, the note "Single tickets for these events go on sale {time}."; h2 "Events" and a list (`ul aria-label="Events in this Season"`) of each event: its name linked to `/events/{id}`, " · {startsAt}", and " · Cancelled" when cancelled; then the purchase section (SP5–SP13) or its state line; then the link "All season tickets" | 042 FR-003, FR-005, R9 | `pages/SeasonPage.tsx` |
| SP5 | The purchase section `<section class="card card--padded" aria-labelledby="buy-pass-heading">`, h2 "Buy a season pass". When `salesOpen` is false: only "Pass sales ended {salesEndAt}." When every event is cancelled: only "Every event of this Season has been cancelled." (this line wins when sales have also ended) Seated: the line "Choose one seat. You get it at every event of this Season." then the venue map (SP6) and the Your pass box (SP8). General admission: SP11 | 042 FR-003, FR-005, R9, R10 | `pages/SeasonPage.tsx` |
| SP6 | The map is the `038` venue map (overview, sections, Sections list, legend, pan and zoom, keyboard) fed by `getSeasonVenueMap` and `getSeasonVenueMapSection` with prices as pass prices; no stream. The open section is read again every 1 s and the overview every 5 s while the document is visible (stopped on hidden, read at once on visible), backing off after a failed read (1 s doubling to 10 s), and at once after each hold, release, refusal and run-out. The caller's held seat is drawn in the map's existing `mine` state ("held by you" in its accessible name, "Your seats" in the legend), matched by section name, row and seat | 042 FR-004, R8 | `use-season-map.ts`, `pages/SeasonPage.tsx` |
| SP7 | Clicking an open seat sends `holdSeasonSeat` with it (one request at a time; a click while one is in flight is ignored). Clicking another open seat while holding one sends `holdSeasonSeat` again (a replacement). Clicking the held seat does nothing (the Backend would return the hold unchanged). Seats not open can't be chosen, as in `038` | 042 FR-006, FR-007 | `use-pass-hold.ts` |
| SP8 | Your pass box (`section aria-labelledby="your-pass-heading"`, h3 "Your pass"), shown while a pass hold is live: "{seatWithPrice(seat, levelName, price)}" (F6's format), "For {n} events", the countdown (`HoldCountdown`, its 1-minute warning "1 minute left to buy your pass."), Name on tickets (`HolderNameField`, the same markup and rules as the cart's inline field), the actions row [Buy pass, Release seat], then the needs-name line (SP9) and the BUY wait. Without a hold: "No seat held yet." | 042 FR-020 | `components/SeasonPassBox.tsx` |
| SP9 | Buy pass is `disabled` until the name is valid (`017`'s rule) and while a buy is in flight. While the name is the only blocker and no BUY wait shows: the `.note` "Enter the name on tickets above to buy." with id `pass-needs-name`, and Buy pass has `aria-describedby="pass-needs-name"` (#182/PR #188's rule and text) | 042 FR-021 | `components/SeasonPassBox.tsx`, `packages/shared/src/holder-name.ts` |
| SP10 | On load, on visible, and with every overview read (every 5 s) `getMyPassHold`: `200` restores the box with `secondsLeft` as the countdown's start; `404` shows none, and if the box showed a hold with time left, the alert of SP14 for `expired: false` shows and the Season is read again (`getSeason`, so changed prices and events show). Release seat sends `releaseSeasonSeat`, then the box empties and the map refreshes. At 0 the box empties and the alert "Your hold ran out, so the seat was released. You can hold it again in 2 minutes, or pick another seat now." shows until the next hold | 042 FR-010, FR-020 | `use-pass-hold.ts` |
| SP11 | General admission: fieldset legend "Ticket type", one radio per `prices` entry, label "{tierName}, {price}", the first checked when there is only one, none otherwise; Name on tickets; "Total: {price} for {n} events"; Buy pass (disabled until a type is chosen and the name is valid; the needs-name line as SP9 when the name is the only blocker). The Season is read again (`getSeason`) every 5 s while visible, so the prices shown stay current | 042 FR-011, R10 | `components/SeasonPassBox.tsx` |
| SP12 | Buy pass sends `buySeasonPass` `{holderName, tierName?, requestId}` with one `requestId` per confirmation, retried on no answer as `use-buy.ts` retries Confirm order; when the outcome stays unknown, the existing unknown-outcome box with "Check My tickets" | 042 FR-013, `006` | `use-buy.ts` (reused), `components/SeasonPassBox.tsx` |
| SP13 | Success (`200` or `201`): the section is replaced by `<section aria-label="Pass bought">` h2 "Pass bought": "{Season name}", the seat (F6) or "Ticket type: {tierName}", "Name on tickets: {holderName}", "Total: {totalPrice}" (followed by "The price changed to {totalPrice} before your purchase." when it differs from the price shown at Buy), a list (`ul aria-label="Tickets in this pass"`) of "{event name} · {startsAt} · {ticket price}" per order, and the link "Go to My tickets" | 042 FR-023 | `components/PassConfirmation.tsx` |
| SP14 | Refusals of hold or buy: the Backend's message in `p.banner.banner--error[role=alert]` above the Your pass box; then the map refreshes. `409 SEASON_NOT_ON_SALE` and `404`: the page reloads the Season (SP4's 404 text). `409 SEASON_SALES_CLOSED`: the page reloads the Season (SP5's ended line). `409 RESERVATION_REQUIRED`: the box empties; with `expired` the SP10 run-out alert, else "Your hold ended because the Season changed. Pick a seat again." and the Season is read again (`getSeason`) `429`: the HOLD wait above the map or the BUY wait in the box, as the event page shows them (`026`) | 042 FR-022, R9 | `components/SeasonPassBox.tsx`, `use-pass-hold.ts` |
| SP15 | Event page Get tickets, while the event's `singleSalesOpenAt` is in the future: the h2 and "From" price as now, then "Single tickets on sale from {singleSalesOpenAt}." and, when `season` is set, the link "Buy a season pass" to `/events/seasons/{season.id}`; no seat map, quantity, ticket type or Confirm order. A `409 SEASON_PRESALE` from any purchase (event page or cart) shows its message as other `409`s do there | 042 FR-018, FR-025 | `components/GetTickets.tsx`, `pages/Cart.tsx` |
| SP16 | My tickets: an order with `seasonPass` shows, in its `dl` before "Name on tickets", `dt` "Season pass" and `dd` "{seasonPass.seasonName}". Nothing else on the card, the printable ticket or the entry code changes | 042 FR-024 | `pages/MyTickets.tsx` |

## Same layout (additions)

| # | Screen | Top to bottom | Source |
|---|---|---|---|
| SL13 | `/`, `/events` (amends SL2) | h1 Events; the sub-tab nav (two links side by side, the current one underlined in the accent color, wrapping on a phone); then SL2's filters card and list | `EventList.tsx`, `EventsTabs.tsx`, `styles.css` |
| SL14 | `/events/seasons` | h1 Events; the sub-tab nav; per sport: h2, per team h3 then the card grid of Season cards (SP3), the Other group last; or the empty text | `SeasonTickets.tsx`, `styles.css` |
| SL15 | `/events/seasons/:id` | h1; the unpadded card with the `dl`; the presale note; h2 Events and its list; the purchase card: h2, the line, the map layout as SL7's [legend and toolbar spanning both columns; the SVG left, the Sections list right], the Your pass box under it (or the GA fieldset, Name on tickets, Total, actions); "All season tickets". Not found: the text and the link alone | `SeasonPage.tsx`, `SeasonPassBox.tsx` |
| SL16 | Pass bought | In place of the purchase card: the section with h2, the facts, the tickets list, the link | `PassConfirmation.tsx` |

## As built (implementation PR)

As this file says, where the React app as built and the rows differ, the rows are corrected in
the implementation PR. These notes are those corrections, copied word for word into 040's
checklist under its SP table; both Customer apps do this.

- SP2: each sport's `section` is labelled by its h2 `#sport-{SPORT}` (`#sport-OTHER`); a team's h3
  and card grid sit in a `div`; the cards are `ul.card-grid > li`. SP3: the heading has class
  `season-card__title` and its link `tap`; the `dl` is `season-card__facts`; "Pass price" is left
  out for a Season without prices.
- SP4: Loading is `p.loading` "Loading…"; the Venue entry links to `/venues/{locationId}`; the
  presale note is a `p.note`. SP5: the ended and every-event-cancelled lines are `p.note`s, with
  SP14's alert line above them.
- SP6: a refusal for the limit (HOLD wait) does not read the map again.
- SP8: the box is `section.note.reservation` (as Your seats); "For 1 event" when one; the actions
  row is `div.form__actions`; Release seat is disabled while a buy is in flight. SP11: the Total line
  shows once a ticket type is chosen ("for 1 event" when one).
- SP10, SP14: one alert line (`p.banner.banner--error[role=alert]`), kept by the page: a refusal's
  message, the run-out alert or the Season-changed alert, each replacing the last; a click on a
  seat or Release seat clears it. A buy in flight (or with an unknown outcome) decides the hold's
  end itself: the run-out and a hold read finding it gone wait for it. Without the envelope:
  "{seat} couldn't be held.", "The purchase was refused.", "Your seat couldn't be released."; no
  answer to Release seat: "Release seat didn't go through. Try again." and the hold read again.
  General admission: the alert line sits above the Ticket type fieldset, and any refusal reads the
  Season again. Seated order: the live region for refusals for the limit, the line, the HOLD wait,
  the map, the alert line, the Your pass box.
- SP12: the unknown outcome is the event page's box ("We couldn't confirm whether your order went
  through." … Check again), inside the Your pass box (or under the general-admission total) in
  place of the actions row; a new hold is a new purchase (new request id).
- SP13: the section is `section.card.card--padded[aria-label="Pass bought"]`; the seat line is
  `seatWithPrice(seat, levelName)` without a price; each ticket line uses the ticket's price, and an
  event missing from the Season read reads "Event · {price}".
- SP15: a seated event in a presale opens no seat map (the panel is the general-admission one,
  showing the presale text in place of its form).
