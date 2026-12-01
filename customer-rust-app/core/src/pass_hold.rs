//! Spec 042 T043 (parity SP6–SP14; FR-004, FR-006, FR-007, FR-010, FR-013, FR-020 to FR-023,
//! research R8–R10): the Season page's pass hold and buy as pure state, ported from
//! `customer-app/src/use-pass-hold.ts`, `use-season-map.ts` and `components/SeasonPassBox.tsx`.
//! The app feeds it each answer and 250 ms ticks of the monotonic clock (`performance.now()` ms)
//! and draws what it holds: the Your pass box with its countdown and warning, the notice
//! (refusals), the alert (run out, or ended by a change to the Season), and how the held seat
//! shows on the map. [`PassBuy`] is `use-buy.ts` for `buySeasonPass` (`core::buy::Buy` for an
//! order), with the same request-id and unknown-outcome rules.

use serde_json::{Map, Value, json};

use crate::api::client::{ApiError, SeatRef};
use crate::api::types::{PassHold, Season, SeasonPass};
use crate::buy::{RateLimitedAction, Waits, limited_for};
use crate::format::{SeatRef as LabelRef, cents, seat_with_price, usd};
use crate::hold_queue::ChosenSeat;
use crate::holder_name::HolderNameField;
use crate::seating::map_state::SeatState;
use crate::seating::venue_map::{SeatView, ShownState};
use crate::time::format_event_time;

/// SP8: `HoldCountdown`'s 1-minute warning for a pass.
pub const ONE_MINUTE_LEFT: &str = "1 minute left to buy your pass.";
/// SP10: the countdown reached 0, or a buy was refused as run out.
pub const RAN_OUT: &str = "Your hold ran out, so the seat was released. You can hold it again in \
                           2 minutes, or pick another seat now.";
/// SP10, SP14: the hold ended while time was left (an event cancelled, the Season edited).
pub const SEASON_CHANGED: &str = "Your hold ended because the Season changed. Pick a seat again.";
/// SP8: the Your pass box without a hold.
pub const NO_SEAT: &str = "No seat held yet.";
/// SP9: the needs-name line's id, Buy pass's `aria-describedby`.
pub const PASS_NEEDS_NAME_ID: &str = "pass-needs-name";
/// SP6: the open section is read every second …
pub const SECTION_EVERY_MS: u32 = 1_000;
/// … the overview and the pass hold every 5 seconds …
pub const OVERVIEW_EVERY_MS: u32 = 5_000;
/// … and, general admission, the Season every 5 seconds (SP11).
pub const SEASON_EVERY_MS: u32 = 5_000;
/// The countdown's tick.
pub const TICK_MS: u32 = 250;
/// A hold found gone this close to its local deadline is the run-out the countdown is about to
/// show (as the event page's `left <= 2_000`).
const ENDING_SLACK_MS: f64 = 2_000.0;

/// SP6: the wait before the next read: `base` while reads succeed; after `failures` failed reads
/// in a row, the cart's back-off, 1 s doubling to 10 s.
pub fn poll_delay_ms(base: u32, failures: u32) -> u32 {
    if failures == 0 {
        return base;
    }
    let doubled = 1_000u64 << (failures - 1).min(10);
    doubled.min(10_000) as u32
}

/// SP6: one kind of read's schedule.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Poll {
    base: u32,
    failures: u32,
}

impl Poll {
    pub fn new(base: u32) -> Poll {
        Poll { base, failures: 0 }
    }
    pub fn ok(&mut self) {
        self.failures = 0;
    }
    pub fn failed(&mut self) {
        self.failures = self.failures.saturating_add(1);
    }
    pub fn next_delay(&self) -> u32 {
        poll_delay_ms(self.base, self.failures)
    }
}

/// The alert above the Your pass box, shown until the next hold.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Alert {
    RanOut,
    SeasonChanged,
}

