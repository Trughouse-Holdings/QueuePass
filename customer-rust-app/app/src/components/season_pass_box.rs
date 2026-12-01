//! Spec 042 FR-020 to FR-022 (parity SP8–SP12, SP14; `customer-app/src/components/SeasonPassBox.tsx`,
//! `use-pass-hold.ts`): the Your pass box of a seated Season (the held seat, "For {n} events", the
//! countdown, Name on tickets, [Buy pass, Release seat], the needs-name line and the BUY wait, or
//! the unknown outcome in their place) and the general-admission form (Ticket type, Name on
//! tickets, the total, Buy pass). Every rule is `core::pass_hold`'s; this file sends the calls and
//! draws its state.

use std::time::Duration;

use customer_rust_core::{
    api::{
        client::{SeatRef, ops},
        types::{PassHold, Season, SeasonPass},
    },
    buy::{RateLimitedAction, Waits},
    holder_name::HolderNameField as NameField,
    pass_hold::{
        Effects, NO_SEAT, PASS_NEEDS_NAME_ID, PassBox, PassBuy, PassOutcome, PassPhase,
        buy_button_text, buy_enabled, needs_name, pass_body,
    },
    seasons::{ga_total, ticket_type_choices},
};
use leptos::{prelude::*, task::spawn_local};

use crate::{
    auth::{Auth, use_auth},
    components::{
        AppLink,
        get_tickets::frame::{perf_now, random_uuid},
        hold_countdown::HoldCountdown,
        holder_name_field::HolderNameField,
    },
};

/// A bought pass, with the price shown when Buy pass was pressed (SP13).
#[derive(Clone, Debug)]
pub struct Bought {
    pub pass: SeasonPass,
    pub shown_price: Option<String>,
}

/// What the purchase needs from the seated map: its refresh and the hold read.
#[derive(Clone, Copy, Default)]
struct Hooks {
    refresh_map: Option<Callback<()>>,
    read_hold: Option<Callback<()>>,
}

/// The purchase's state, shared by the map (seated), the box, the general-admission form, and
/// the page's alert line (kept by the page, so it stays when the purchase section closes).
#[derive(Clone, Copy)]
pub struct PassState {
    pub season: RwSignal<Option<Season>>,
    pub season_id: StoredValue<String>,
    pub pass: RwSignal<PassBox>,
    pub buy: RwSignal<PassBuy>,
    pub waits: RwSignal<Waits>,
    pub name: RwSignal<NameField>,
    /// General admission: the ticket type chosen.
    pub tier: RwSignal<Option<String>>,
    pub bought: RwSignal<Option<Bought>>,
    on_season_changed: Callback<()>,
    hooks: StoredValue<Hooks>,
    auth: Auth,
}

impl PassState {
    pub fn new(
        season: RwSignal<Option<Season>>,
        bought: RwSignal<Option<Bought>>,
        on_season_changed: Callback<()>,
    ) -> PassState {
        let season_id = season.with_untracked(|s| s.as_ref().map(|s| s.id.to_string()));
        let state = PassState {
            season,
            season_id: StoredValue::new(season_id.unwrap_or_default()),
            pass: RwSignal::new(PassBox::new()),
            buy: RwSignal::new(PassBuy::default()),
            waits: RwSignal::new(Waits::default()),
            name: RwSignal::new(NameField::default()),
            tier: RwSignal::new(None),
            bought,
            on_season_changed,
            hooks: StoredValue::new(Hooks::default()),
            auth: use_auth(),
        };
        // The countdown's and the waits' 250 ms ticks (SP8, `026`).
        let ticker = set_interval_with_handle(
            move || {
                let now = perf_now();
                state.waits.maybe_update(|w| w.tick(now));
                // Only a change is drawn (the map's seats read the box).
                let mut effects = Effects::default();
                state.pass.maybe_update(|p| {
                    let before = p.clone();
                    effects = p.tick(now);
                    *p != before
                });
                state.apply(effects);
            },
            Duration::from_millis(250),
        )
        .ok();
        on_cleanup(move || {
            if let Some(t) = ticker {
                t.clear();
            }
        });
        // A new hold is a new purchase (a new request id).
        let hold_id = Memo::new(move |_| state.pass.with(|p| p.hold().map(|h| h.id)));
        Effect::watch(
            move || hold_id.get(),
            move |_, _, _| state.buy.update(PassBuy::reset),
            false,
        );
        // As React's HolderNameField, which unmounts with the hold: once no seat is held, the
        // field forgets it was left (its message and aria-invalid go); the name typed stays.
        Effect::watch(
            move || hold_id.get().is_none(),
            move |none, _, _| {
                if *none {
                    state.name.update(|n| {
                        let typed = n.value().to_string();
                        *n = NameField::default();
                        n.set(typed);
                    });
                }
            },
            false,
        );
        state
    }

