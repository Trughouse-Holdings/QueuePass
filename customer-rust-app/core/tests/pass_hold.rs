//! Spec 042 T042 (parity SP6–SP14; FR-004, FR-006, FR-007, FR-010, FR-013, FR-020 to FR-023,
//! research R8–R10): the Season page's pass hold and buy as pure state, ported from the logic of
//! `customer-app/test/pass-box.test.tsx` and `season-page.test.tsx`' polling cases: a click holds,
//! another replaces, one request at a time; the held seat drawn `mine`; the countdown and its
//! 1-minute warning; restore on load; the 5-second hold read and the admin-ended alert with the
//! Season read again; Release seat; the run-out alert; Buy pass's enable rule and needs-name line;
//! one request id per buy; each refusal's text and action; the confirmation; and the polling
//! schedule with its back-off.

use customer_rust_core::api::client::{ApiError, SeatRef, StatusError};
use customer_rust_core::api::types::{PassHold, Season, SeasonPass};
use customer_rust_core::buy::{RateLimitedAction, Waits};
use customer_rust_core::hold_queue::ChosenSeat;
use customer_rust_core::holder_name::HolderNameField;
use customer_rust_core::pass_hold::{
    Alert, Effects, NO_SEAT, ONE_MINUTE_LEFT, OVERVIEW_EVERY_MS, PASS_NEEDS_NAME_ID, PassBox,
    PassBuy, PassOutcome, Poll, RAN_OUT, SEASON_CHANGED, SEASON_EVERY_MS, SECTION_EVERY_MS,
    buy_button_text, buy_enabled, confirmation, needs_name, pass_body, poll_delay_ms,
};
use customer_rust_core::seating::map_state::SeatState;
use customer_rust_core::seating::venue_map::ShownState;
use serde_json::{Value, json};

const SEASON: &str = "00000000-0000-4000-8000-00000000c001";
const SEC_A: &str = "00000000-0000-4000-8000-0000000005a1";

fn chosen(row: u64, seat: u64) -> ChosenSeat {
    ChosenSeat {
        section_id: SEC_A.into(),
        section: "A".into(),
        row,
        seat,
        row_label: Some(format!("R{row}")),
        seat_label: Some(seat.to_string()),
    }
}

fn hold_json(id: &str, row: u64, seat: u64, seconds_left: i64) -> Value {
    json!({
        "id": id,
        "seasonId": SEASON,
        "seat": { "section": "A", "row": row, "seat": seat,
                  "rowLabel": format!("R{row}"), "seatLabel": seat.to_string() },
        "levelName": "Lower",
        "price": "640.00",
        "eventIds": ["00000000-0000-4000-8000-000000000001",
                     "00000000-0000-4000-8000-000000000002",
                     "00000000-0000-4000-8000-000000000003"],
        "createdAt": "2026-11-30T12:00:00.000Z",
        "expiresAt": "2026-11-30T12:05:00.000Z",
        "secondsLeft": seconds_left,
    })
}

fn hold(id: &str, row: u64, seat: u64, seconds_left: i64) -> PassHold {
    serde_json::from_value(hold_json(id, row, seat, seconds_left)).unwrap()
}

const H1: &str = "00000000-0000-4000-8000-0000000000f1";
const H2: &str = "00000000-0000-4000-8000-0000000000f2";

fn refusal(status: u16, code: &str, message: &str, details: Value) -> ApiError {
    ApiError::Status(StatusError {
        status,
        code: code.into(),
        message: message.into(),
        details: details.as_object().cloned(),
        enveloped: true,
    })
}

fn not_found() -> ApiError {
    refusal(404, "NOT_FOUND", "No live pass hold.", json!({}))
}

/// A box holding seat R3-7 since `now` = 0.
fn holding() -> PassBox {
    let mut b = PassBox::new();
    assert!(b.click(chosen(3, 7), SeatState::Open, false).is_some());
    b.on_hold(Ok(hold(H1, 3, 7, 300)), 0.0);
    b
}

// --- SP7: clicks ---

#[test]
fn a_click_on_an_open_seat_sends_it_and_its_answer_holds_it() {
    let mut b = PassBox::new();
    assert_eq!(b.box_lines(), None);
    assert_eq!(NO_SEAT, "No seat held yet.");
    let sent = b.click(chosen(3, 7), SeatState::Open, false);
    assert_eq!(
        sent,
        Some(SeatRef {
            section_id: SEC_A.into(),
            row: 3,
            seat: 7
        })
    );
    assert!(b.busy());
    let e = b.on_hold(Ok(hold(H1, 3, 7, 300)), 0.0);
    assert!(e.refresh_map);
    assert!(!b.busy());
    assert_eq!(b.seconds_left(), 300);
    assert_eq!(
        b.box_lines(),
        Some((
            "Section A, Row R3, Seat 7, Lower, $640.00".to_string(),
            "For 3 events".to_string()
        ))
    );
}