impl Alert {
    pub fn text(self) -> &'static str {
        match self {
            Alert::RanOut => RAN_OUT,
            Alert::SeasonChanged => SEASON_CHANGED,
        }
    }
}

/// What the page does after an answer or a tick.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Effects {
    /// Read the overview and the open section again, at once (SP6).
    pub refresh_map: bool,
    /// Read the Season again (`getSeason`), so changed prices, events or state show (SP10, SP14).
    pub reload_season: bool,
    /// Read the pass hold again (`getMyPassHold`).
    pub read_hold: bool,
    /// Start the HOLD wait of this many seconds (SP14, `026`).
    pub hold_wait: Option<u64>,
    /// Back through sign-in.
    pub sign_in: bool,
}

/// What a request in flight is.
#[derive(Clone, Debug, PartialEq, Eq)]
enum InFlight {
    Hold(ChosenSeat),
    Release,
}

/// The one line above the Your pass box (`say` in `use-pass-hold.ts`): a refusal's or a failed
/// request's text, or an alert; each replaces the last, and a click or Release seat clears it.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Message {
    Text(String),
    Alert(Alert),
}

/// SP7–SP10, SP14: the pass hold as the page shows it.
#[derive(Clone, Debug)]
pub struct PassBox {
    hold: Option<PassHold>,
    /// The hold's end by the monotonic clock, from the Backend's `secondsLeft`.
    deadline: Option<f64>,
    seconds_left: u64,
    warning: Option<&'static str>,
    warned: bool,
    message: Option<Message>,
    in_flight: Option<InFlight>,
    /// When the last hold or release was answered: a read asked before it is out of date.
    last_write: f64,
    /// A buy is in flight (or its outcome unknown): it decides the hold's end itself.
    buying: bool,
}

impl Default for PassBox {
    fn default() -> Self {
        PassBox::new()
    }
}

impl PartialEq for PassBox {
    fn eq(&self, other: &Self) -> bool {
        self.hold.as_ref().map(|h| (h.id, h.expires_at))
            == other.hold.as_ref().map(|h| (h.id, h.expires_at))
            && self.deadline == other.deadline
            && self.seconds_left == other.seconds_left
            && self.warning == other.warning
            && self.warned == other.warned
            && self.message == other.message
            && self.in_flight == other.in_flight
            && self.last_write == other.last_write
            && self.buying == other.buying
    }
}

fn same_seat(hold: &PassHold, section: &str, row: u64, seat: u64) -> bool {
    hold.seat.section == section && hold.seat.row.get() == row && hold.seat.seat.get() == seat
}

/// The Backend's message, or `fallback` for an answer without its envelope
/// (`error?.error?.message ?? fallback`).
fn text_of(error: &ApiError, fallback: impl FnOnce() -> String) -> String {
    match error {
        ApiError::Status(e) if e.enveloped => e.message.clone(),
        _ => fallback(),
    }
}

impl PassBox {
    pub fn new() -> PassBox {
        PassBox {
            hold: None,
            deadline: None,
            seconds_left: 0,
            warning: None,
            warned: false,
            message: None,
            in_flight: None,
            last_write: f64::NEG_INFINITY,
            buying: false,
        }
    }

    /// The live pass hold shown.
    pub fn hold(&self) -> Option<&PassHold> {
        self.hold.as_ref()
    }

    /// The countdown's seconds.
    pub fn seconds_left(&self) -> u64 {
        self.seconds_left
    }

