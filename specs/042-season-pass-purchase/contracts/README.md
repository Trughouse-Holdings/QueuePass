# Contract Changes: 042 Season Pass Purchase

**Contract**: `contracts/openapi.yaml` **2.2.0 → 2.2.1**, descriptions only, in this spec PR
(research R11). The exact patch is [openapi-2.2.1.diff](./openapi-2.2.1.diff) (Constitution I);
`packages/shared/src/api-schema.ts` is regenerated (`npm run generate:api`) and
`scripts/check-contract-drift.mjs` passes. **Nate reviews this change**: it states how 042 serves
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
| `reserveSeats` | `409 SEASON_PRESALE` as above; acts on the single reservation only | R3; 041 R5 |
| `releaseSeats`, `listMyReservations` | single reservations only (041 R7, unchanged text) | R3 |
| `releaseAllMyReservations` | ends the caller's pass holds whole (041 R7, unchanged text) | R4 |
| `cancelEvent` | ends the whole pass holds with a reservation for the event (Seasons paragraph) | R4 |
| `updateSeason` (041) | a save changing events, layout or any price ends the Season's live pass holds | R7 |

## What 2.2.1 says that 2.2.0 left open

- **Season map**: a seat's state across the events not cancelled (`sold` > `reserved` > `offSale` >
  `open`); `eventId` is the earliest event not cancelled; `seq` is `0`; no stream, clients poll;
  `404` when every event is cancelled.
- **`holdSeasonSeat`**: the caller's own single-reservation seat is taken; replacing a pass hold in
  one request (old one released, its seat waits 2 minutes; refused replacement keeps the old one);
  every event, cancelled included, locked in id order; `SEASON_SALES_CLOSED` also when every event
  is cancelled; `PASS_LIMIT_REACHED` counts active passes only (`details.limit`, `held`);
  `TICKET_LIMIT_REACHED` with `details.eventId`.
- **`buySeasonPass`**: the pass hold must have a live reservation at every event not cancelled;
  `RESERVATION_REQUIRED`'s `details.expired`; the split in exact decimal cents; the same limit
  counts and locks as the hold.
- **Seasons paragraph**: an event cancel ends its whole pass holds at once, the other events'
  reservations within seconds; a Season edit ends them; admin endings start no 2-minute wait; pass
  paths lock every event of the Season.
- **`createOrder`, `reserveSeats`**: name `409 SEASON_PRESALE` on the operation itself (it was only
  in the introduction's Seasons paragraph).

## Not changed

No operation, schema, field, enum value or error code is added, removed or renamed; no response
field becomes required. `PassHold.seat` stays a `SeatLabel` (the page finds the section by name;
research R11). Nothing is retired, so no `step2.diff` is needed.