#[test]
fn one_request_at_a_time_and_a_click_meanwhile_is_ignored() {
    let mut b = PassBox::new();
    assert!(b.click(chosen(3, 7), SeatState::Open, false).is_some());
    assert_eq!(b.click(chosen(3, 8), SeatState::Open, false), None);
    b.on_hold(Ok(hold(H1, 3, 7, 300)), 0.0);
    // Release in flight: clicks are ignored too.
    assert!(b.release());
    assert_eq!(b.click(chosen(3, 8), SeatState::Open, false), None);
    assert!(!b.release());
}

#[test]
fn another_open_seat_replaces_the_hold_and_restarts_the_countdown() {
    let mut b = holding();
    b.tick(100_000.0);
    assert_eq!(b.seconds_left(), 200);
    assert!(b.click(chosen(3, 8), SeatState::Open, false).is_some());
    b.on_hold(Ok(hold(H2, 3, 8, 300)), 100_000.0);
    assert_eq!(b.seconds_left(), 300);
    assert!(b.is_held("A", 3, 8));
    assert!(!b.is_held("A", 3, 7));
}

#[test]
fn the_held_seat_and_seats_not_open_cant_be_chosen() {
    let mut b = holding();
    assert_eq!(b.click(chosen(3, 7), SeatState::Open, false), None);
    assert_eq!(b.click(chosen(3, 9), SeatState::Sold, false), None);
    assert_eq!(b.click(chosen(3, 9), SeatState::Reserved, false), None);
    assert_eq!(b.click(chosen(3, 9), SeatState::OffSale, false), None);
    // The HOLD wait holds every seat back.
    assert_eq!(b.click(chosen(3, 9), SeatState::Open, true), None);
}

// --- SP6: how the map shows each seat ---

#[test]
fn the_held_seat_is_drawn_mine_and_the_one_being_held_holding() {
    let mut b = holding();
    let v = b.seat_view("A", 3, 7, SeatState::Reserved, false);
    assert_eq!(v.shown, Some(ShownState::Mine));
    assert_eq!(v.disabled, Some(false));
    let v = b.seat_view("A", 3, 9, SeatState::Open, false);
    assert_eq!(v.shown, Some(ShownState::Open));
    assert_eq!(v.disabled, Some(false));
    let v = b.seat_view("A", 3, 9, SeatState::Sold, false);
    assert_eq!(v.shown, Some(ShownState::Sold));
    assert_eq!(v.disabled, Some(true));
    // Matched by section name, row and seat.
    assert_eq!(
        b.seat_view("B", 3, 7, SeatState::Reserved, false).shown,
        Some(ShownState::Reserved)
    );
    // While the HOLD wait runs, open seats can't be chosen.
    assert_eq!(
        b.seat_view("A", 3, 9, SeatState::Open, true).disabled,
        Some(true)
    );
    b.click(chosen(3, 9), SeatState::Open, false);
    assert_eq!(
        b.seat_view("A", 3, 9, SeatState::Open, false).shown,
        Some(ShownState::Holding)
    );
}

// --- SP8, SP10: the countdown, its warning, and the run-out ---

#[test]
fn the_countdown_warns_once_at_one_minute_and_runs_out() {
    let mut b = holding();
    assert_eq!(ONE_MINUTE_LEFT, "1 minute left to buy your pass.");
    b.tick(239_000.0);
    assert_eq!(b.seconds_left(), 61);
    assert_eq!(b.warning(), None);
    b.tick(240_000.0);
    assert_eq!(b.seconds_left(), 60);
    assert_eq!(b.warning(), Some(ONE_MINUTE_LEFT));
    let e = b.tick(300_000.0);
    assert!(e.refresh_map);
    assert_eq!(b.box_lines(), None);
    assert_eq!(b.alert(), Some(Alert::RanOut));
    assert_eq!(
        RAN_OUT,
        "Your hold ran out, so the seat was released. You can hold it again in 2 minutes, or pick \
         another seat now."
    );
    assert_eq!(Alert::RanOut.text(), RAN_OUT);
    // Only once.
    assert_eq!(b.tick(301_000.0), Effects::default());
    // The alert shows until the next hold is asked for (`say(null)` on a click).
    b.click(chosen(3, 9), SeatState::Open, false);
    assert_eq!(b.alert(), None);
    b.on_hold(Ok(hold(H2, 3, 9, 300)), 310_000.0);
    assert_eq!(b.alert(), None);
}