    /// The 1-minute warning, once reached.
    pub fn warning(&self) -> Option<&'static str> {
        self.warning
    }

    /// The run-out or Season-changed alert, when it is the line shown.
    pub fn alert(&self) -> Option<Alert> {
        match &self.message {
            Some(Message::Alert(a)) => Some(*a),
            _ => None,
        }
    }

    /// A refusal's (or a failed request's) text, when it is the line shown.
    pub fn notice(&self) -> Option<&str> {
        match &self.message {
            Some(Message::Text(t)) => Some(t),
            _ => None,
        }
    }

    /// SP14: the line above the Your pass box (`p.banner.banner--error[role=alert]`).
    pub fn message(&self) -> Option<String> {
        self.message.as_ref().map(|m| match m {
            Message::Text(t) => t.clone(),
            Message::Alert(a) => a.text().to_string(),
        })
    }

    /// A hold or release is in flight.
    pub fn busy(&self) -> bool {
        self.in_flight.is_some()
    }

    /// A buy is in flight or its outcome unknown: the countdown's end and a hold read finding the
    /// hold gone wait for it (it is bought, or refused as run out).
    pub fn set_buying(&mut self, on: bool) {
        self.buying = on;
    }

    /// Drops the hold without a word, keeping the line shown (the purchase section closed: sales
    /// ended, every event cancelled; the refusal that said so stays above its line).
    pub fn forget(&mut self) {
        self.empty();
    }

    /// The seat held, by its section's name, row and seat (SP6's match).
    pub fn is_held(&self, section: &str, row: u64, seat: u64) -> bool {
        self.hold
            .as_ref()
            .is_some_and(|h| same_seat(h, section, row, seat))
    }

    /// SP8: the box's two lines, `seatWithPrice(seat, levelName, price)` and "For {n} events".
    pub fn box_lines(&self) -> Option<(String, String)> {
        let h = self.hold.as_ref()?;
        let n = h.event_ids.len();
        Some((
            seat_with_price(
                &LabelRef::from_label(&h.seat),
                Some(&h.level_name),
                Some(&h.price),
            ),
            format!("For {n} {}", if n == 1 { "event" } else { "events" }),
        ))
    }

    /// Shows `hold`: the countdown starts only for a new one, never restarts while it lasts.
    fn adopt(&mut self, hold: PassHold, now: f64) {
        let new = self.hold.as_ref().is_none_or(|h| h.id != hold.id) || self.deadline.is_none();
        if new {
            let left = hold.seconds_left.max(0) as u64;
            self.deadline = Some(now + left as f64 * 1000.0);
            self.seconds_left = left;
            self.warned = false;
            self.warning = None;
        }
        self.hold = Some(hold);
    }

    fn empty(&mut self) {
        self.hold = None;
        self.deadline = None;
        self.warning = None;
        self.warned = false;
        self.seconds_left = 0;
    }

    /// SP10, SP14: the hold ended: run out, or ended by a change to the Season (which is then
    /// read again); the map is read again either way.
    fn end(&mut self, why: Alert) -> Effects {
        self.empty();
        self.message = Some(Message::Alert(why));
        Effects {
            refresh_map: true,
            reload_season: why == Alert::SeasonChanged,
            ..Effects::default()
        }
    }

    /// SP7: a click on a seat. Returns the seat to send with `holdSeasonSeat`, or `None` when
    /// nothing is sent: a request in flight, the seat held already, a seat not open, or the HOLD
    /// wait running.
    pub fn click(
        &mut self,
        seat: ChosenSeat,
        state: SeatState,
        hold_waiting: bool,
    ) -> Option<SeatRef> {
        if self.in_flight.is_some()
            || state != SeatState::Open
            || hold_waiting
            || self.is_held(&seat.section, seat.row, seat.seat)
        {
            return None;
        }
        self.message = None;
        let sent = SeatRef {
            section_id: seat.section_id.clone(),
            row: seat.row,
            seat: seat.seat,
        };
        self.in_flight = Some(InFlight::Hold(seat));
        Some(sent)
    }

    /// The answer to `holdSeasonSeat` (`200` or `201` alike).
    pub fn on_hold(&mut self, result: Result<PassHold, ApiError>, now: f64) -> Effects {
        let asked = match self.in_flight.take() {
            Some(InFlight::Hold(seat)) => Some(seat),
            other => {
                self.in_flight = other;
                None
            }
        };
        let label = asked.as_ref().map(ChosenSeat::label).unwrap_or_default();
        let error = match result {
            Ok(hold) => {
                self.last_write = now;
                self.adopt(hold, now);
                self.message = None;
                return Effects {
                    refresh_map: true,
                    ..Effects::default()
                };
            }
            Err(e) => e,
        };
        if matches!(error, ApiError::Unreachable) {
            // No answer: the hold may or may not have gone through; what is true is read again.
            self.message = Some(Message::Text(format!(
                "Your click on {label} didn't go through. Try again."
            )));
            return Effects {
                refresh_map: true,
                read_hold: true,
                ..Effects::default()
            };
        }
        self.last_write = now;
        if let Some(seconds) = limited_for(&error) {
            return Effects {
                hold_wait: Some(seconds),
                ..Effects::default()
            };
        }
        self.refused(&error, || format!("{label} couldn't be held."))
    }

    /// SP14: a refusal of a hold or a buy (not a refusal for the limit, nor the buy's unknown
    /// outcome): the Backend's message above the box, the Season read again when it went off
    /// sale, past its sales end or missing, then the map read again.
    fn refused(&mut self, error: &ApiError, fallback: impl FnOnce() -> String) -> Effects {
        if error.status() == Some(401) {
            return Effects {
                sign_in: true,
                ..Effects::default()
            };
        }
        if error.code() == Some("RESERVATION_REQUIRED") {
            let expired = error
                .details()
                .and_then(|d| d.get("expired"))
                .and_then(Value::as_bool)
                .unwrap_or(false);
            return self.end(if expired {
                Alert::RanOut
            } else {
                Alert::SeasonChanged
            });
        }
        self.message = Some(Message::Text(text_of(error, fallback)));
        Effects {
            refresh_map: true,
            reload_season: season_changed_by(error),
            ..Effects::default()
        }
    }

    /// A refusal of Buy pass (SP14), after [`PassBuy::answer`] said `Refused`.
    pub fn on_buy_refused(&mut self, error: &ApiError, now: f64) -> Effects {
        self.last_write = now;
        self.refused(error, || "The purchase was refused.".into())
    }

    /// SP10: Release seat. `true` when `releaseSeasonSeat` is to be sent.
    pub fn release(&mut self) -> bool {
        if self.in_flight.is_some() || self.hold.is_none() {
            return false;
        }
        self.message = None;
        self.in_flight = Some(InFlight::Release);
        true
    }

    /// The answer to `releaseSeasonSeat`: the box empties and the map is read again.
    pub fn on_release(&mut self, result: Result<(), ApiError>, now: f64) -> Effects {
        if self.in_flight == Some(InFlight::Release) {
            self.in_flight = None;
        }
        let error = match result {
            Ok(()) => {
                self.last_write = now;
                self.empty();
                return Effects {
                    refresh_map: true,
                    ..Effects::default()
                };
            }
            Err(e) => e,
        };
        if matches!(error, ApiError::Unreachable) {
            self.message = Some(Message::Text(
                "Release seat didn't go through. Try again.".into(),
            ));
            return Effects {
                read_hold: true,
                ..Effects::default()
            };
        }
        self.last_write = now;
        if error.status() == Some(401) {
            return Effects {
                sign_in: true,
                ..Effects::default()
            };
        }
        self.message = Some(Message::Text(text_of(&error, || {
            "Your seat couldn't be released.".into()
        })));
        Effects {
            refresh_map: true,
            ..Effects::default()
        }
    }

    /// SP10: `getMyPassHold`'s answer to a read asked at `asked`: `200` restores the box; `404`
    /// empties it, and if it showed a hold with time left, the Season changed: the alert, and the
    /// Season read again. A read asked before the last hold or release, or answered while one is
    /// in flight, is out of date; a buy in flight decides the hold's end itself.
    pub fn on_my_hold(
        &mut self,
        result: Result<PassHold, ApiError>,
        asked: f64,
        now: f64,
    ) -> Effects {
        if asked < self.last_write || self.in_flight.is_some() {
            return Effects::default();
        }
        match result {
            Ok(hold) => {
                self.adopt(hold, now);
                Effects::default()
            }
            Err(e) if e.status() == Some(404) => {
                if self.hold.is_none() || self.buying {
                    return Effects::default();
                }
                let left = self.deadline.map_or(0.0, |d| d - now);
                if left <= ENDING_SLACK_MS {
                    // The run-out the countdown is about to show.
                    self.deadline = Some(now);
                    return Effects::default();
                }
                self.end(Alert::SeasonChanged)
            }
            Err(_) => Effects::default(),
        }
    }

    /// SP8, SP10: one tick: the countdown, a single 1-minute warning, and the run-out (not while
    /// a buy is in flight: it decides itself).
    pub fn tick(&mut self, now: f64) -> Effects {
        let (Some(_), Some(deadline)) = (&self.hold, self.deadline) else {
            return Effects::default();
        };
        let left = ((deadline - now) / 1000.0).ceil().max(0.0) as u64;
        self.seconds_left = left;
        if left > 0 && left <= 60 && !self.warned {
            self.warned = true;
            self.warning = Some(ONE_MINUTE_LEFT);
        }
        if left == 0 && !self.buying {
            return self.end(Alert::RanOut);
        }
        Effects::default()
    }

    /// SP6: how the map shows a seat: the held one `mine` ("held by you"), the one being held
    /// `holding`; only an open seat can be chosen, and none while the HOLD wait runs.
    pub fn seat_view(
        &self,
        section: &str,
        row: u64,
        seat: u64,
        state: SeatState,
        hold_waiting: bool,
    ) -> SeatView {
        if let Some(InFlight::Hold(s)) = &self.in_flight
            && s.section == section
            && s.row == row
            && s.seat == seat
        {
            return SeatView {
                shown: Some(ShownState::Holding),
                disabled: Some(false),
            };
        }
        if self.is_held(section, row, seat) {
            return SeatView {
                shown: Some(ShownState::Mine),
                disabled: Some(false),
            };
        }
        SeatView {
            shown: Some(state.into()),
            disabled: Some(state != SeatState::Open || hold_waiting),
        }
    }
}

