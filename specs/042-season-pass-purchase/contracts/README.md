# Contract Changes: 042 Season Pass Purchase

**Contract**: `contracts/openapi.yaml` **2.2.0 → 2.2.1**, descriptions and three details of planned
operations (`buySeasonPass`'s `400` → `OrderRejected`; `holdSeasonSeat`'s `200` for a retry of the
same seat; `SeasonPassInput.holderName` bounded as `OrderInput`'s), in this spec PR (research R11). The exact patch is
[openapi-2.2.1.diff](./openapi-2.2.1.diff) (Constitution I); `packages/shared/src/api-schema.ts` is
regenerated (`npm run generate:api`) and `scripts/check-contract-drift.mjs` passes. **Nate reviews this change**: it states how 042 serves
041's planned operations, and one sentence changes 041's `updateSeason` (research R7).

## Operations 042 serves (declared by 041, `x-planned: '042'`)

| Operation | Method and path | Roles | Attempt limit | Research |
| --- | --- | --- | --- | --- |
| `getSeasonVenueMap` | `GET /seasons/{id}/venue-map` | any signed in | none | R8 |
| `getSeasonVenueMapSection` | `GET /seasons/{id}/venue-map/sections/{sectionId}` | any signed in | none | R8 |
| `getMyPassHold` | `GET /seasons/{id}/pass-hold` | `customer` | none | R4 |
| `holdSeasonSeat` | `POST /seasons/{id}/pass-hold` | `customer` | `HOLD`, one per request | R2–R6 |
| `releaseSeasonSeat` | `POST /seasons/{id}/pass-hold/release` | `customer` | none | R4 |
| `buySeasonPass` | `POST /seasons/{id}/passes` | `customer` | `BUY`, one per request | R2, R6, R10, R12 |
| `listMyPasses` | `GET /me/passes` | `customer` | none | spec FR-017 |

The implementation removes each `x-planned: '042'` in the commit that serves the operation; the
route-coverage test then checks its roles and `@AttemptLimit` against the contract.

## Operations whose behaviour 042 changes (no shape change)

| Operation | Change | Research |
| --- | --- | --- |
| `createOrder` | `409 SEASON_PRESALE` during a presale (after `EVENT_CANCELLED`, `SALES_CLOSED`); a seat in any pass hold is `SEAT_TAKEN`, the caller's own included | R3; 041 R5 |
| `reserveSeats` | `409 SEASON_PRESALE` as above; acts on the single reservation only; a seat in any pass hold is `SEAT_TAKEN`, the caller's own included | R3; 041 R5 |
| `releaseSeats`, `listMyReservations` | single reservations only (041 R7, unchanged text) | R3 |
| `releaseAllMyReservations` | ends the caller's pass holds whole (041 R7, unchanged text) | R4 |
| `cancelEvent` | ends the whole pass holds with a reservation for the event (Seasons paragraph) | R4 |
| `updateSeason` (041) | a save changing events, layout or any price ends the Season's live pass holds | R7 |

## What 2.2.1 says that 2.2.0 left open

- **Season map**: a seat's state across the events not cancelled (`offSale` > `sold` > `reserved` >
  `open`, 038's order for one event); `eventId` is the earliest event not cancelled; `seq` is `0`; no stream, clients poll;
  `404` when every event is cancelled.
- **`holdSeasonSeat`**: the caller's own single-reservation seat is taken; replacing a pass hold in
  one request (old one released, its seat waits 2 minutes; refused replacement keeps the old one);
  every event, cancelled included, locked in id order; `SEASON_SALES_CLOSED` also when every event
  is cancelled; `PASS_LIMIT_REACHED` counts active passes only (`details.limit`, `held`);
  `TICKET_LIMIT_REACHED` with `details.eventId`, `limit`, `held`, `remaining`, `requested`; a draft
  is `404` (as `getSeason`), a cancelled Season `409 SEASON_NOT_ON_SALE`; the caller's run-out pass
  hold that is no longer live but not yet marked ended is ended first, never blocking a new one;
  holding the seat already held returns the hold unchanged (`200`); the 2-minute wait counts both
  single and pass reservations.
- **`buySeasonPass`**: the pass hold must have a live reservation at every event not cancelled;
  `RESERVATION_REQUIRED` with only `details.expired`; `400 HOLDER_NAME_INVALID` (its `400` now
  refers to `OrderRejected`, as `createOrder`'s, and `holderName` has `OrderInput`'s bounds) and
  `409 REQUEST_ID_REUSED` (another Season, ticket type or name); the `requestId` replay comes first,
  before the Season's state, sales end and hold; the split in exact
  decimal cents; the same limit counts and locks as the hold.
- **Seasons paragraph**: an event cancel ends its whole pass holds at once, the other events'
  reservations within seconds; a Season edit ends them; admin endings start no 2-minute wait; pass
  paths lock every event of the Season.
- **`createOrder`, `reserveSeats`**: name `409 SEASON_PRESALE` on the operation itself (it was only
  in the introduction's Seasons paragraph); both treat a seat in any pass hold, the caller's own
  included, as `409 SEAT_TAKEN`.

## Not changed

No operation, schema, field, enum value or error code is added, removed or renamed; no response
field becomes required; the three details that change are on operations not served yet. `PassHold.seat` stays a `SeatLabel` (the page finds the section by name; research R11). Nothing is retired, so no `step2.diff` is needed.