#[test]
fn a_buy_in_flight_decides_the_end_itself() {
    let mut b = holding();
    b.set_buying(true);
    // At 0 the countdown shows 0:00 but nothing ends while the buy is answered.
    assert_eq!(b.tick(300_000.0), Effects::default());
    assert_eq!(b.seconds_left(), 0);
    assert!(b.is_held("A", 3, 7));
    // A hold read finding it gone changes nothing either.
    assert_eq!(
        b.on_my_hold(Err(not_found()), 300_100.0, 300_200.0),
        Effects::default()
    );
    b.set_buying(false);
    b.tick(300_250.0);
    assert_eq!(b.alert(), Some(Alert::RanOut));
}

#[test]
fn one_message_at_a_time_and_forget_drops_the_hold_quietly() {
    let mut b = holding();
    b.click(chosen(3, 8), SeatState::Open, false);
    b.on_hold(
        Err(refusal(409, "SEAT_TAKEN", "Taken.", json!({}))),
        1_000.0,
    );
    assert_eq!(b.notice(), Some("Taken."));
    assert_eq!(b.message().as_deref(), Some("Taken."));
    // The admin-ended alert replaces it.
    b.on_my_hold(Err(not_found()), 2_000.0, 2_100.0);
    assert_eq!(b.notice(), None);
    assert_eq!(b.message().as_deref(), Some(SEASON_CHANGED));
    let mut b = holding();
    b.forget();
    assert_eq!(b.box_lines(), None);
    assert_eq!(b.message(), None);
    assert_eq!(b.tick(400_000.0), Effects::default());
}

#[test]
fn a_read_while_a_hold_or_release_is_in_flight_is_ignored() {
    let mut b = holding();
    b.click(chosen(3, 8), SeatState::Open, false);
    assert_eq!(
        b.on_my_hold(Err(not_found()), 5_000.0, 5_100.0),
        Effects::default()
    );
    assert!(b.is_held("A", 3, 7));
    assert_eq!(b.alert(), None);
}

#[test]
fn a_tick_without_a_hold_does_nothing() {
    let mut b = PassBox::new();
    assert_eq!(b.tick(1_000.0), Effects::default());
}

// --- SP10: restore, the 5-second read, the admin-ended alert ---

#[test]
fn the_hold_read_on_load_restores_the_seat_and_countdown() {
    let mut b = PassBox::new();
    let e = b.on_my_hold(Ok(hold(H1, 3, 7, 123)), 0.0, 5.0);
    assert_eq!(e, Effects::default());
    assert!(b.is_held("A", 3, 7));
    assert_eq!(b.seconds_left(), 123);
    // A later read of the same hold keeps the countdown going from its own deadline.
    b.tick(10_005.0);
    assert_eq!(b.seconds_left(), 113);
    b.on_my_hold(Ok(hold(H1, 3, 7, 120)), 10_000.0, 10_010.0);
    assert_eq!(b.seconds_left(), 113);
    // No hold: nothing shows.
    let mut empty = PassBox::new();
    assert_eq!(
        empty.on_my_hold(Err(not_found()), 0.0, 5.0),
        Effects::default()
    );
    assert_eq!(empty.box_lines(), None);
    assert_eq!(empty.alert(), None);
}

#[test]
fn a_hold_found_gone_with_time_left_says_the_season_changed_and_reads_it_again() {
    let mut b = holding();
    let e = b.on_my_hold(Err(not_found()), 30_000.0, 30_100.0);
    assert!(e.reload_season);
    assert!(e.refresh_map);
    assert_eq!(b.box_lines(), None);
    assert_eq!(b.alert(), Some(Alert::SeasonChanged));
    assert_eq!(
        SEASON_CHANGED,
        "Your hold ended because the Season changed. Pick a seat again."
    );
    assert_eq!(Alert::SeasonChanged.text(), SEASON_CHANGED);
}

#[test]
fn a_hold_found_gone_at_its_end_is_the_run_out_the_countdown_shows() {
    let mut b = holding();
    let e = b.on_my_hold(Err(not_found()), 298_500.0, 299_000.0);
    assert_eq!(e, Effects::default());
    assert!(b.is_held("A", 3, 7));
    b.tick(299_250.0);
    assert_eq!(b.alert(), Some(Alert::RanOut));
}