/// SP14: refusals after which the page reads the Season again: `404`, `SEASON_NOT_ON_SALE`,
/// `SEASON_SALES_CLOSED` (`seasonChangedBy`).
pub fn season_changed_by(error: &ApiError) -> bool {
    error.status() == Some(404)
        || matches!(
            error.code(),
            Some("SEASON_NOT_ON_SALE" | "SEASON_SALES_CLOSED")
        )
}

/// SP12: `buySeasonPass`' body, `{ holderName, tierName?, requestId }`; the name as typed.
pub fn pass_body(holder_name: &str, tier_name: Option<&str>, request_id: &str) -> Value {
    let mut body = Map::new();
    body.insert("holderName".into(), json!(holder_name));
    if let Some(t) = tier_name {
        body.insert("tierName".into(), json!(t));
    }
    body.insert("requestId".into(), json!(request_id));
    Value::Object(body)
}

/// `BuyPhase` for a pass.
#[derive(Clone, Debug)]
pub enum PassPhase {
    Choosing,
    Confirming { checking: bool },
    Done(Box<SeasonPass>),
    Unknown,
}

/// How an answer ended the buy.
#[derive(Clone, Debug, PartialEq)]
pub enum PassOutcome {
    Done,
    Refused(ApiError),
    Limited,
    Unknown,
    SignedOut,
}