    /// Spec 042 review: while a buy is confirming or its outcome unknown, what it buys is fixed
    /// (the name and ticket type can't change).
    pub fn locked(&self) -> bool {
        self.buy
            .with(|b| matches!(b.phase(), PassPhase::Confirming { .. } | PassPhase::Unknown))
    }

    /// The seated map's refresh and the hold read, once the map's polls exist.
    pub fn set_hooks(&self, refresh_map: Callback<()>, read_hold: Callback<()>) {
        self.hooks.set_value(Hooks {
            refresh_map: Some(refresh_map),
            read_hold: Some(read_hold),
        });
    }

    /// The seated map is gone.
    pub fn clear_hooks(&self) {
        self.hooks.try_set_value(Hooks::default());
    }

    fn id(&self) -> String {
        self.season_id.get_value()
    }

    /// What an answer or a tick asks the page to do.
    pub fn apply(&self, e: Effects) {
        let hooks = self.hooks.try_get_value().unwrap_or_default();
        if e.refresh_map
            && let Some(cb) = hooks.refresh_map
        {
            cb.run(());
        }
        if e.read_hold
            && let Some(cb) = hooks.read_hold
        {
            cb.run(());
        }
        if e.reload_season {
            self.on_season_changed.run(());
        }
        if let Some(seconds) = e.hold_wait {
            let now = perf_now();
            self.waits
                .update(|w| w.start(RateLimitedAction::Hold, seconds, now));
        }
        if e.sign_in {
            self.auth.sign_in();
        }
    }

    /// SP10: `getMyPassHold`, asked now; its answer to [`PassBox::on_my_hold`].
    pub async fn read_hold(self) {
        let asked = perf_now();
        let api = self.auth.api();
        let result = api
            .send::<PassHold>(ops::get_my_pass_hold(&self.id()))
            .await;
        if result.as_ref().is_err_and(|e| e.status() == Some(401)) {
            return;
        }
        if let Some(e) = self
            .pass
            .try_update(|p| p.on_my_hold(result, asked, perf_now()))
        {
            self.apply(e);
        }
    }

    /// SP7: a hold of `seat` (the box decided it is to be sent).
    pub fn send_hold(self, seat: SeatRef) {
        let api = self.auth.api();
        let id = self.id();
        spawn_local(async move {
            let result = api
                .send_quiet::<PassHold>(ops::hold_season_seat(&id, &seat))
                .await;
            if let Some(e) = self.pass.try_update(|p| p.on_hold(result, perf_now())) {
                self.apply(e);
            }
        });
    }

    /// SP10: Release seat.
    fn release(self) {
        if !self.pass.try_update(PassBox::release).unwrap_or(false) {
            return;
        }
        let api = self.auth.api();
        let id = self.id();
        spawn_local(async move {
            let result = api.send_empty(ops::release_season_seat(&id)).await;
            if let Some(e) = self.pass.try_update(|p| p.on_release(result, perf_now())) {
                self.apply(e);
            }
        });
    }

    /// The price on screen: the hold's (seated) or the chosen type's (general admission).
    fn shown_price(&self) -> Option<String> {
        if let Some(h) = self
            .pass
            .with(|p| p.hold().map(|h| h.price.as_str().to_string()))
        {
            return Some(h);
        }
        let tier = self.tier.get()?;
        self.season.with(|s| {
            s.as_ref().and_then(|s| {
                ticket_type_choices(s)
                    .into_iter()
                    .find(|c| c.tier_name == tier)
                    .map(|c| c.price)
            })
        })
    }