#[test]
fn a_read_asked_before_the_last_hold_or_release_is_ignored() {
    let mut b = holding();
    b.click(chosen(3, 8), SeatState::Open, false);
    b.on_hold(Ok(hold(H2, 3, 8, 300)), 50_000.0);
    // Asked at 49 s, before the replacement's answer: it still saw the old hold.
    b.on_my_hold(Ok(hold(H1, 3, 7, 251)), 49_000.0, 50_100.0);
    assert!(b.is_held("A", 3, 8));
    b.on_my_hold(Err(not_found()), 49_000.0, 50_100.0);
    assert!(b.is_held("A", 3, 8));
    assert_eq!(b.alert(), None);
}

#[test]
fn other_failed_hold_reads_change_nothing() {
    let mut b = holding();
    assert_eq!(
        b.on_my_hold(Err(ApiError::Unreachable), 1_000.0, 1_100.0),
        Effects::default()
    );
    assert!(b.is_held("A", 3, 7));
}

// --- SP10: Release seat ---

#[test]
fn release_empties_the_box_and_refreshes_the_map() {
    let mut b = holding();
    assert!(b.release());
    assert!(b.busy());
    let e = b.on_release(Ok(()), 1_000.0);
    assert!(e.refresh_map);
    assert_eq!(b.box_lines(), None);
    assert!(!b.busy());
    assert_eq!(b.alert(), None);
}

#[test]
fn a_refused_release_says_why_and_refreshes_the_map() {
    let mut b = holding();
    b.release();
    let e = b.on_release(Err(refusal(409, "X", "Nope.", json!({}))), 1_000.0);
    assert!(!e.read_hold);
    assert!(e.refresh_map);
    assert_eq!(b.notice(), Some("Nope."));
    let e = {
        b.release();
        b.on_release(
            Err(refusal(401, "UNAUTHENTICATED", "Sign in.", json!({}))),
            2_000.0,
        )
    };
    assert!(e.sign_in);
    assert!(!b.release() || b.busy());
}

// --- SP14: refusals of a hold ---

#[test]
fn a_hold_refused_shows_the_backends_message_and_refreshes_the_map() {
    let mut b = holding();
    b.click(chosen(3, 8), SeatState::Open, false);
    let e = b.on_hold(
        Err(refusal(
            409,
            "SEAT_TAKEN",
            "Section A, Row R3, Seat 8 is taken for Game 2.",
            json!({ "eventId": "e2" }),
        )),
        1_000.0,
    );
    assert!(e.refresh_map);
    assert_eq!(
        b.notice(),
        Some("Section A, Row R3, Seat 8 is taken for Game 2.")
    );
    // A refused replacement keeps the old hold.
    assert!(b.is_held("A", 3, 7));
    assert!(!b.busy());
    // The next click clears the notice.
    b.click(chosen(3, 9), SeatState::Open, false);
    assert_eq!(b.notice(), None);
}

#[test]
fn a_season_gone_or_ended_is_read_again() {
    for (status, code) in [
        (409, "SEASON_NOT_ON_SALE"),
        (404, "NOT_FOUND"),
        (409, "SEASON_SALES_CLOSED"),
    ] {
        let mut b = PassBox::new();
        b.click(chosen(3, 7), SeatState::Open, false);
        let e = b.on_hold(Err(refusal(status, code, "Gone.", json!({}))), 0.0);
        assert!(e.reload_season, "{code}");
        assert!(e.refresh_map, "{code}");
        assert_eq!(b.notice(), Some("Gone."));
    }
}

#[test]
fn a_hold_refused_for_the_limit_starts_the_hold_wait() {
    let mut b = PassBox::new();
    b.click(chosen(3, 7), SeatState::Open, false);
    let e = b.on_hold(
        Err(refusal(
            429,
            "RATE_LIMITED",
            "Too many tries.",
            json!({ "action": "HOLD", "retryAfterSeconds": 2.2 }),
        )),
        0.0,
    );
    assert_eq!(e.hold_wait, Some(3));
    // Nothing to refresh: the HOLD wait shows above the map.
    assert!(!e.refresh_map);
    assert_eq!(b.notice(), None);
}

#[test]
fn a_hold_without_an_answer_says_the_click_didnt_go_through() {
    let mut b = PassBox::new();
    b.click(chosen(3, 7), SeatState::Open, false);
    let e = b.on_hold(Err(ApiError::Unreachable), 0.0);
    assert!(e.read_hold);
    assert!(e.refresh_map);
    assert_eq!(
        b.notice(),
        Some("Your click on Section A, Row R3, Seat 7 didn't go through. Try again.")
    );
    let mut b = PassBox::new();
    b.click(chosen(3, 7), SeatState::Open, false);
    let e = b.on_hold(
        Err(refusal(401, "UNAUTHENTICATED", "Sign in.", json!({}))),
        0.0,
    );
    assert!(e.sign_in);
    assert_eq!(b.notice(), None);
}