/// SP12: `useBuy` for `buySeasonPass`: one request id per buy, made on the first press and kept
/// (Check again never buys twice); a refusal ends the buy, a refusal for the limit does not.
#[derive(Clone, Debug)]
pub struct PassBuy {
    phase: PassPhase,
    request_id: Option<String>,
    sending: bool,
    from_unknown: bool,
    /// The price shown when Buy pass was pressed (SP13's price-changed line).
    shown_price: Option<String>,
    /// The body the buy's request was first sent with, sent again by Check again.
    sent: Option<Value>,
}

impl Default for PassBuy {
    fn default() -> Self {
        PassBuy {
            phase: PassPhase::Choosing,
            request_id: None,
            sending: false,
            from_unknown: false,
            shown_price: None,
            sent: None,
        }
    }
}

impl PartialEq for PassBuy {
    fn eq(&self, other: &Self) -> bool {
        let phase = |p: &PassPhase| match p {
            PassPhase::Choosing => (0, None),
            PassPhase::Confirming { checking } => (1 + u8::from(*checking), None),
            PassPhase::Done(p) => (3, Some(p.id)),
            PassPhase::Unknown => (4, None),
        };
        phase(&self.phase) == phase(&other.phase)
            && self.request_id == other.request_id
            && self.sending == other.sending
            && self.shown_price == other.shown_price
    }
}