    /// SP12: Buy pass, or Check again (the same request id). `seated`: a refusal refreshes the
    /// map; general admission reads the Season again after any refusal (its prices or what is left
    /// may have changed).
    fn buy_pass(self, seated: bool) {
        let shown = self.shown_price().unwrap_or_default();
        let waits = self.waits.get_untracked();
        let Some(request_id) = self
            .buy
            .try_update(|b| b.press(&waits, &shown, random_uuid))
            .flatten()
        else {
            return;
        };
        self.pass.update(|p| p.set_buying(true));
        let tier = if seated {
            None
        } else {
            self.tier.get_untracked()
        };
        // Check again sends the first request again, as it was (PassBuy::body).
        let fresh = pass_body(
            self.name.with_untracked(|n| n.value().to_string()).as_str(),
            tier.as_deref(),
            &request_id,
        );
        let Some(body) = self.buy.try_update(|b| b.body(fresh)) else {
            return;
        };
        let api = self.auth.api();
        let id = self.id();
        spawn_local(async move {
            let result = api
                .send::<SeasonPass>(ops::buy_season_pass(&id, &body))
                .await;
            let now = perf_now();
            let mut waits = self.waits.get_untracked();
            let Some(outcome) = self.buy.try_update(|b| b.answer(result, &mut waits, now)) else {
                return;
            };
            self.waits.set(waits);
            // Still in progress after an unknown outcome: Check again settles it.
            if outcome != PassOutcome::Unknown {
                self.pass.update(|p| p.set_buying(false));
            }
            match outcome {
                PassOutcome::Done => {
                    // The price shown when the buy was first sent (Check again keeps it), so
                    // SP13's price-changed line compares what was on screen then.
                    let (pass, first_shown) = self.buy.with_untracked(|b| {
                        (b.done().cloned(), b.shown_price().map(str::to_string))
                    });
                    if let Some(pass) = pass {
                        self.bought.set(Some(Bought {
                            pass,
                            shown_price: first_shown.or(Some(shown)),
                        }));
                    }
                }
                PassOutcome::Refused(error) => {
                    if let Some(mut e) = self.pass.try_update(|p| p.on_buy_refused(&error, now)) {
                        if !seated {
                            e.refresh_map = false;
                            e.reload_season = !e.sign_in;
                        }
                        self.apply(e);
                    }
                }
                PassOutcome::Limited | PassOutcome::Unknown | PassOutcome::SignedOut => {}
            }
        });
    }

    /// Whether the buy is ready but for the name: a hold (seated) or a type (general admission).
    fn ready(&self, seated: bool) -> bool {
        if seated {
            self.pass.with(|p| p.hold().is_some())
        } else {
            self.tier.with(Option::is_some)
        }
    }
}

/// Spec 026 FR-011: a wait's countdown, directly above the control it holds back.
#[component]
pub fn PassWait(state: PassState, kind: RateLimitedAction) -> impl IntoView {
    move || {
        state.waits.with(|w| w.text(kind)).map(|text| {
            view! {
                <p class="banner banner--error" aria-live="off">
                    {text}
                </p>
            }
        })
    }
}

/// Spec 026 FR-013: the one live region for refusals for the limit, as on the event page.
#[component]
pub fn RateLimitRegion(state: PassState) -> impl IntoView {
    view! {
        <p class="visually-hidden" aria-live="assertive" aria-atomic="true" data-announces="rate-limit">
            {move || state.waits.with(|w| w.announcement().map(str::to_string))}
        </p>
    }
}

/// SP14: the alert line: a refusal's message, the run-out, or a hold ended by a change.
#[component]
pub fn PassAlert(state: PassState) -> impl IntoView {
    move || {
        state.pass.with(PassBox::message).map(|text| {
            view! {
                <p role="alert" class="banner banner--error">
                    {text}
                </p>
            }
        })
    }
}

/// SP12: the unknown outcome, as the event page and the cart show it, with Check again (the same
/// request id).
fn unknown_box(state: PassState, seated: bool) -> impl IntoView {
    let waiting = move || {
        state
            .waits
            .with(|w| w.get(RateLimitedAction::Buy).is_some())
    };
    view! {
        <div role="alert" class="banner banner--conflict">
            <div class="banner__body">
                <p>"We couldn't confirm whether your order went through."</p>
                <p>
                    "Check again, which never places a second order, or look for it in "
                    <AppLink href="/my-tickets">"My tickets"</AppLink>
                    "."
                </p>
                <PassWait state kind=RateLimitedAction::Buy/>
                <button
                    type="button"
                    class="btn btn--ghost"
                    aria-disabled=move || waiting().then_some("true")
                    on:click=move |_| state.buy_pass(seated)
                >
                    "Check again"
                </button>
            </div>
        </div>
    }
}