// --- SP9, SP11: Buy pass's enable rule and the needs-name line ---

#[test]
fn buy_pass_is_enabled_only_with_a_hold_a_valid_name_and_no_buy_in_flight() {
    let mut name = HolderNameField::default();
    let buy = PassBuy::default();
    assert!(!buy_enabled(true, &name, &buy));
    assert_eq!(
        needs_name(true, &name, &buy, &Waits::default()),
        Some("Enter the name on tickets above to buy.")
    );
    assert_eq!(PASS_NEEDS_NAME_ID, "pass-needs-name");
    name.set("Jordan Lee");
    assert!(buy_enabled(true, &name, &buy));
    assert_eq!(needs_name(true, &name, &buy, &Waits::default()), None);
    // Without a hold (or, general admission, a ticket type) the name isn't the only blocker.
    assert!(!buy_enabled(false, &name, &buy));
    assert_eq!(
        needs_name(false, &HolderNameField::default(), &buy, &Waits::default()),
        None
    );
    // A BUY wait shows its own message.
    let mut waits = Waits::default();
    waits.start(RateLimitedAction::Buy, 3, 0.0);
    assert_eq!(
        needs_name(true, &HolderNameField::default(), &buy, &waits),
        None
    );
    // In flight: disabled, and the name isn't the blocker.
    let mut buy = PassBuy::default();
    buy.press(&Waits::default(), "640.00", || "r-1".into());
    assert!(!buy_enabled(true, &name, &buy));
    assert_eq!(buy_button_text(&buy), "Buying…");
    assert_eq!(buy_button_text(&PassBuy::default()), "Buy pass");
    assert_eq!(
        needs_name(true, &HolderNameField::default(), &buy, &Waits::default()),
        None
    );
}

// --- SP12: the buy ---

fn pass_json(total: &str) -> Value {
    json!({
        "id": "00000000-0000-4000-8000-0000000000aa",
        "seasonId": SEASON,
        "seasonName": "Cardinals 2026\u{2013}27",
        "holderName": "Jordan Lee",
        "seat": { "section": "A", "row": 3, "seat": 7, "rowLabel": "R3", "seatLabel": "7" },
        "levelName": "Lower",
        "tierName": null,
        "totalPrice": total,
        "status": "ACTIVE",
        "createdAt": "2026-11-30T12:01:00.000Z",
        "refundedAt": null,
        "orders": [order("00000000-0000-4000-8000-000000000001", "213.34"),
                   order("00000000-0000-4000-8000-000000000002", "213.33"),
                   order("00000000-0000-4000-8000-000000000003", "213.33")],
    })
}

fn order(event_id: &str, price: &str) -> Value {
    json!({
        "id": format!("{}0", &event_id[..35]),
        "eventId": event_id, "tierId": null, "tierName": null,
        "customerUsername": "customer1", "holderName": "Jordan Lee", "quantity": 1,
        "unitPrice": price, "totalPrice": price, "status": "CONFIRMED",
        "createdAt": "2026-11-30T12:01:00.000Z", "refundedAt": null,
        "seasonPass": { "id": "00000000-0000-4000-8000-0000000000aa", "seasonId": SEASON,
                        "seasonName": "Cardinals 2026\u{2013}27" },
        "tickets": [{ "id": format!("{}1", &event_id[..35]), "code": "AAAA2222BBBB",
                      "status": "VALID", "checkedInAt": null, "price": price,
                      "seat": { "section": "A", "row": 3, "seat": 7, "rowLabel": "R3", "seatLabel": "7" },
                      "levelName": "Lower" }],
    })
}

fn pass(total: &str) -> SeasonPass {
    serde_json::from_value(pass_json(total)).unwrap()
}

#[test]
fn the_buy_body_names_the_holder_the_type_and_the_request() {
    assert_eq!(
        pass_body("Jordan Lee", None, "r-1"),
        json!({ "holderName": "Jordan Lee", "requestId": "r-1" })
    );
    assert_eq!(
        pass_body(" Jordan ", Some("General"), "r-2"),
        json!({ "holderName": " Jordan ", "tierName": "General", "requestId": "r-2" })
    );
}