impl PassBuy {
    pub fn phase(&self) -> &PassPhase {
        &self.phase
    }

    /// Buy pass is usable only while choosing.
    pub fn choosing(&self) -> bool {
        matches!(self.phase, PassPhase::Choosing)
    }

    /// The unknown-outcome box shows: the unknown outcome, or Check again running.
    pub fn shows_unknown(&self) -> bool {
        matches!(
            self.phase,
            PassPhase::Unknown | PassPhase::Confirming { checking: true }
        )
    }

    pub fn done(&self) -> Option<&SeasonPass> {
        match &self.phase {
            PassPhase::Done(p) => Some(p),
            _ => None,
        }
    }

    /// The price shown at the last press.
    pub fn shown_price(&self) -> Option<&str> {
        self.shown_price.as_deref()
    }

    /// A press of Buy pass or Check again: the request id to send, or `None` (a request in flight,
    /// or the BUY wait running). `shown_price` is the price on screen.
    pub fn press(
        &mut self,
        waits: &Waits,
        shown_price: &str,
        new_id: impl FnOnce() -> String,
    ) -> Option<String> {
        if self.sending || waits.get(RateLimitedAction::Buy).is_some() {
            return None;
        }
        self.sending = true;
        self.from_unknown = matches!(self.phase, PassPhase::Unknown);
        // Check again repeats the first request, with the price it was pressed at.
        if !self.from_unknown || self.shown_price.is_none() {
            self.shown_price = Some(shown_price.to_string());
        }
        let id = self.request_id.get_or_insert_with(new_id).clone();
        self.phase = PassPhase::Confirming {
            checking: self.from_unknown,
        };
        Some(id)
    }

    /// The answer to the request [`PassBuy::press`] sent.
    pub fn answer(
        &mut self,
        result: Result<SeasonPass, ApiError>,
        waits: &mut Waits,
        now: f64,
    ) -> PassOutcome {
        self.sending = false;
        let error = match result {
            Ok(pass) => {
                self.phase = PassPhase::Done(Box::new(pass));
                return PassOutcome::Done;
            }
            Err(e) => e,
        };
        if let Some(seconds) = limited_for(&error) {
            self.phase = if self.from_unknown {
                PassPhase::Unknown
            } else {
                PassPhase::Choosing
            };
            waits.start(RateLimitedAction::Buy, seconds, now);
            return PassOutcome::Limited;
        }
        match error.status() {
            Some(401) => {
                self.phase = PassPhase::Choosing;
                PassOutcome::SignedOut
            }
            Some(s) if s < 500 => {
                self.request_id = None;
                self.phase = PassPhase::Choosing;
                PassOutcome::Refused(error)
            }
            _ => {
                self.phase = PassPhase::Unknown;
                PassOutcome::Unknown
            }
        }
    }