/// SP9: the unknown outcome, or [Buy pass (, Release seat)], the needs-name line and the BUY wait.
fn actions(state: PassState, seated: bool) -> impl IntoView {
    let unknown = Memo::new(move |_| state.buy.with(PassBuy::shows_unknown));
    let choosing = move || state.buy.with(PassBuy::choosing);
    let enabled = move || {
        state
            .name
            .with(|n| state.buy.with(|b| buy_enabled(state.ready(seated), n, b)))
    };
    let line = move || {
        state.name.with(|n| {
            state.buy.with(|b| {
                state
                    .waits
                    .with(|w| needs_name(state.ready(seated), n, b, w))
            })
        })
    };
    let buy_waiting = move || {
        state
            .waits
            .with(|w| w.get(RateLimitedAction::Buy).is_some())
    };
    move || {
        if unknown.get() {
            return unknown_box(state, seated).into_any();
        }
        let release = seated.then(|| {
            view! {
                <button
                    type="button"
                    class="btn btn--ghost"
                    disabled=move || !choosing()
                    on:click=move |_| state.release()
                >
                    "Release seat"
                </button>
            }
        });
        view! {
            <div class="form__actions">
                <button
                    type="button"
                    class="btn btn--primary"
                    disabled=move || !enabled()
                    aria-disabled=move || buy_waiting().then_some("true")
                    aria-describedby=move || line().map(|_| PASS_NEEDS_NAME_ID)
                    on:click=move |_| state.buy_pass(seated)
                >
                    {move || state.buy.with(buy_button_text)}
                </button>
                {release}
            </div>
            {move || line().map(|text| view! { <p id=PASS_NEEDS_NAME_ID class="note">{text}</p> })}
            <PassWait state kind=RateLimitedAction::Buy/>
        }
        .into_any()
    }
}

/// SP8: the Your pass box of a seated Season.
#[component]
pub fn SeasonPassBox(state: PassState) -> impl IntoView {
    let held = Memo::new(move |_| state.pass.with(|p| p.hold().is_some()));
    let lines = Memo::new(move |_| state.pass.with(PassBox::box_lines));
    let seconds_left = Signal::derive(move || state.pass.with(PassBox::seconds_left));
    let warning = Signal::derive(move || state.pass.with(PassBox::warning));
    let body = move || {
        if !held.get() {
            return view! { <p>{NO_SEAT}</p> }.into_any();
        }
        view! {
            <p>{move || lines.get().map(|l| l.0).unwrap_or_default()}</p>
            <p>{move || lines.get().map(|l| l.1).unwrap_or_default()}</p>
            <HoldCountdown seconds_left warning/>
            <HolderNameField
                field=state.name
                on_input=Callback::new(move |()| state.buy.update(PassBuy::reset))
                disabled=Signal::derive(move || state.locked())
            />
            {actions(state, true)}
        }
        .into_any()
    };
    view! {
        <section class="note reservation" aria-labelledby="your-pass-heading">
            <h3 id="your-pass-heading">"Your pass"</h3>
            {body}
        </section>
    }
}

/// SP11: a general-admission Season's purchase: Ticket type (one radio per price, the first
/// chosen when there is only one), Name on tickets, the total, and Buy pass.
#[component]
pub fn GeneralPassForm(state: PassState) -> impl IntoView {
    let choices = Memo::new(move |_| {
        state
            .season
            .with(|s| s.as_ref().map(ticket_type_choices).unwrap_or_default())
    });
    // The first is chosen when there is only one; a choice gone from a Season read again is
    // dropped.
    Effect::new(move |_| {
        let list = choices.get();
        let chosen = state.tier.get_untracked();
        if list.len() == 1 && chosen.is_none() {
            state.tier.set(Some(list[0].tier_name.clone()));
        } else if let Some(t) = chosen
            && !list.iter().any(|c| c.tier_name == t)
        {
            state
                .tier
                .set((list.len() == 1).then(|| list[0].tier_name.clone()));
        }
    });
    let total = move || {
        let price = state.shown_price()?;
        state
            .season
            .with(|s| s.as_ref().map(|s| ga_total(&price, s)))
    };
    view! {
        <fieldset>
            <legend>"Ticket type"</legend>
            <For
                each=move || choices.get()
                key=|c| (c.tier_name.clone(), c.label.clone())
                let:choice
            >
                {
                    let name = choice.tier_name.clone();
                    let checked_name = name.clone();
                    view! {
                        <label class="choice">
                            <input
                                type="radio"
                                name="pass-tier"
                                value=name.clone()
                                prop:checked=move || {
                                    state
                                        .tier
                                        .with(|t| t.as_deref() == Some(checked_name.as_str()))
                                }
                                disabled=move || state.locked()
                                on:change=move |_| {
                                    state.tier.set(Some(name.clone()));
                                    state.buy.update(PassBuy::reset);
                                }
                            />
                            " "
                            {choice.label}
                        </label>
                    }
                }
            </For>
        </fieldset>
        <HolderNameField
            field=state.name
            on_input=Callback::new(move |()| state.buy.update(PassBuy::reset))
            disabled=Signal::derive(move || state.locked())
        />
        {move || total().map(|t| view! { <p>{t}</p> })}
        {actions(state, false)}
    }
}