#[test]
fn one_request_id_per_buy_kept_through_unknown_outcomes_and_new_after_a_refusal() {
    let waits = Waits::default();
    let mut w = Waits::default();
    let mut buy = PassBuy::default();
    let mut n = 0;
    let mut id = || {
        n += 1;
        format!("r-{n}")
    };
    assert_eq!(buy.press(&waits, "640.00", &mut id).as_deref(), Some("r-1"));
    // A second press before the answer sends nothing.
    assert_eq!(buy.press(&waits, "640.00", &mut id), None);
    assert_eq!(
        buy.answer(Err(ApiError::Unreachable), &mut w, 0.0),
        PassOutcome::Unknown
    );
    assert!(buy.shows_unknown());
    // Check again: the same id.
    assert_eq!(buy.press(&waits, "640.00", &mut id).as_deref(), Some("r-1"));
    assert!(buy.shows_unknown());
    let refused = refusal(409, "SEAT_TAKEN", "No.", json!({}));
    assert_eq!(
        buy.answer(Err(refused.clone()), &mut w, 0.0),
        PassOutcome::Refused(refused)
    );
    assert!(!buy.shows_unknown());
    assert_eq!(buy.press(&waits, "640.00", &mut id).as_deref(), Some("r-2"));
    assert_eq!(
        buy.answer(
            Err(refusal(500, "INTERNAL", "Oops.", json!({}))),
            &mut w,
            0.0
        ),
        PassOutcome::Unknown
    );
    assert_eq!(buy.press(&waits, "640.00", &mut id).as_deref(), Some("r-2"));
    assert_eq!(
        buy.answer(Ok(pass("640.00")), &mut w, 0.0),
        PassOutcome::Done
    );
    assert!(buy.done().is_some());
}

/// Spec 042 review: a name or ticket type changed while the outcome is unknown (or a request is
/// in flight) starts no new purchase: Check again sends the first request again, as it was.
#[test]
fn check_again_repeats_the_first_request_whatever_changed_meanwhile() {
    let waits = Waits::default();
    let mut w = Waits::default();
    let mut buy = PassBuy::default();
    let mut n = 0;
    let mut id = || {
        n += 1;
        format!("r-{n}")
    };
    let first = buy.press(&waits, "500.00", &mut id).unwrap();
    // Typed while the request is in flight: nothing changes.
    buy.reset();
    let sent = buy.body(pass_body("Jordan Lee", Some("Floor"), &first));
    assert_eq!(
        buy.answer(Err(ApiError::Unreachable), &mut w, 0.0),
        PassOutcome::Unknown
    );
    // Typed while the outcome is unknown: nothing changes either.
    buy.reset();
    let again = buy.press(&waits, "300.00", &mut id).unwrap();
    assert_eq!(again, "r-1");
    assert_eq!(
        buy.body(pass_body("Someone Else", Some("General"), &again)),
        sent
    );
    assert_eq!(buy.shown_price(), Some("500.00"));
    // Once the outcome is known, a change starts a new purchase.
    let refused = refusal(409, "SOLD_OUT", "No.", json!({}));
    buy.answer(Err(refused), &mut w, 0.0);
    buy.reset();
    let next = buy.press(&waits, "300.00", &mut id).unwrap();
    assert_eq!(next, "r-2");
    let fresh = pass_body("Someone Else", Some("General"), &next);
    assert_eq!(buy.body(fresh.clone()), fresh);
}

#[test]
fn a_buy_refused_for_the_limit_waits_and_keeps_its_id() {
    let mut w = Waits::default();
    let mut buy = PassBuy::default();
    buy.press(&Waits::default(), "640.00", || "r-1".into());
    let limited = refusal(
        429,
        "RATE_LIMITED",
        "Too many.",
        json!({ "action": "BUY", "retryAfterSeconds": 4 }),
    );
    assert_eq!(buy.answer(Err(limited), &mut w, 0.0), PassOutcome::Limited);
    assert_eq!(
        w.text(RateLimitedAction::Buy).as_deref(),
        Some("Too many tries. You can try again in 4 seconds.")
    );
    // While the wait runs, a press sends nothing.
    assert_eq!(buy.press(&w, "640.00", || "r-2".into()), None);
    w.tick(4_000.0);
    assert_eq!(
        buy.press(&w, "640.00", || "r-2".into()).as_deref(),
        Some("r-1")
    );
    assert_eq!(
        buy.answer(
            Err(refusal(401, "UNAUTHENTICATED", "Sign in.", json!({}))),
            &mut w,
            0.0
        ),
        PassOutcome::SignedOut
    );
    // A change to what is bought starts a new purchase.
    buy.reset();
    assert_eq!(
        buy.press(&w, "640.00", || "r-3".into()).as_deref(),
        Some("r-3")
    );
}