    /// The body to send for the request [`PassBuy::press`] just allowed: `fresh` (built from the
    /// page now), or, for Check again, the body the buy was first sent with, whatever was changed
    /// on the page meanwhile (spec 042 review: else a second pass could be bought).
    pub fn body(&mut self, fresh: Value) -> Value {
        if self.from_unknown
            && let Some(sent) = &self.sent
        {
            return sent.clone();
        }
        self.sent = Some(fresh.clone());
        fresh
    }

    /// A change to what is bought starts a new buy (a new request id), but not while the outcome
    /// is unknown or a request is in flight: Check again must repeat the same buy.
    pub fn reset(&mut self) {
        if matches!(
            self.phase,
            PassPhase::Unknown | PassPhase::Confirming { .. }
        ) {
            return;
        }
        self.request_id = None;
    }
}

/// SP9, SP11: Buy pass is enabled with a hold (seated) or a ticket type (general admission),
/// a valid name, and no buy in flight.
pub fn buy_enabled(ready: bool, name: &HolderNameField, buy: &PassBuy) -> bool {
    ready && name.valid() && buy.choosing()
}

/// SP9: the needs-name line, while the name is all that keeps Buy pass disabled and no BUY wait
/// shows its own message.
pub fn needs_name(
    ready: bool,
    name: &HolderNameField,
    buy: &PassBuy,
    waits: &Waits,
) -> Option<&'static str> {
    name.needed_to_buy(
        ready && buy.choosing(),
        waits.get(RateLimitedAction::Buy).is_some(),
    )
}

/// Buy pass's text.
pub fn buy_button_text(buy: &PassBuy) -> &'static str {
    if matches!(buy.phase, PassPhase::Confirming { .. }) {
        "Buying…"
    } else {
        "Buy pass"
    }
}

/// SP13: Pass bought's texts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Confirmation {
    pub season_name: String,
    /// The seat (F6, with its level) or "Ticket type: {tierName}".
    pub seat_or_type: Option<String>,
    /// "Name on tickets: {holderName}".
    pub holder: String,
    /// "Total: {totalPrice}".
    pub total: String,
    /// "The price changed to {totalPrice} before your purchase." when it differs from the price
    /// shown at Buy.
    pub price_changed: Option<String>,
    /// "{event name} · {startsAt} · {ticket price}", one per order.
    pub lines: Vec<String>,
}

/// SP13: Pass bought, from the pass, the Season (its events' names and starts), and the price
/// shown at Buy.
pub fn confirmation(pass: &SeasonPass, season: &Season, shown_price: Option<&str>) -> Confirmation {
    let zone = season.time_zone.to_string();
    let seat_or_type = match (&pass.seat, &pass.tier_name) {
        (Some(seat), _) => seat_with_price(
            &LabelRef::from_label(seat),
            pass.level_name.as_deref(),
            None,
        ),
        (None, Some(tier)) => format!("Ticket type: {tier}"),
        (None, None) => String::new(),
    };
    let seat_or_type = Some(seat_or_type).filter(|t| !t.is_empty());
    let total = pass.total_price.as_str();
    let price_changed = shown_price
        .filter(|shown| cents(shown) != cents(total))
        .map(|_| format!("The price changed to {} before your purchase.", usd(total)));
    let lines = pass
        .orders
        .iter()
        .map(|o| {
            // The ticket's own price, else the order's; an event not in the Season read is
            // named plainly, without a time.
            let price = o
                .tickets
                .first()
                .map_or(o.total_price.as_str(), |t| t.price.as_str());
            let mut parts = Vec::new();
            match season.events.iter().find(|e| e.id == o.event_id) {
                Some(e) => {
                    parts.push(e.name.clone());
                    parts.push(format_event_time(e.starts_at, &zone));
                }
                None => parts.push("Event".to_string()),
            }
            parts.push(usd(price));
            parts.join(" \u{b7} ")
        })
        .collect();
    Confirmation {
        season_name: pass.season_name.clone(),
        seat_or_type,
        holder: format!("Name on tickets: {}", pass.holder_name.as_str()),
        total: format!("Total: {}", usd(total)),
        price_changed,
        lines,
    }
}
