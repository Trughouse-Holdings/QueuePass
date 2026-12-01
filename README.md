# QueuePass

Venue and event management with sign-in for every user and guaranteed conflict-free scheduling.

Built from the specifications in [`specs/`](specs/) under the project constitution at
[`.specify/memory/constitution.md`](.specify/memory/constitution.md) (v3.12.2).

---

## Status

Features `001` through `008` and `012` through `018` are built and verified. `019` is built and
reviewed; part of its running-system walk is still to do. `040` (the Rust Customer app) is built
with its browser tests passing locally; its implementation PR (#177) is in review. `020` is built, reviewed, and walked
on the running system (path B; the image checks wait for a machine where images build). `011` is built; its first runs on
GitHub and its running-system walk are pending. `021` is built, reviewed, and walked in the
browser. `022` is built and reviewed: browser tests walk the main journey of ten features on
every pull request, green on GitHub. `023` is built and reviewed; its running-system walk is
pending. `024` is built, reviewed, and walked on the running system. `025` and `026` are
built, reviewed, and walked on the running system (path B; their browser tests run in CI). `027`
is built, reviewed, and walked in the browser (with Constitution 3.8.0 for its header and its pulse).
`028` is built and reviewed (code review rounds 1 and 2); its walk on the running system (T032) and
its browser tests in CI (T033) are still to do. `031` is built and reviewed (code review round 1); its walk on
the running system and its browser test in CI are still to do. `033` is built and reviewed (code
review rounds 1 to 3); its walk on the running system and its browser tests in CI are still to do.
`038` is built (seat maps; its independent review, its walk on the running system, and its browser
tests in CI are still to do). `039` is built (the layout editor), reviewed and walked; its browser tests in CI are still to
do. `041` (Season setup, the admin side of season passes, #192) is built and verified by its
tests in both Admin apps; its independent review, its walk on the running system, and its browser
tests in CI are still to do. `042` (buying a season pass, #193) builds on it: built in both
Customer apps and verified by its tests; its implementation PR is open for review.

| Spec                                                                         | What it delivers                                                                                                                                                                                                                                                                                                                                              | Spec             | Plan and tasks      | Code                            |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------- | ------------------------------- |
| [`001-bare-bones-system`](specs/001-bare-bones-system/spec.md)               | All six services; Keycloak sign-in, JWT validation, role checks; login, hello-world, and logout in all three front ends                                                                                                                                                                                                                                       | Draft            | Done (64/64 tasks)  | **Built and verified**          |
| [`002-admin-venues-events`](specs/002-admin-venues-events/spec.md)           | Venue and event API with the 60-minute rule; Admin app create, read, update, delete                                                                                                                                                                                                                                                                           | Draft (revised)  | Done (32/32 tasks)  | **Built and verified**          |
| [`003-customer-venues-events`](specs/003-customer-venues-events/spec.md)     | Customer app shows all venues and events                                                                                                                                                                                                                                                                                                                      | Ready for review | Done (23/23 tasks)  | **Built and verified**          |
| [`004-admin-tiers-search`](specs/004-admin-tiers-search/spec.md)             | Ticket tiers per event; Admin search for events and venues                                                                                                                                                                                                                                                                                                    | Ready for review | Done (23/23 tasks)  | **Built and verified**          |
| [`005-admin-orders-reporting`](specs/005-admin-orders-reporting/spec.md)     | Orders and tickets; Admin sales dashboard, attendee lists, safe cancellation                                                                                                                                                                                                                                                                                  | Ready for review | Done (25/25 tasks)  | **Built and verified**          |
| [`006-customer-ticket-purchase`](specs/006-customer-ticket-purchase/spec.md) | Customers get tickets and see them on My tickets; sales close when an event ends (`034`)                                                                                                                                                                                                                                                                      | Draft            | Done (29/29 tasks)  | **Built and verified**          |
| [`007-seat-selection`](specs/007-seat-selection/spec.md)                     | Venue seating layouts; reserved seating per event with sections mapped to tiers; customers choose seats; no seat sold twice                                                                                                                                                                                                                                   | Draft            | Done (30/30 tasks)  | **Built and verified**          |
| [`008-customer-event-search`](specs/008-customer-event-search/spec.md)       | Customer event search and filters; the Customer app usable on a phone (cards, contrast, keyboard) in the Admin app's look                                                                                                                                                                                                                                     | Draft            | Done (19/19 tasks)  | **Built and verified**          |
| [`010-test-coverage`](specs/010-test-coverage/spec.md)                       | Each workspace's own test run fails below 80% line coverage, so `npm test` and the pull request check do too; the seed is tested without Keycloak against a recording fake                                                                                                                                                                                    | Draft            | Done (16/18 tasks)  | **Built and reviewed**          |
| [`011-ci-test-runs`](specs/011-ci-test-runs/spec.md)                         | Every pull request and push to `main` runs formatting, lint, build, and all tests in GitHub Actions, showing each workspace's coverage; `npm run ci` runs the same steps locally                                                                                                                                                                              | Draft            | Done (32/34 tasks)  | **Built (walk pending)**        |
| [`012-shared-theme`](specs/012-shared-theme/spec.md)                         | One shared theme in `packages/shared/` for the Admin and Customer apps; a test fails when an app defines its own look                                                                                                                                                                                                                                         | Draft            | Done (29/30 tasks)  | **Built and verified**          |
| [`013-venue-address-validation`](specs/013-venue-address-validation/spec.md) | Venue addresses as street, city, state, and ZIP, checked by the US Census Geocoder, then OpenStreetMap (#25), saved not verified when the service can't confirm it (`024`); addresses open Google Maps                                                                                                                                                        | Draft            | Done (53/54 tasks)  | **Built and verified**          |
| [`014-event-images`](specs/014-event-images/spec.md)                         | Up to 5 images per event, added, ordered, and removed in the Admin event form; a rotating gallery on Customer event cards and on the event page of both apps, with full screen                                                                                                                                                                                | Draft            | Done (56/57 tasks)  | **Built and verified**          |
| [`015-seat-holds`](specs/015-seat-holds/spec.md)                             | Customers reserve picked seats for 5 minutes, then confirm; no seat reserved twice; reserved and sold seats shown live in both apps                                                                                                                                                                                                                           | Draft            | Done (50 tasks)     | **Built and verified**          |
| [`016-per-user-ticket-limit`](specs/016-per-user-ticket-limit/spec.md)       | An optional per-customer ticket limit on each event, held under concurrent orders; shown to admins and customers                                                                                                                                                                                                                                              | Draft            | Done (36 tasks)     | **Built and verified**          |
| [`017-gate-check-in`](specs/017-gate-check-in/spec.md)                       | Every new ticket carries the buyer's name; customers print a QR per ticket; gate agents scan or type a code, check an ID against the name, and admit each ticket exactly once                                                                                                                                                                                 | Draft            | Done (50 tasks)     | **Built and verified**          |
| [`018-rotating-qr-codes`](specs/018-rotating-qr-codes/spec.md)               | Customers show a live QR code per ticket that changes every 30 seconds and needs no ID check at the gate; a copy expires within 35 seconds; printed and typed codes keep the ID check                                                                                                                                                                         | Draft            | Done (41 tasks)     | **Built and verified**          |
| [`019-add-to-calendar`](specs/019-add-to-calendar/spec.md)                   | From My tickets, customers add an event they hold tickets for to Apple Calendar or Outlook (a calendar file) or Google Calendar, as a one-time copy; offered only while the event is ahead or under way                                                                                                                                                       | Draft            | Done (22/25 tasks)  | **Built (walk partly done)**    |
| [`020-venue-time-zones`](specs/020-venue-time-zones/spec.md)                 | Every venue has a time zone, chosen by an admin in the Admin app (`024`), worked out from the address for other callers; every app shows and takes event times in the venue's local time with the zone's abbreviation (7:00 PM EDT), whatever the viewer's device zone                                                                                        | Draft            | Done (58 tasks)     | **Built and verified**          |
| [`021-sign-in-screens`](specs/021-sign-in-screens/spec.md)                   | Each app's sign-in screen names the app in its tab title and heading, says who it is for, and has its own accent (indigo, teal, amber), in the shared theme's look; the Customer app is now QueuePass Tickets                                                                                                                                                 | Draft            | Done (33/33 tasks)  | **Built and verified**          |
| [`022-quickstart-browser-tests`](specs/022-quickstart-browser-tests/spec.md) | Playwright browser tests sign in on Keycloak and walk the main journey of ten features against a fresh Compose stack in the `e2e` check; every quickstart marks each scenario Automated or Manual                                                                                                                                                             | Draft            | Done (34/36 tasks)  | **Built and reviewed**          |
| [`023-report-exports`](specs/023-report-exports/spec.md)                     | Admins download an event's attendee list and the sales report as CSV, Excel (XLSX), or PDF, with the screen's figures and the time they were made                                                                                                                                                                                                             | Draft            | Done (25/28 tasks)  | **Built (walk pending)**        |
| [`024-venue-form-simplify`](specs/024-venue-form-simplify/spec.md)           | The Admin venue form: the admin picks the time zone; an address is saved in one step, marked not verified when the address service can't confirm it, even when it's down; section lines read Rows × Seats per row with their seats                                                                                                                            | Draft            | Done (32/32 tasks)  | **Built and verified**          |
| [`025-doors-open`](specs/025-doors-open/spec.md)                             | Every event has a doors-open time, set by admins (1 hour before the start by default, up to 6 hours before); customers and admins see it; check-in opens 1 hour before doors, and the Ticket Booth greys out events not open yet                                                                                                                              | Draft            | Done (39/41 tasks)  | **Built and walked**            |
| [`026-purchase-rate-limits`](specs/026-purchase-rate-limits/spec.md)         | Each customer account may try to buy, and separately to hold seats, at most 10 times a minute and 3 times in any 5 seconds; over a limit, the Customer app counts down until they can try again                                                                                                                                                               | Draft            | Done (25/26 tasks)  | **Built (walk partly done)**    |
| [`027-sign-in-background`](specs/027-sign-in-background/spec.md)             | Keycloak's stone background on every sign-in page, the lines between the stones in each app's accent; "QUEUEPASS" above Keycloak's card, readable at every size in light and dark                                                                                                                                                                             | Draft            | Done (53/54 tasks)  | **Built and walked**            |
| [`028-app-realms`](specs/028-app-realms/spec.md)                             | Each app has its own Keycloak sign-in, so three different users can use the three apps in one browser window and logging out of one leaves the others signed in; existing accounts and their orders carry over                                                                                                                                                | Draft            | Done (34/37 tasks)  | **Built**                       |
| [`029-demo-checkpoint`](specs/029-demo-checkpoint/spec.md)                   | One command resets a local database to the demo state (events on sale, one open at the Ticket Booth, one over), the same every time, in seconds; refused unless explicitly allowed on a local database; Keycloak accounts untouched                                                                                                                           | Draft            | Done (19/22 tasks)  | **Built, reviewed, and walked** |
| [`030-hide-past-events`](specs/030-hide-past-events/spec.md)                 | Events that have ended leave every event list in the Customer and Admin apps; admins turn on Show past events to see them, marked Ended; customers keep past tickets under Past on My tickets, and a past event's page says it has ended                                                                                                                      | Draft            | Done (21/25 tasks)  | **Built**                       |
| [`031-atomic-event-create`](specs/031-atomic-event-create/spec.md)           | Scheduling an event saves it with its ticket types and seating in one step, or saves nothing; a refusal shows beside the ticket type or section at fault, and the form keeps everything typed; pictures still upload afterwards                                                                                                                               | Draft            | Done (19/23 tasks)  | **Built and reviewed**          |
| [`032-drop-check-ins`](specs/032-drop-check-ins/spec.md)                     | One week after an event ends, who checked in and when is removed from its tickets; the event keeps its checked-in count, so its report reads the same; the Admin app says when the details were removed                                                                                                                                                       | Draft            | Done (19/21 tasks)  | **Built and reviewed**          |
| [`033-seat-hold-cart`](specs/033-seat-hold-cart/spec.md)                     | Clicking a seat holds it and clicking it again lets it go; a prominent 5-minute countdown starts with the first seat; Add to cart, then buy each event's seats from the Cart before the countdown ends; general admission unchanged                                                                                                                           | Draft            | Done (26/29 tasks)  | **Built and reviewed**          |
| [`034-sell-until-end`](specs/034-sell-until-end/spec.md)                     | Tickets are on sale until an event ends, not when it starts; from the start to the end the Get tickets panel says it has already started and until when tickets are on sale; after the end, "Sales closed: this event has ended."                                                                                                                             | Draft            | Done (21/25 tasks)  | **Built**                       |
| [`035-event-form-flow`](specs/035-event-form-flow/spec.md)                   | The Admin event form in three sections; errors appear beside the field as they happen; a live seat total names what is left; submit never sends a known problem; a server refusal focuses the field at fault; an edit of the event, its types, and its seating is all or nothing                                                                              | Draft            | Done (21/22 tasks)  | **Built (review pending)**      |
| [`036-event-form-times`](specs/036-event-form-times/spec.md)                 | The Admin event form: doors open as time before the start or as a date and a time, one mode at a time; Starts and Ends use a date control and a time control in every browser                                                                                                                                                                                 | Draft            | Done (16/18 tasks)  | **Built (review pending)**      |
| [`038-seat-maps`](specs/038-seat-maps/spec.md)                               | Several layouts per venue with price levels by section, row or seat; an event's price per level and seats off sale; the customer's venue map with a price filter and a zoom into a section; the KFC Yum! Center in the demo data (#165)                                                                                                                       | Draft            | Done (60/63 tasks)  | **Built (review pending)**      |
| [`039-layout-editor`](specs/039-layout-editor/spec.md)                       | The Admin app's layout editor: sections generated from rows and seats, straight or curved, dragged and turned into place; price levels painted on sections, rows and seats; Undo and Redo; a keyboard path; unsold layouts edited keeping events' prices                                                                                                      | Draft            | Done (62/63 tasks)  | **Built and walked**            |
| [`040-rust-customer-app`](specs/040-rust-customer-app/spec.md)               | The Customer app again, in Rust and red, beside the React one on port 5177, signing in to the same Customer realm through its own client, so the customers, orders, tickets, and seat holds are the same                                                                                                                                                      | Draft            | Done (see tasks.md) | **Built (impl PR #177 open)**   |
| [`041-season-setup`](specs/041-season-setup/spec.md)                         | Admins group upcoming events at one venue and layout into a Season, price a pass per level (or ticket type name), set when pass sales end and an optional presale, put it on sale, edit or cancel it (refunding every pass); events in a Season are locked; reports and exports show pass sales; both Admin apps                                              | Draft            | Done (see tasks.md) | **Built (review pending)**      |
| [`042-season-pass-purchase`](specs/042-season-pass-purchase/spec.md)         | Customers find Seasons under Events → Season tickets (grouped by sport and team, Other last), open a Season page, hold one seat at every event under one countdown (or pick a ticket type), and buy a pass as one order per event; pass tickets show "Season pass" in My tickets and scan as usual; the presale holds single tickets back; both Customer apps | Draft            | Done (58/58 tasks)  | **Built (impl PR #199 open)**   |

**Today** all three front ends sign in through Keycloak and log out,
and the Backend refuses any request without a valid token and the right role. Each app has its
own sign-in, in its own Keycloak realm (`028`): three different users can use the three apps in
one browser window, logging out of one leaves the others signed in, and another app's account is
refused on an app's sign-in page. On a system made before `028`, the old shared realm becomes the
Customer app's, so customers keep their orders and tickets. Every sign-in page
shows Keycloak's grey stones with the lines between them in the app's own color, "QUEUEPASS" above,
and the form on Keycloak's card; the lines pulse and glow, with a pause button (`027`). In the
Admin app, admins list, view, create, edit, and delete venues and events. Deleting asks for confirmation first,
and a venue that still has events is refused with a count of what blocks it. In the Customer app,
customers find events by name, venue, and dates, browse them as cards on any screen, and see
every venue with what is on there; get tickets
for an event, in a tier or at its base price, and see their codes; choose their exact seats at
events with reserved seating on a map of the venue, filtered by price and zoomed into a section,
holding them for 5 minutes while they buy, and see seats others hold or buy change live; and find
every order they placed on **My tickets**. Admins give venues several seating layouts, each with
price levels, schedule a seated event with a price per level and seats off sale, and watch each
seated event's seats on the same map (`038`). Admins can cap how many tickets one
customer may hold for an event; customers see how many more they can get, and the Backend refuses
an order over the cap, even when two arrive at once. A venue's address is checked by
the US Census Geocoder when it is saved, then, if the Census doesn't confirm it, against
OpenStreetMap by street and by the venue's name (#25), in one press: an address neither confirms,
or cannot be asked about, is saved as typed and marked not verified, and the admin is told to
check it; saving the venue again once the service knows it verifies it (`013`, `024`). Every venue
address in both apps opens Google Maps. Admins add up to 5 pictures to an event (JPG, PNG, or
WebP, up to 5 MB each) and put them in order; customers see them as a rotating gallery on the
event's card and across the top of its page, and can open one full screen. Every new order carries
the buyer's name, typed at purchase and never changed, shown on My tickets, the attendee list, and
at the gate; customers print a QR code for each valid ticket. Every event has a doors-open time,
which admins set (1 hour before the start unless they change it, never more than 6 hours before)
and customers see with the event (`025`). In the Ticket Booth app, gate agents choose their event,
from 1 hour before its doors open, and check people in by scanning that QR with the camera or
typing the 12-character code, see the ticket and the holder's name, check a government-issued photo ID
against it, and admit — once per ticket, even when several gates try at the same moment — or
refuse, with every refusal explained. Admin reports and attendee lists count the real entries,
with their times. From **My tickets**, customers can instead show a live entry code that changes
every 30 seconds; the gate scans it and needs no ID check, because a copy stops working within
seconds, while printed and typed codes still need one (`018`). Every venue has a time zone,
which the admin picks on the venue form (`024`), and every event
time in all three apps is the venue's local time with the zone's abbreviation, such as "Oct 1,
2026, 7:00 PM EDT", whatever the zone of the viewer's device; admins type times in the venue's
local time, and a time that a daylight-saving change skips or repeats is refused or asked about
(`020`). Every sign-in screen says which app it is for: "Sign in to QueuePass Admin", "Sign in
to QueuePass Tickets" (the Customer app's name), or "Sign in to QueuePass Ticket Booth", with a
line saying who the app is for and the app's own accent, on the first screen and after a wrong
password alike (`021`). Every pull request also runs browser tests that sign in on Keycloak's page
and walk those journeys through the three apps against a fresh stack, from venues and events to
tickets, seats held live, the ticket limit, gate check-in, the calendar file, and venue time zones
(`022`). Admins download an event's attendee list (one row per ticket) and the
sales report as CSV, Excel, or PDF, made from what the page shows and saying when it was made
(`023`). Admins group upcoming events at one venue, on one layout or general admission, into a
**Season** sold as one pass per buyer: they price each level (or ticket type name), set when pass
sales end and, optionally, when single tickets go on sale (a presale), and put it on sale in either
Admin app; its events can't change their venue, layout or seating, and cancelling it refunds every
pass; Reports, the attendee list and their exports show pass sales (`041`).

The Admin and Customer apps take their whole look from one shared theme (`012`).

Every workspace must keep at least 80% line coverage: its own test run fails below that, so
`npm test` and the pull request check fail too (`010`).

### How a feature is delivered

Each feature has a GitHub issue and lands as two pull requests, in order (Constitution III):

1. **Spec and plan** (branch `NNN-name-spec`): the spec, then the plan, contract changes, and
   tasks. Coding may start once this PR is open; it must be merged before the implementation PR.
2. **Implementation** (branch `NNN-name-impl`): the code and tests, written in a fresh Claude
   session from the spec and plan. Until the spec PR merges, this branch is cut from the spec
   branch and picks up any change its review makes; it is opened as a PR only after the spec PR
   merges. The PR says `fixes #N` to close the issue.

Before either PR is opened, a second Claude session reviews the branch and the author fixes what
it finds. One review is required; more rounds are optional. A teammate then reviews the PR. Only
finished, reviewed work reaches `main`, so `main` always runs for a demo.

Every commit message cites its spec, and implementation commits also cite their task IDs, for
example `Impl 015: reserve path and its refusals (T017–T019, #27)`. That way a review session can
trace each commit to its requirements. To use the template, run `git config commit.template
.gitmessage` once per clone.

---

## Start the system

```bash
cp .env.example .env     # optional — every value has a working default
docker compose up --build
```

One command from a clean clone. No manual configuration steps.

| Service             | URL                   | Sign in as        | Notes                                                                                                                                         |
| ------------------- | --------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin app           | http://localhost:5173 | `admin1`          | role `queuepass-admin`, realm `queuepass-admin-app`                                                                                           |
| Customer app        | http://localhost:5174 | `customer1`       | role `customer`, realm `queuepass-customer-app`; find and browse events, get tickets, choose seats; Season tickets: buy a season pass (`042`) |
| Ticket Booth app    | http://localhost:5175 | `agent1`          | role `gate-agent`, realm `queuepass-booth-app`; check tickets in by camera scan or typed code                                                 |
| Admin app (Rust)    | http://localhost:5176 | `admin1`          | the Admin app again, in Rust and red (`037`); role `queuepass-admin`, realm `queuepass-admin-rust-app`                                        |
| Customer app (Rust) | http://localhost:5177 | `customer1`       | the Customer app again, in Rust and red (`040`); the same customers, realm `queuepass-customer-app`, client `customer-rust-app`               |
| Backend API         | http://localhost:3000 | Bearer token      | `GET /health` is the only open endpoint; contract at `/docs`                                                                                  |
| Keycloak            | http://localhost:8080 | `admin` / `admin` | admin console; realms `queuepass-admin-app`, `queuepass-customer-app`, `queuepass-booth-app`, `queuepass-admin-rust-app`                      |
| PostgreSQL          | `localhost:5432`      |                   | volume-mapped; survives restarts                                                                                                              |

Saving a new venue address needs internet: the Backend checks it with the US Census Geocoder
(`ADDRESS_GEOCODER_URL`, default `https://geocoding.geo.census.gov`, no key). Offline, a new
address is refused with "We can't verify the address right now"; everything else works. When the
Census finds no match it vouches for, the Backend also searches OpenStreetMap's Nominatim
(`ADDRESS_MAP_URL`, default `https://nominatim.openstreetmap.org`, no key, at most one request a
second; `off` turns it off), so venues the Census misses, such as the KFC Yum! Center, are still
verified (spec 013 research R16).

Purchase rate limits (`026`, `033`) are four settings in `.env` (see `.env.example`): the buy
attempts each customer account may make in any 60 seconds and in any 5 seconds,
`RATE_LIMIT_PER_MINUTE` (default `10`) and `RATE_LIMIT_PER_5_SECONDS` (default `3`), and the
seat-hold attempts, `RATE_LIMIT_HOLD_PER_MINUTE` (default `30`) and `RATE_LIMIT_HOLD_PER_5_SECONDS`
(default `10`), higher because the Customer app holds each seat as it is clicked. A demo may raise
them; any value that is not a whole number of at least 1,
or a 5-second number above the minute's, stops the Backend at start-up, and nothing turns the
limits off. The browser tests always use the defaults.

**The Rust Admin app** (`037`, issue #163) is the Admin app written in Rust (Leptos, compiled to
WebAssembly by Trunk) beside the React one, with every screen of it and the same layout, in red so
you can tell them apart. It signs in through its own realm, `queuepass-admin-rust-app`, with the
same `admin1`–`admin5` accounts, so both Admin apps can be signed in at once and logging out of one
leaves the other. Its first `docker compose up --build` takes several minutes (a Rust build); later
builds reuse the cached dependency layer. A `.env` made before `037` must add
`http://localhost:5176` to `CORS_ORIGINS` (see `.env.example`), or the Rust app's API calls are
refused.

**The Rust Customer app** (`040`, issue #175) is the Customer app written in Rust the same way, at
`http://localhost:5177`, with every screen of the React Customer app (`5174`) and the same layout,
in the Rust Admin app's red, named "QueuePass Tickets (Rust)". Unlike the Rust Admin app it has no
realm of its own: it signs in to the Customer realm, `queuepass-customer-app`, through its own
client `customer-rust-app`, so `customer1`–`customer200` are the same customers in both Customer
apps, with the same orders, tickets, and seat holds. **The two Customer apps share one sign-in
session in a browser**: signing in to one can sign the other in without the form, and logging out
of either ends that session (the other asks for sign-in again once its current access ends, within
its next renewal) and releases the customer's seat holds made in either app. Every other app stays
signed in. For a demo, show the two Customer apps in separate windows, one normal and one private.
A `.env` made before `040` must add `http://localhost:5177` to `CORS_ORIGINS` (see `.env.example`).

Startup order is gated on health: the Backend waits for PostgreSQL and applies migrations, the
seed waits for Keycloak's `/health/ready`, and the front ends wait for the Backend.

The sign-in screens come from [`keycloak/themes/queuepass`](keycloak/themes/queuepass), built into
Keycloak's own image (`keycloak/Dockerfile`) with the shared theme, so run `docker compose up
--build` after changing either (`021`). The seed sets each realm's login theme on every run. The
sign-in pages show Keycloak's own stones image, served by Keycloak (no copy is kept here); the lines
between the stones come from `keycloak/themes/queuepass/login/resources/img/stone-lines.png`,
derived from it under Keycloak's Apache 2.0 license (`NOTICE`, `LICENSE-keycloak.txt` beside the
theme). To make it again, or check it, from Keycloak's image (`027`, quickstart S7):
`npm run stone-lines --workspace @queuepass/seed -- [--check] <keycloak-bg.png>`.

**Upgrading a system made before `028`**: on its next start the seed renames the old shared
realm `queuepass` to `queuepass-customer-app`, so the 200 customers keep their identifiers and every
order, ticket and hold stays theirs; admins and gate agents get new accounts, with the same
usernames and password, in their own realms, and their old copies, and the other two apps' clients,
are disabled in the customer realm, never deleted. Reload any app tab left open from before. Once
a Keycloak is upgraded, run it **only with `028`'s code or later**: an older seed recreates
`queuepass` with 235 new accounts, and that includes old built images and their exited `seed`
container, and any `docker compose up` without `--build`. The seed then stops, naming both realms;
to recover, rename the extra `queuepass` aside in the admin console (for example to
`queuepass-recreated`), never delete it, and start again.

> The stack uses ports 3000, 5173–5177, 8080, 9000, and 5432. Stop anything else using them
> first, or `docker compose up` fails with "port is already allocated".

**When the images can't be built** (for example, a network that intercepts TLS, so a build cannot
reach package servers; `020` quickstart path B): run the database and Keycloak from their images,
on a compose project of their own so no other stack's data is touched, and everything else from
the host. Stop any stack using the same ports first.

```bash
docker compose -p qp020gate up -d database keycloak
npm ci
node scripts/run-host.mjs --backend-tz America/Los_Angeles --demo-data
# builds, migrates, seeds Keycloak, starts the Backend and the four apps; Ctrl+C stops them
docker compose -p qp020gate down -v   # afterwards, with its data
```

`--print` shows every step and its environment without starting anything; `--geocoder-url`
points the address service elsewhere.

**To stop without losing data:**

```bash
docker compose down          # keeps the volumes
docker compose down -v       # DELETES all data — venues, events, and Keycloak users
```

---

## Demo data

The Admin app's Reports and Attendees pages need orders. Customers can get tickets in the Customer
app (`006`), but to fill the Admin pages quickly for a demo, run once after `docker compose up`:

```bash
docker compose exec backend node backend/dist/scripts/demo-data.js
```

It adds three venues and twelve events. Five are at two of them (three with tiers; Demo Tonight, open for gate check-in as
soon as the data loads, `017`; and Season Opener, a week ago and over, so the apps show an event
whose sales are closed, `029`; since `030` it is left out of the event lists, and its page, opened
by its link, from Reports, or from the Admin list with Show past events on, shows its sales closed), named orders from `customer1`…`customer25`, some check-ins, one
cancelled event, and generated striped pictures (three on the concert, one on the comedy night).
The third venue is the **KFC Yum! Center** in Louisville (`038`), with four layouts made from the
venue's public facts (Basketball, 22,090 seats in 54 sections and four price levels; End-stage
concert, 17,500; Center stage; Wrestling (ring)) and four upcoming seated events on them: the
Cardinals women's and men's basketball games, a concert, and a wrestling night, each with its
prices by level, some with seats off sale, and about 40 seats sold. Three more men's basketball
games there make the **Louisville Cardinals Basketball 2026–27** Season, on sale with every level
priced and single tickets going on sale 3 days after the data loads (`041`). All of it goes through the
real Backend rules. Running it again changes nothing. It is never run
automatically. Its orders belong to stand-in identities, so they don't appear on any customer's
**My tickets**; buy in the Customer app to see that page filled.

**Demo Tonight** starts 1 hour after the demo data loads and ends 4 hours after it; its doors
open at load time (the start minus 1 hour), so its entry window (1 hour before doors open until
the end, `025`) is open at once and **closes 4 hours after the data loads**. Running the demo data
again changes nothing, so it doesn't move Demo Tonight or add a new one. To demo check-in later,
reset to the demo state ([Demo checkpoint](#demo-checkpoint)), which places a new Demo Tonight
an hour after the reset. Or create an event in the Admin app that starts within the next 2 hours (or set its doors to open
within the next hour), buy tickets for it in the Customer app, and choose it in the Ticket Booth
([quickstart](specs/017-gate-check-in/quickstart.md) S0).

Its two venues have real addresses, verified by the address service. It also works offline: when
the service can't be reached, it saves them with their addresses not verified and says so.

---

## Demo checkpoint

Before a demo, one command brings a **local** database back to the demo state (`029`): it removes
every venue, layout (with its levels, sections, and seats), event, tier, image, order, ticket (with
its check-in), and seat hold,
keeps the schema and its migration record, and loads the [demo data](#demo-data) again through the
Backend's rules. Every reset ends in the same state, with times relative to the moment it ran:
Fall Concert and Comedy Night on sale, Demo Tonight open at the Ticket Booth (for 4 hours),
Holiday Gala cancelled, Season Opener over, its sales closed (left out of the event lists since
`030`; its page, by its link, from Reports, or from the Admin list with Show past events on, shows
it), and the KFC Yum! Center's four layouts and four seated events with the same seats sold and
none held (`038`), and the Louisville Cardinals Basketball Season on sale with its three games (`041`). It takes a few seconds. Keycloak
is not touched: every account, role, and sign-in stays as it was.

It deletes everything, so it is refused unless you give the permission `QUEUEPASS_ALLOW_RESET=1`
on the command line, and the database host is local (`localhost`, `127.0.0.1`, `::1`, or the
Compose stack's own `database` from inside its container). It is also refused, before removing
anything, when the database is not a QueuePass database with every migration applied, or when it
stays busy for more than a few seconds. It never runs by itself: nothing in `docker compose up`,
the seed, `.env.example`, or the workflows gives the permission.

With the Compose stack running:

```bash
docker compose exec -e QUEUEPASS_ALLOW_RESET=1 backend node backend/dist/scripts/demo-reset.js
```

With the Backend run from the host ([path B](#start-the-system)), in a second terminal while the
stack runs (it needs the Backend built, and stops nothing):

```bash
QUEUEPASS_ALLOW_RESET=1 node scripts/run-host.mjs --demo-reset
```

```powershell
$env:QUEUEPASS_ALLOW_RESET='1'; node scripts/run-host.mjs --demo-reset; Remove-Item Env:QUEUEPASS_ALLOW_RESET
```

On path B it resets whichever database publishes port 5432 on the laptop. `run-host.mjs --print
--demo-reset` shows the step and its environment, including the local default `DATABASE_URL` and
its password, as `--print` does for every step. It prints the database it worked on (never the
password), the rows it removed of each kind, what it created, when Demo Tonight's check-in closes,
and how long it took. Afterwards **reload any open app**. Purchase attempt limits (`026`) counted
before the reset live in the running Backend's memory and clear within a minute, or when the
Backend restarts. If it fails after removing the data (for example, two resets at once), it says
the demo state is incomplete: run it again.

Saving and restoring a hand-made checkpoint (`pg_dump`/`pg_restore`) is not built: a restored state
brings back old times, so Demo Tonight would no longer be open ([research R8](specs/029-demo-checkpoint/research.md)).

---

## How sign-in works

Every front end requires sign-in, and the Backend trusts nothing without a valid token
(Constitution V, spec `001`).

1. You open a front end. It is not signed in, so it sends you to **Keycloak's login page**. No
   QueuePass app ever sees your password.
2. You sign in. Keycloak sends you back with a one-time code, and the front end exchanges it for
   tokens using the **OIDC Authorization Code flow with PKCE**. Each front end has its own
   Keycloak realm, with its own public client: `admin-app` in `queuepass-admin-app`,
   `customer-app` in `queuepass-customer-app`, and `booth-app` in `queuepass-booth-app`. Keycloak
   keeps one signed-in user per realm in a browser, so each app's sign-in is its own (`028`).
3. The front end keeps the tokens **in memory only** and sends the access token as
   `Authorization: Bearer <token>` on every API call. It renews the token before it expires.
4. The Backend **validates the JWT** on every request except `/health`: its issuer must be one
   of the three app realms, its signature is checked against that realm's published keys (JWKS),
   then its audience (the QueuePass API) and expiry. Failures get `401`.
5. The Backend reads your **realm roles** from the token and enforces them, honouring from each
   realm only its app's role. The wrong role gets `403`. Hiding a button in a front end is never
   the enforcement.
6. **Logout** discards the tokens and ends your Keycloak session in that app's realm, so reopening
   the app shows the login page again, and the other apps stay signed in.

| Who                         | Can use          | Can do through the API                                                                                 |
| --------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------ |
| `queuepass-admin`           | Admin app        | read and change venues and events                                                                      |
| `customer`                  | Customer app     | read venues, events, and seat maps; reserve seats; get tickets; read their own orders and reservations |
| `gate-agent`                | Ticket Booth app | read venues and events                                                                                 |
| no token, or an invalid one | nothing          | only `GET /health`                                                                                     |

To call the API by hand, copy a token from a signed-in app and pass it as a Bearer token. The
steps are in [quickstart V6](specs/001-bare-bones-system/quickstart.md#v6-the-backend-refuses-bad-tokens-us3-fr-018fr-024-sc-006).
Front-end clients deliberately refuse password grants, so there is no `curl` login.

---

## Run the tests

```bash
npm install     # first time only
npm test
```

`npm test` needs [`rustup`](https://rustup.rs) for the Rust Admin app (`037`) and the Rust
Customer app (`040`); run `npm run rust:setup` once (Linux, macOS, or Windows), which installs the
pinned toolchain (with the WebAssembly target) and the pinned `trunk` and `cargo-llvm-cov` when
they are missing. Each Rust app's logic is measured on its `core` crate (`cargo llvm-cov`, 80%
lines); its views are covered by the browser tests, every Admin journey running against both Admin
apps (Playwright project `admin-rust`, journeys tagged `@admin`) and every Customer journey against
both Customer apps (project `customer-rust`, journeys tagged `@customer`, with its own accounts
`customer40`–`customer99`). To run the Rust Customer app alone from the host:
`npm run dev --workspace @queuepass/customer-rust-app` (`trunk serve` on 5177).
`docker compose up --build` needs no Rust on the machine: the image brings its own.

`npm test` works on a fresh clone: the Backend's tests generate the Prisma client first. It runs
the repository scripts' own tests, the boundary and contract-drift checks, then every workspace's
tests, and measures each workspace's line coverage (a short summary after each).

**The 80% floor** (Constitution VI, `010`): each workspace's test run fails when its line coverage is
below 80%, printing the number and the floor (Vitest: `ERROR: Coverage for lines (78.50%) does not
meet global threshold (80%)`; Jest: `coverage threshold for lines (80%) not met`), and npm names the
workspace. `npm test` stops at the first such workspace; `npm run coverage:report` then prints the
table from the numbers measured so far. A filtered run, such as `npm test --workspace
@queuepass/seed -- provision-clients`, fails the floor because it measures only part of the suite:
run the workspace's whole suite, or run one file without coverage (`npx vitest run
provision-clients` in the workspace, or `npx jest <file>` in `backend`). The only excluded source is
the generated `packages/shared/src/api-schema.ts`. The seed's tests need no Keycloak: they run
against a recording fake of the Keycloak admin client (`scripts/seed/test/fake-keycloak.ts`), which
names any method the seed calls that it does not implement yet.

Backend tests provision a **real PostgreSQL 17** through Testcontainers, so Docker must be
running. The scheduling rule is a PostgreSQL exclusion constraint, and SQLite has no
`tstzrange`, `EXCLUDE`, or `btree_gist`, so a substitute could not express the feature.
Authorization tests use tokens signed by a real test key set.

```bash
npm test --workspace @queuepass/backend      # API, persistence, scheduling, auth
npm test --workspace @queuepass/admin-app    # Admin app components
npm run seed                                 # re-run the Keycloak seed (idempotent)
```

**Device time zones** (`020`): `npm run test:tz` runs the shared, Admin, Customer, and Booth
suites and the Backend's unit tests (no Docker needed) once in each of America/New_York, UTC,
America/Los_Angeles, and Pacific/Honolulu, and prints a zone-by-workspace table;
`node scripts/test-tz.mjs --zones UTC,America/Chicago` picks zones, `--quick` runs only the time
tests, and `--backend-full` adds the Backend's whole suite. It sets `QP_TEST_TZ` (which every
Vitest config reads; the Customer app's default stays America/New_York) and `TZ` in each child
from Node, and removes `019`'s `CALENDAR_TEST_TZ`, which still works on its own for the calendar
test. On Windows, a `TZ=… npm test` prefix in Git Bash does not reach Node; use `npm run test:tz`,
or PowerShell's `$env:TZ`. `npm test` ends by rerunning the time tests in America/Los_Angeles,
so CI, which runs in UTC, checks a second zone too.

### The pull request check, and running it locally

Every pull request (when opened, updated, or reopened) and every push to `main` runs the **CI /
test** check in GitHub Actions. Each run's summary page shows every workspace's line coverage;
a workspace below 80% fails the **Test** step, before the table is printed. To run exactly what
the check runs:

```bash
npm ci          # what the check installs; only needed after package-lock.json changes
npm run ci
```

`npm run ci` runs, in this order, and each step stops the run if it fails: generate the Prisma
client, `npm run format:check` (Prettier), `npm run lint` (ESLint), `npm run build` (every
workspace, which type-checks the front ends), `npm test`, and `npm run coverage:report` (the
coverage table). The check runs the same steps, and a test fails if the two ever differ. Docker must
be running. To reproduce a pull request's run, first merge or rebase the branch onto the latest
`main` (the check tests the branch merged with `main`), and keep the Docker Compose stack down (with
it up, the seed's live Keycloak tests run instead of being skipped). Those tests run the seed, so
they also skip, saying why, on a Keycloak that still has the old realm `queuepass`, which they would
rename (`028`); set `QP_SEED_ALLOW_RENAME=1` to let them, only on a throwaway stack. `npm run coverage:report` is
meant to follow the root `npm test` or `npm run ci`: after a single workspace's tests it can mix
this run's numbers with older ones.

**Reading a failed check**: open **Details** on **CI / test**. The failed step's name says which
check failed: **Check formatting** (run `npm run format`), **Lint**, **Build**, **Test**, or
**Report coverage** (a workspace whose coverage was not measured). The step's output names the file
and line, or the failing test. A Testcontainers "could not pull image" error in the **Test** step
is the runner, not the code: use **Re-run failed jobs**.

### Browser tests

Beside **CI / test**, every pull request and push to `main` runs **CI / e2e** (`022`): Playwright
(Chromium) tests that walk the main journey of each built feature through the three apps, signing
in on Keycloak's own page with the seed's test accounts, against a fresh copy of the Compose stack.
Each test is named after the quickstart scenario it walks (`017 S3: …`), and every
`specs/*/quickstart.md` ends with an **Automation** table marking each scenario Automated (with the
test's name, and what of the scenario stays manual when the test walks only part of it) or Manual
(with the reason: a camera, printing, a screen reader, a wait of minutes); `npm test` fails when a
test and its row disagree, and `npm run lint` type-checks `e2e/`. To run them on your laptop, with Docker running:

```bash
docker compose down                      # your own stack must be down: the tests need its ports
npm run e2e                              # every test; about 2 minutes once the images are built
npm run e2e -- -g "015 S2"               # one scenario, by its name
npm run e2e -- --repeat-each=3           # every test three times in a row
```

`npm run e2e` refuses to start, naming the ports, while anything holds 5173–5177, 3000, 8080, 9000,
or 5432, and touches nothing. Otherwise it starts Compose project `qpe2e` from clean data with
`docker compose up --build` plus `e2e/stack/docker-compose.e2e.yml`, loads the demo state with the
reset ([Demo checkpoint](#demo-checkpoint)), installs
Chromium if needed, runs the tests, and always removes the stack and its volumes; a killed run's
leftover is removed by the next. In that stack only, venue addresses are answered by a small local
stand-in (`e2e/stack/geocoder-stub/`) with fixed answers for the addresses the tests use, so no test
calls the US Census Geocoder; `docker-compose.yml` is unchanged. The report is written to
`e2e/playwright-report/` (open it with `npx playwright show-report e2e/playwright-report`); a failing
test's screenshot and trace, and every service's log, go to `e2e/test-results/` (`npx playwright
show-trace <trace.zip>`), and CI keeps both as the run's artifact for 14 days. Tests are never
retried: a flaky test is fixed, not retried into green.

**Adding a feature** (Constitution VI): its implementation PR adds a test for its quickstart's main
journey in `e2e/tests/NNN-<name>.spec.ts`, named `NNN <label>: <what it walks>` after the scenario,
and appends the quickstart's **Automation** table, one row per scenario. A test signs in with
`signIn` from `e2e/fixtures/sign-in.ts`, makes its own venue and events with unique names (setting
up through the API, with `apiFor` from `e2e/fixtures/api.ts`, what the scenario does not itself
walk), and takes its accounts from `e2e/fixtures/apps.ts`, so tests run in any order and in
parallel.

---

## Seeded test credentials

The seed provisions **240 accounts**, each in its app's realm with that app's one OIDC client
(`028`; the Rust Admin app's realm, `037`, holds a second set of the five admins):

| Accounts           | Usernames                   | Realm role        | Realm                      |
| ------------------ | --------------------------- | ----------------- | -------------------------- |
| 5 QueuePass Admins | `admin1` … `admin5`         | `queuepass-admin` | `queuepass-admin-app`      |
| 5 QueuePass Admins | `admin1` … `admin5`         | `queuepass-admin` | `queuepass-admin-rust-app` |
| 30 Gate Agents     | `agent1` … `agent30`        | `gate-agent`      | `queuepass-booth-app`      |
| 200 Customers      | `customer1` … `customer200` | `customer`        | `queuepass-customer-app`   |

**Password for every seeded account: `test123`**

> ⚠️ `test123` is for **local development only**. It must never be used in a shared, staging,
> or production environment, and must never be reused as a default for real accounts.

The Keycloak admin console uses `admin` / `admin` (override with `KEYCLOAK_ADMIN` and
`KEYCLOAK_ADMIN_PASSWORD`).

The seed is **idempotent**: running it again succeeds and leaves the accounts and clients
unchanged.

---

## What the system does

- **Sign-in everywhere** — login page, hello-world page, and logout in all three front ends;
  JWT validation and role checks at the Backend (`001`)
- **Venue catalog** — admins create, view, edit, and delete venues with name, address, and
  seating capacity (`002`)
- **Venue address checks** — a venue's address is entered as street, city, state, and ZIP code
  and checked by the US Census Geocoder before it is saved, in the service's standard form. When
  the Census misses it, an OpenStreetMap place at that address, or the venue found there by its
  name, verifies it as typed (#25). In
  the Admin app one press saves it: an address the service does not find, finds more than once,
  or cannot be asked about (the service is down) is saved as typed and marked "Address not
  verified", and the notice says to check it; saving the venue again checks it again (`024`).
  Other API callers are still refused such an address unless they ask to save it anyway. Venues
  from before this check keep their address and are marked not verified until an admin enters
  it again (`013`)
- **Map links** — every venue address in the Admin and Customer apps opens Google Maps in a new
  tab (`013`)
- **Event scheduling** — admins create, view, edit, and delete events with times, ticket
  capacity, and base price (`002`). Scheduling saves the event with its ticket types and seating
  in one step, all or nothing: a refusal saves none of it, shows beside the ticket type or section
  at fault, and keeps everything typed (`031`)
- **Double-booking prevention** — events at the same venue must be at least **60 minutes**
  apart, enforced by a database constraint so no client can bypass it (`002`)
- **Customer browsing** — customers see all venues and the events that have not ended, read-only
  (`003`, `030`)
- **Ticket tiers** — admins split an event's tickets into tiers such as General and VIP, each
  with its own price and quantity; tiers never exceed the event's capacity, even under
  simultaneous edits (`004`)
- **Admin search** — find events by name, venue, and date range, and venues by name or address;
  filters stay in the page address (`004`)
- **Past events hidden** — an event is past once its end time is reached. Every event list leaves
  past events out unless asked (`GET /events?includePast=true`): the Customer app's Events page,
  search, filters, and venue pages never show them, and a past event's own page still opens and
  says "This event has ended." The Admin app's Events page and each venue's page say past events
  are hidden and have a **Show past events** toggle, kept in the page address, that lists them
  marked **Ended**; an event's own page says Ended too, and its attendees, sales, exports, and
  Reports work as before. The Ticket Booth is unchanged (`030`)
- **Orders and tickets** — customers get tickets through the API, one unique code per seat; sales
  never exceed a tier or the event, even with many simultaneous buyers. Payment is simulated
  (`005`)
- **Sales dashboard** — admins see tickets sold against capacity, revenue, and check-ins, overall
  and per event and tier, always current (`005`)
- **Attendee lists** — every order for an event, with ticket codes and check-in state (`005`)
- **Seasons** — admins make a Season of upcoming events at one venue, on one layout (or general
  admission), with a sport and team or neither, a pass price per level (or per ticket type name),
  when pass sales end (no later than the first event), an optional time single tickets go on sale,
  and an optional limit of passes per customer; save it as a draft, put it on sale, edit it (its
  events, venue and layout lock once a pass is sold), delete a draft, or cancel it, which refunds
  every pass in one step. An event in a Season names it on its page and form, keeps its venue,
  layout and seating, and says when single tickets go on sale during the presale. The sales report,
  the attendee list and their exports show pass tickets and pass revenue. In the React and Rust
  Admin apps alike; customers buy passes in `042` (`041`)
- **Report exports** — **Download** on the Attendees and Reports pages saves the list or report as
  CSV, Excel (XLSX), or PDF, made in the browser from the page's own figures: one row per ticket
  or per event, times in the venue's zone, typed cells in Excel, the header on every PDF page, and
  the time it was made in every file and file name. Formula-looking text never runs. Exports are
  not yet recorded; the audit log (#51) will record them (`023`)
- **Safe cancellation** — cancelling an event voids its tickets, refunds its orders, frees the
  venue time, and shows customers it was cancelled; events and tiers with orders can't be
  deleted (`005`)
- **Getting tickets** — on an event's page, customers choose a tier (or the base price) and a
  quantity, see the exact total, and confirm to get their ticket codes. Sold-out tiers, cancelled
  events, and events that have ended say why tickets aren't available; sales close when an
  event ends, not when it starts. From its start until its end, the page says the event has
  already started and until when tickets are on sale, and the confirmation of a ticket bought
  then says until when it admits (`034`). Confirming twice, or a retried request, never places a
  second order (`006`)
- **My tickets** — every order a customer placed, newest first, with its codes, and refunded
  orders, cancelled events, and used tickets marked; never anyone else's orders (`006`). Orders
  for events that have ended move to a **Past** section below the upcoming ones, with Print ticket
  but no entry code (`030`)
- **Finding events** — customers search by name and filter by venue, dates, and cancelled
  events; filters stay in the page address, so a filtered list can be reloaded or shared (`008`)
- **The Customer app on a phone** — events as cards, one column on a phone with no sideways
  scrolling, 44-pixel touch targets, WCAG AA contrast checked by a test, seat states that hold
  in grayscale, and full keyboard use, in the Admin app's look (`008`)
- **Seating layouts** — a venue has several layouts (Basketball, End-stage concert, …), each a
  map of sections, rows, and seats in price levels (by section, row, or seat), imported from a
  layout file or made from section lines; the venue's capacity is its largest layout's. A layout
  used by an event with sold or held seats is locked: it can be duplicated, not changed or
  deleted (`038`, after `007`). The layout file format is `LayoutFile` in
  [`contracts/openapi.yaml`](contracts/openapi.yaml); the demo's four KFC Yum! Center files are made
  by `node scripts/layouts/generate-yum-center.mjs` from `scripts/layouts/yum-center/plan.json`
- **The layout editor** — in the Admin app, New layout, or Edit on any layout nobody has bought
  from, opens a full-page editor: pick a floor object (court, end stage, center stage, ring), add
  sections with the block generator (rows, seats per row or a list of them, letter or number row
  labels, a curve), drag and turn them into place, paint price levels on sections, rows and single
  seats, duplicate, relabel or delete, mark seats accessible, undo and redo, and save the whole
  layout at once; every action also works by keyboard. A save keeps each scheduled event's prices
  and off-sale seats and puts new seats off sale; a locked layout opens read-only with Duplicate to
  edit (`039`)
- **Reserved seating** — an event is general admission or uses one of its venue's layouts, with a
  price per level and any sections, rows, or seats off sale; its capacity is the seats on sale and
  its price the range of its level prices ("$35–$95"). A ticket keeps the price it was sold at.
  The Admin event page shows the seats on the venue map by state, live, with each section's sold
  and open counts (`038`)
- **Choosing seats** — on a seated event, **Choose seats** opens the venue map: sections colored
  by their cheapest open level, a price filter, a legend; a section zooms in to its seats, each
  with its row, seat, level, and price. The same choices are a **Sections** list for the keyboard
  and screen readers. Every ticket names its seat, level, and price. No seat is ever sold twice,
  guaranteed by the database, and cancelling frees seats (`007`, `038`)
- **Ticket limit per customer** — admins may set the most tickets one customer can hold for an
  event, across all their orders, or leave it blank for no limit. Customers see how many more they
  can get, and the Backend refuses an order over the limit, including simultaneous ones (`016`)
- **Purchase rate limits** — each customer account may try to buy at most 10 times a minute and
  3 times in any 5 seconds, and separately to hold seats at most 30 times a minute and 10 times in
  any 5 seconds (`033`), however the API is called, with no one exempt; releasing seats is never
  limited. Over a limit, nothing is done and the
  Customer app says "Too many tries. You can try again in N seconds." above the button, counting
  down until it works again; nothing the customer had is lost (`026`)
- **Event images** — admins add up to 5 pictures to an event in its form, move them, and remove
  them; the first is the cover. The Backend accepts only JPG, PNG, and WebP by their content, up to
  5 MB and 40 megapixels, removes location and camera metadata, and never lets an event have more
  than 5, even under simultaneous uploads. Customers see them as a gallery that turns every 5
  seconds, with arrows and a Pause/Play button, on event cards and across the event page, and full
  screen from the event page. Images are stored in PostgreSQL with their event and loaded with
  the user's token, like every other API response (`014`)

### Seat reservations

On an event with reserved seating, the venue map is the only control for choosing seats: a click
on an open seat holds it for the customer at once, and a click on a held seat lets it go (`033`).
The first held seat starts exactly 5 minutes, shown in large type in a **Your seats** box below
the map with the seats and the total, and every hold and release is announced. **Add to cart**
opens the **Cart** (also in the top bar), which lists every event the customer holds seats for,
each with its own countdown; the customer types the name on the tickets once and buys each event
with **Buy tickets** before its countdown ends. The cart is the Backend's reservations, so a
refresh, another tab, or another device shows the same. A seated order must come from the
customer's own reservation. No seat is ever reserved by two customers, or reserved and sold, at once,
guaranteed by the database (`015`).

- **The 5 minutes** never restart while seats are held. Adding seats keeps the same end; letting
  the last one go ends the reservation, and the next click starts a new 5 minutes. When they run
  out, the seats are released, leave the cart, and the customer is told.
- **The 2-minute wait**: a seat let go while the reservation keeps other seats can be clicked
  again at once. Once a reservation has ended unbought (it ran out, its last seat was let go, or
  the customer logged out), every seat it held waits 2 minutes from its end for that customer
  (`033`). Anyone else can hold them at once. Admin changes and cancellations start no wait.
- **Price levels**: one reservation may hold seats of several levels, each at its level's price,
  and the total is their sum (`038`).
- **Live updates**: every customer and admin viewing an event's venue map sees seats turn held,
  open, or sold within 2 seconds, without refreshing, with the sections' counts, and catches up
  after a dropped connection. Each state has its own mark, not only a color (held a hollow circle,
  sold a cross, off sale a dash), and nobody sees who holds a seat (`038`).
- **Logging out** of the Customer app releases every seat the customer has reserved.

### Gate check-in

Every new order carries one holder's name — the buyer's own, typed at purchase, never changed
(`017`). From **My tickets**, a customer opens **Print ticket** on any valid, unused ticket: one
page with a QR code (it encodes only the 12-character ticket code), the code in text, the name,
the event, venue, time, and seat.

In the Ticket Booth app, a gate agent chooses the event they are working from a list of every
scheduled event that has not ended; events not open for entry yet are listed greyed, "Not open
yet · Opens 4:30 PM EST", can't be chosen, and become choosable within 30 seconds of opening,
without a reload (`025`). The agent then scans a ticket's QR code with the camera or types its
code (case, spaces, and dashes are ignored). The app shows the
ticket and the holder's name and prompts the agent to check a government-issued photo ID that
shows that name — a printed or typed code is only as secret as the code itself, so the ID check is
what ties it to a person. **Admit** records the entry (time and agent); **Admit all N** admits an
order's remaining tickets after one ID check; **Refuse** records nothing, and the ticket stays
usable. A ticket is admitted exactly once — simultaneous admits from any number of gates leave one
entry, guaranteed by the database — and entry is open from 1 hour before the event's doors open
until its end (`025`; doors open 1 hour before the start unless an admin sets them, up to 6 hours
before, so events from before `025` keep their window of 2 hours before the start). Tickets from
before `017` have no name; the agent is asked to check any valid photo ID.
Refusals always say why: no such code, cancelled and refunded, already used (with the time), for
another event (named), or outside the entry window.

- **Camera demo**: the webcam works at `http://localhost:5175`, because browsers treat
  `localhost` as a secure origin. Scan a printed ticket, or hold the print view on another screen
  up to the camera.
- **Optional, a real Android phone**: browsers allow the camera only on secure origins, and a
  phone reaching the laptop over Wi-Fi is not one. Chrome's USB port forwarding bridges this with
  no configuration change: connect the phone with USB debugging on, open `chrome://inspect` in
  desktop Chrome, choose **Port forwarding**, and add `5175`, `8080`, and `3000`, each to
  `localhost:` the same port. On the phone, open Chrome at `http://localhost:5175`, sign in as a
  gate agent, and scan. iPhones can't use this step: Safari has no port forwarding.

**Live entry codes** (`018`): **Show entry code**, beside **Print ticket** on each valid, unused
ticket, shows a QR code that changes every 30 seconds, with a countdown, the holder's name, the
event, and the seat. It follows the Backend's clock, not the phone's, and keeps changing with no
signal for as long as the page stays open; losing the signal doesn't sign the customer out. When
the gate scans it, the Backend checks it was made with that ticket's secret for the current
30-second window (with 5 seconds of grace either side), and the Ticket Booth says "Live code
verified. No ID check needed." **Admit** and **Admit all N** work as for a printed code, and a
ticket is still admitted once whichever code is used. An old screenshot is refused as expired and
a made-up code as not valid, with nothing about the ticket shown. To demonstrate it on one laptop,
hold a phone's front camera up to the Customer window so the webcam reads the phone's screen; see
[quickstart](specs/018-rotating-qr-codes/quickstart.md).

### Check-in retention

A ticket's check-in details, when it was admitted and which gate agent admitted it, are kept for
one week after its event ends (`032`): until `endsAt` plus 7 × 24 hours, the constant
`CHECK_IN_RETENTION_DAYS` in `packages/shared/src/event.ts`. A job in the Backend runs when the
Backend starts serving the API and then every hour; it removes the three details from every ticket
of each event past that cutoff, cancelled events included, after keeping the event's checked-in
count, so the sales report, the Sales card, and the sales export read the same afterwards. The
demo data and demo reset commands never run it. **The first start of a Backend with this feature
removes the details of every event that ended more than a week before**, for good.

For a removed event the Admin app's Attendees page, Sales card, and Reports say "Check-in details
removed on Nov 9, 2026 (kept for 7 days after the event).", the Attendees summary gives the kept
count, and no ticket or order shows a check-in; the attendee export keeps its Checked in column,
empty, with the sentence and the count in its heading lines. Its start, end, and doors-open times
can no longer change (`409 CHECK_IN_DETAILS_REMOVED`); other fields still can. On My tickets its
valid tickets read "Event over", with no entry code or printable ticket.

### One shared look

The Admin and Customer apps look the same because both load one theme,
[`packages/shared/src/web/theme.css`](packages/shared/src/web/theme.css): the colors (light and
dark, following the device), typefaces, spacing steps, corner rounding, shadows, and the shared
controls (buttons, fields, banners, badges, cards, tables). Each app's own `styles.css` adds only
its own screens' rules, using the theme's values. `npm test` fails, naming the file and line, if
an app writes a color, typeface, radius, shadow, or off-step spacing of its own, or redefines a
theme value (`012`). A change to the theme changes `packages/shared/`, so it needs every team
member's approval. The Ticket Booth app adopted the theme with its first functionality (`017`).
Keycloak's sign-in screens load the same file (`keycloak/themes/queuepass`), and are the one place
each app has its own accent, from tokens in the theme's two blocks (Constitution VII; `021`). The
colors they draw on Keycloak's stones (the page grey, the shade, the realm header's text, and each
app's lighter accent for the lines) are the theme's `--stone-*` tokens, used by no app (`027`).

### Venue time zones

Each venue has one of eight US time zones (Eastern, Central, Mountain, Arizona, Pacific, Alaska,
Hawaii-Aleutian, Hawaii). In the Admin app the admin picks it on the venue form: a new venue
must have one chosen, and an edit starts on the stored zone, which a new address does not change
(`024`). For other callers that send none, the Backend works it out from the place the address
service matched, or from the state when the place gives none and the state has one zone; in the
15 states with two zones they must send one. Existing venues got Eastern. Event times are stored as instants and shown in the venue's zone; changing a venue's zone
keeps its events' local times and is refused once any of them has an order (`020`).

Time zone boundaries: timezone-boundary-builder, © OpenStreetMap contributors, ODbL 1.0, via
`geo-tz`. Venue address checks: Nominatim search, data © OpenStreetMap contributors, ODbL 1.0.

### Scheduling rule

Each event reserves its window plus a 60-minute setup and teardown buffer. For an event running
18:00–21:00 at a venue:

| Next event starts         | Result                                  |
| ------------------------- | --------------------------------------- |
| 21:00 (immediately after) | rejected — buffer unsatisfied           |
| 21:59                     | rejected — only 59 minutes of clearance |
| 22:00                     | accepted — exactly 60 minutes           |

The same window at a _different_ venue is always accepted.

---

## API contract

The OpenAPI 3.1 document is the agreement every front end builds against (Constitution I). It
is [`contracts/openapi.yaml`](contracts/openapi.yaml) at the repository root, created in the `001`
plan and is served by the Backend at `/docs`. Every endpoint declares its request and response
shapes, its required role, and every error it can return. An API change is merged into the
contract, in a reviewed PR, before it is implemented.

The front ends reach data **only** through this API. None holds a database connection.

---

## Deliberate scope boundaries

- Payment is simulated, and customers can't cancel or refund their own orders.
- No emailed tickets and no wallet passes. A printed code never expires, which is why it always
  takes an ID check; only the live code in the Customer app skips it (`018`).
- No undo for an entry, no re-entry, and refused ID checks are not recorded.
- Reservation times are fixed, with no admin override or waiting list; the cart buys each
  event on its own, with no one checkout across events, and general admission never enters it. No
  best-available assignment. The layout editor generates sections from rows and seats; it has no
  free drawing of outlines, mirroring, snapping, export, or touch editing (`039`).
- The Ticket Booth app is a stub (sign-in, hello-world, logout) until a later spec.
- No self-service sign-up, password reset, or multi-factor authentication.
- No visual design work: front ends are plain and accessible (Constitution VII).
- Venue addresses in the 50 states and DC only; no map inside the apps, and no address
  suggestions while typing.
- Laptop only: no shared deployment, no TLS.

---

## Repository layout

```
backend/          NestJS API, Prisma schema and migrations, JWT validation
admin-app/        React + Vite Admin app          (role queuepass-admin)
customer-app/     React + Vite Customer app       (role customer)
booth-app/        React + Vite Ticket Booth app   (role gate-agent)
contracts/        OpenAPI contract shared by every app
packages/shared/  Request and response types, sign-in, and the theme shared by the apps
scripts/seed/     Idempotent Keycloak seed: realm, roles, clients, accounts, login theme
e2e/              Playwright browser tests over the whole stack, run by npm run e2e (spec 022)
keycloak/         Keycloak's image and the QueuePass sign-in look (spec 021)
.github/workflows/ The pull request checks, CI / test (spec 011) and CI / e2e (spec 022)
specs/            Specifications, plans, contracts, tasks
```

---

## Troubleshooting

| Symptom                                                                 | Fix                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `port is already allocated` on startup                                  | Another program or Compose project is using one of the ports listed under _Start the system_. Stop it.                                                                                                                                                    |
| The Rust Admin app (5176) shows "Can't reach the QueuePass service."    | Your `.env` predates `037`: add `http://localhost:5176` to `CORS_ORIGINS` (see `.env.example`), then `docker compose up -d backend`.                                                                                                                      |
| The Rust Customer app (5177) shows "Can't reach the QueuePass service." | Your `.env` predates `040`: add `http://localhost:5177` to `CORS_ORIGINS` (see `.env.example`), then `docker compose up -d backend`.                                                                                                                      |
| Logging out of one Customer app signs the other out                     | Expected (`040`): the React and Rust Customer apps share one sign-in session. Use a private window for the second one.                                                                                                                                    |
| Seed fails with connection refused                                      | Keycloak wasn't ready; the job retries. Confirm `KC_HEALTH_ENABLED=true`.                                                                                                                                                                                 |
| Every API call returns `401` with a valid login                         | A token's issuer is the browser's Keycloak address (`localhost:8080/realms/<realm>`), not the in-container one. The Backend's `OIDC_ISSUER_BASE` must be `http://localhost:8080/realms` while `OIDC_JWKS_BASE` fetches keys from `keycloak:8080` (`028`). |
| `401` with "invalid audience"                                           | The front-end client is missing the audience mapper for the QueuePass API. Re-run the seed.                                                                                                                                                               |
| Login redirects fail with "Invalid redirect uri"                        | The client's redirect URI must match the front end's address exactly. Re-run the seed.                                                                                                                                                                    |
| Signed in but "your account cannot use this app"                        | The account holds no role for that app. No seeded account reaches this page since `028`: each app's realm holds only its own app's accounts. An account made by hand in a realm without its app's role does.                                              |
| "Account is disabled, contact your administrator."                      | On a system upgraded to `028`, the Customer app's realm keeps the old admin and agent copies, disabled. Sign in to the Admin app or the Ticket Booth with that account instead.                                                                           |
| Seed fails: both realm `queuepass` and `queuepass-customer-app` exist   | Code from before `028` recreated `queuepass` on an upgraded Keycloak. Rename the extra `queuepass` aside in the admin console (for example `queuepass-recreated`), never delete it, then start again.                                                     |
| "Invalid username or password" for a seeded account                     | Each app's sign-in page takes only its own app's accounts (`028`): `admin1` at the Admin app, `customer1` at the Customer app, `agent1` at the Ticket Booth.                                                                                              |
| All same-venue bookings rejected                                        | Buffer applied to both interval bounds; it belongs on the lower bound only.                                                                                                                                                                               |
| `constraint "event_no_overlap" does not exist`                          | Someone ran `prisma db push`. Use `prisma migrate deploy`.                                                                                                                                                                                                |
| Data gone after restart                                                 | `docker compose down -v` deletes volumes; omit `-v`.                                                                                                                                                                                                      |
| Saving a venue says "We can't verify the address right now"             | The Backend can't reach the US Census Geocoder. Check the laptop's internet and `ADDRESS_GEOCODER_URL`. Name-only edits still work.                                                                                                                       |
| Tests fail to start                                                     | Docker must be running for Testcontainers.                                                                                                                                                                                                                |