#[test]
fn a_buy_refused_as_reservation_required_empties_the_box() {
    let mut b = holding();
    let e = b.on_buy_refused(
        &refusal(
            409,
            "RESERVATION_REQUIRED",
            "Hold a seat first.",
            json!({ "expired": true }),
        ),
        1_000.0,
    );
    assert_eq!(b.box_lines(), None);
    assert_eq!(b.alert(), Some(Alert::RanOut));
    assert!(!e.reload_season);
    assert!(e.refresh_map);
    assert_eq!(b.notice(), None);

    let mut b = holding();
    let e = b.on_buy_refused(
        &refusal(
            409,
            "RESERVATION_REQUIRED",
            "Hold a seat first.",
            json!({ "expired": false }),
        ),
        1_000.0,
    );
    assert_eq!(b.alert(), Some(Alert::SeasonChanged));
    assert!(e.reload_season);
}

#[test]
fn other_buy_refusals_show_the_backends_message() {
    let mut b = holding();
    let e = b.on_buy_refused(
        &refusal(
            409,
            "PASS_LIMIT_REACHED",
            "You already have 1 pass.",
            json!({ "limit": 1, "held": 1 }),
        ),
        1_000.0,
    );
    assert_eq!(b.notice(), Some("You already have 1 pass."));
    assert!(e.refresh_map);
    assert!(b.is_held("A", 3, 7));
    let e = b.on_buy_refused(
        &refusal(
            409,
            "SEASON_SALES_CLOSED",
            "Pass sales for this Season have ended.",
            json!({}),
        ),
        1_000.0,
    );
    assert!(e.reload_season);
    // An answer without the envelope.
    let raw = ApiError::Status(StatusError {
        status: 400,
        code: "VALIDATION_FAILED".into(),
        message: "Request failed with status 400.".into(),
        details: None,
        enveloped: false,
    });
    b.on_buy_refused(&raw, 1_000.0);
    assert_eq!(b.notice(), Some("The purchase was refused."));
}

#[test]
fn refusals_without_the_envelope_say_what_was_refused() {
    let raw = ApiError::Status(StatusError {
        status: 502,
        code: "VALIDATION_FAILED".into(),
        message: "Request failed with status 502.".into(),
        details: None,
        enveloped: false,
    });
    let mut raw4 = raw.clone();
    if let ApiError::Status(s) = &mut raw4 {
        s.status = 400;
    }
    let mut b = holding();
    b.click(chosen(3, 8), SeatState::Open, false);
    b.on_hold(Err(raw4.clone()), 1_000.0);
    assert_eq!(
        b.notice(),
        Some("Section A, Row R3, Seat 8 couldn't be held.")
    );
    b.release();
    let e = b.on_release(Err(raw4), 2_000.0);
    assert!(e.refresh_map);
    assert_eq!(b.notice(), Some("Your seat couldn't be released."));
    // No answer to a release: it is said, and the hold read again.
    b.release();
    assert_eq!(b.message(), None);
    let e = b.on_release(Err(ApiError::Unreachable), 3_000.0);
    assert!(e.read_hold);
    assert!(!e.refresh_map);
    assert_eq!(
        b.notice(),
        Some("Release seat didn't go through. Try again.")
    );
    let _ = raw;
}

// --- SP13: Pass bought ---

fn season() -> Season {
    serde_json::from_value(json!({
        "id": SEASON, "name": "Cardinals 2026\u{2013}27", "sport": "BASKETBALL",
        "team": "Louisville Cardinals", "locationId": "00000000-0000-4000-8000-0000000000b1",
        "venueName": "KFC Yum! Center", "timeZone": "America/New_York",
        "layoutId": "00000000-0000-4000-8000-0000000000d1", "layoutName": "Arena",
        "status": "ON_SALE", "salesEndAt": "2026-12-01T23:00:00.000Z", "singleSalesOpenAt": null,
        "maxPassesPerCustomer": null, "salesOpen": true,
        "publishedAt": "2026-11-01T12:00:00.000Z", "cancelledAt": null,
        "events": [
            { "id": "00000000-0000-4000-8000-000000000001", "name": "Game 1",
              "startsAt": "2026-12-01T23:00:00.000Z", "endsAt": "2026-12-02T01:00:00.000Z", "status": "SCHEDULED" },
            { "id": "00000000-0000-4000-8000-000000000002", "name": "Game 2",
              "startsAt": "2026-12-08T23:00:00.000Z", "endsAt": "2026-12-09T01:00:00.000Z", "status": "SCHEDULED" },
            { "id": "00000000-0000-4000-8000-000000000003", "name": "Game 3",
              "startsAt": "2026-12-15T23:00:00.000Z", "endsAt": "2026-12-16T01:00:00.000Z", "status": "SCHEDULED" },
        ],
        "prices": [{ "levelId": "00000000-0000-4000-8000-00000000aaaa", "levelName": "Lower", "tierName": null, "price": "640.00" }],
        "passesSold": null, "passRevenue": null,
        "createdAt": "2026-11-01T12:00:00.000Z", "updatedAt": "2026-11-01T12:00:00.000Z",
    }))
    .unwrap()
}

#[test]
fn the_confirmation_lists_each_events_ticket() {
    let c = confirmation(&pass("640.00"), &season(), Some("640.00"));
    assert_eq!(c.season_name, "Cardinals 2026\u{2013}27");
    assert_eq!(
        c.seat_or_type.as_deref(),
        Some("Section A, Row R3, Seat 7, Lower")
    );
    assert_eq!(c.holder, "Name on tickets: Jordan Lee");
    assert_eq!(c.total, "Total: $640.00");
    assert_eq!(c.price_changed, None);
    assert_eq!(
        c.lines,
        vec![
            "Game 1 \u{b7} Dec 1, 2026, 6:00 PM EST \u{b7} $213.34".to_string(),
            "Game 2 \u{b7} Dec 8, 2026, 6:00 PM EST \u{b7} $213.33".to_string(),
            "Game 3 \u{b7} Dec 15, 2026, 6:00 PM EST \u{b7} $213.33".to_string(),
        ]
    );
}

#[test]
fn the_confirmation_says_when_the_price_changed() {
    let c = confirmation(&pass("700.00"), &season(), Some("640.00"));
    assert_eq!(
        c.price_changed.as_deref(),
        Some("The price changed to $700.00 before your purchase.")
    );
    // Compared in cents.
    let c = confirmation(&pass("640.00"), &season(), Some("640.0"));
    assert_eq!(c.price_changed, None);
}

#[test]
fn a_general_admission_confirmation_names_the_ticket_type() {
    let mut p = pass_json("300.00");
    p["seat"] = Value::Null;
    p["levelName"] = Value::Null;
    p["tierName"] = json!("General");
    let p: SeasonPass = serde_json::from_value(p).unwrap();
    let c = confirmation(&p, &season(), None);
    assert_eq!(c.seat_or_type.as_deref(), Some("Ticket type: General"));
}

#[test]
fn the_buy_remembers_the_price_shown_at_buy() {
    let mut buy = PassBuy::default();
    let mut w = Waits::default();
    buy.press(&Waits::default(), "640.00", || "r-1".into());
    buy.answer(Ok(pass("700.00")), &mut w, 0.0);
    assert_eq!(buy.shown_price(), Some("640.00"));
}

// --- SP6, SP11: the polling schedule ---

#[test]
fn reads_come_every_second_for_the_section_and_every_5_for_the_rest() {
    assert_eq!(SECTION_EVERY_MS, 1_000);
    assert_eq!(OVERVIEW_EVERY_MS, 5_000);
    assert_eq!(SEASON_EVERY_MS, 5_000);
    assert_eq!(poll_delay_ms(1_000, 0), 1_000);
    assert_eq!(poll_delay_ms(5_000, 0), 5_000);
}

#[test]
fn a_failed_read_backs_off_from_1_second_doubling_to_10() {
    let delays: Vec<u32> = (1..=6).map(|n| poll_delay_ms(5_000, n)).collect();
    assert_eq!(delays, [1_000, 2_000, 4_000, 8_000, 10_000, 10_000]);
    let mut p = Poll::new(SECTION_EVERY_MS);
    assert_eq!(p.next_delay(), 1_000);
    p.failed();
    p.failed();
    assert_eq!(p.next_delay(), 2_000);
    p.ok();
    assert_eq!(p.next_delay(), 1_000);
}

#[test]
fn a_confirmation_line_uses_the_tickets_price_and_names_an_unknown_event_plainly() {
    let mut p = pass_json("640.00");
    p["orders"][0]["eventId"] = json!("00000000-0000-4000-8000-000000000009");
    p["orders"][0]["tickets"][0]["price"] = json!("213.30");
    let p: SeasonPass = serde_json::from_value(p).unwrap();
    let c = confirmation(&p, &season(), None);
    assert_eq!(c.lines[0], "Event \u{b7} $213.30");
}
