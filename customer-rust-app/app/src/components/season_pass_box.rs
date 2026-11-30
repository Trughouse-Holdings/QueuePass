//! Spec 042 FR-020 to FR-022 (parity SP8–SP12, SP14; `customer-app/src/components/SeasonPassBox.tsx`,
//! `use-pass-hold.ts`): the Your pass box of a seated Season (the held seat, "For {n} events", the
//! countdown, Name on tickets, Buy pass and Release seat, the needs-name line and the BUY wait)
//! and the general-admission form (Ticket type, Name on tickets, the total, Buy pass). Every rule
//! is `core::pass_hold`'s; this file sends the calls and draws its state.

use std::time::Duration;

use customer_rust_core::{
    api::{
        client::{SeatRef, ops},
        types::{PassHold, Season, SeasonPass},
    },
    buy::{RateLimitedAction, Waits},
    holder_name::HolderNameField as NameField,
    pass_hold::{
        Effects, NO_SEAT, PASS_NEEDS_NAME_ID, PassBox, PassBuy, PassOutcome, buy_button_text,
        buy_enabled, needs_name, pass_body,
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

/// What the purchase needs from the page: the map's refresh and the hold read (seated).
#[derive(Clone, Copy, Default)]
struct Hooks {
    refresh_map: Option<Callback<()>>,
    read_hold: Option<Callback<()>>,
}

/// The purchase's state, shared by the map (seated), the box and the general-admission form.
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
                let effects = state.pass.try_update(|p| p.tick(now));
                if let Some(e) = effects {
                    state.apply(e);
                }
            },
            Duration::from_millis(250),
        )
        .ok();
        on_cleanup(move || {
            if let Some(t) = ticker {
                t.clear();
            }
        });
        state
    }

    /// The seated map's refresh and the hold read, once the map's polls exist.
    pub fn set_hooks(&self, refresh_map: Callback<()>, read_hold: Callback<()>) {
        self.hooks.set_value(Hooks {
            refresh_map: Some(refresh_map),
            read_hold: Some(read_hold),
        });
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
        if let Some(h) = self.pass.with(|p| p.hold().map(|h| h.price.to_string())) {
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

    /// SP12: Buy pass, or Check again (the same request id).
    fn buy_pass(self) {
        let shown = self.shown_price().unwrap_or_default();
        let waits = self.waits.get_untracked();
        let Some(request_id) = self
            .buy
            .try_update(|b| b.press(&waits, &shown, random_uuid))
            .flatten()
        else {
            return;
        };
        let tier = self.tier.get_untracked();
        let body = pass_body(
            self.name.with_untracked(|n| n.value().to_string()).as_str(),
            tier.as_deref(),
            &request_id,
        );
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
            match outcome {
                PassOutcome::Done => {
                    let pass = self.buy.with_untracked(|b| b.done().cloned());
                    if let Some(pass) = pass {
                        self.bought.set(Some(Bought {
                            pass,
                            shown_price: Some(shown),
                        }));
                    }
                }
                PassOutcome::Refused(error) => {
                    if let Some(e) = self.pass.try_update(|p| p.on_buy_refused(&error, now)) {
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

/// SP14: the refusal's message, or the run-out or Season-changed alert, above the box.
#[component]
pub fn PassAlerts(state: PassState) -> impl IntoView {
    let notice = move || {
        state
            .pass
            .with(|p| p.notice().map(str::to_string))
            .map(|text| {
                view! {
                    <p role="alert" class="banner banner--error">
                        {text}
                    </p>
                }
            })
    };
    let alert = move || {
        state.pass.with(|p| p.alert()).map(|a| {
            view! {
                <p role="alert" class="banner banner--error">
                    {a.text()}
                </p>
            }
        })
    };
    view! {
        {notice}
        {alert}
    }
}

/// SP12: the unknown outcome, with Check again (the same request id).
fn unknown_box(state: PassState) -> impl IntoView {
    let waiting = move || {
        state
            .waits
            .with(|w| w.get(RateLimitedAction::Buy).is_some())
    };
    view! {
        <div role="alert" class="banner banner--conflict">
            <div class="banner__body">
                <p>"We couldn't confirm whether your pass was bought."</p>
                <p>
                    "Check again, which never buys a second pass, or look for it in "
                    <AppLink href="/my-tickets">"My tickets"</AppLink>
                    "."
                </p>
                <PassWait state kind=RateLimitedAction::Buy/>
                <button
                    type="button"
                    class="btn btn--ghost"
                    aria-disabled=move || waiting().then_some("true")
                    on:click=move |_| state.buy_pass()
                >
                    "Check again"
                </button>
            </div>
        </div>
    }
}

/// SP9: Buy pass (and, seated, Release seat), then the needs-name line and the BUY wait.
fn actions(state: PassState, seated: bool) -> impl IntoView {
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
    let release = seated.then(|| {
        view! {
            <button
                type="button"
                class="btn btn--ghost"
                disabled=move || state.pass.with(PassBox::busy)
                on:click=move |_| state.release()
            >
                "Release seat"
            </button>
        }
    });
    view! {
        <div class="pass-actions">
            <button
                type="button"
                class="btn btn--primary"
                disabled=move || !enabled()
                aria-disabled=move || buy_waiting().then_some("true")
                aria-describedby=move || line().map(|_| PASS_NEEDS_NAME_ID)
                on:click=move |_| state.buy_pass()
            >
                {move || state.buy.with(buy_button_text)}
            </button>
            {release}
        </div>
        {move || line().map(|text| view! { <p id=PASS_NEEDS_NAME_ID class="note">{text}</p> })}
        <PassWait state kind=RateLimitedAction::Buy/>
    }
}

/// SP8: the Your pass box of a seated Season.
#[component]
pub fn SeasonPassBox(state: PassState) -> impl IntoView {
    let held = Memo::new(move |_| state.pass.with(|p| p.hold().is_some()));
    let unknown = Memo::new(move |_| state.buy.with(PassBuy::shows_unknown));
    let lines = Memo::new(move |_| state.pass.with(PassBox::box_lines));
    let seconds_left = Signal::derive(move || state.pass.with(PassBox::seconds_left));
    let warning = Signal::derive(move || state.pass.with(PassBox::warning));
    let body = move || {
        if unknown.get() {
            return unknown_box(state).into_any();
        }
        if !held.get() {
            return view! { <p>{NO_SEAT}</p> }.into_any();
        }
        view! {
            <p>{move || lines.get().map(|l| l.0).unwrap_or_default()}</p>
            <p>{move || lines.get().map(|l| l.1).unwrap_or_default()}</p>
            <HoldCountdown seconds_left warning/>
            <HolderNameField field=state.name/>
            {actions(state, true)}
        }
        .into_any()
    };
    view! {
        <PassAlerts state/>
        <section class="note reservation" aria-labelledby="your-pass-heading">
            <h3 id="your-pass-heading">"Your pass"</h3>
            {body}
        </section>
    }
}

/// SP11: a general-admission Season's purchase: Ticket type, Name on tickets, the total, Buy pass.
#[component]
pub fn GeneralPassForm(state: PassState) -> impl IntoView {
    let choices = Memo::new(move |_| {
        state
            .season
            .with(|s| s.as_ref().map(ticket_type_choices).unwrap_or_default())
    });
    // SP11: the first is chosen when there is only one, none otherwise; a type no longer priced
    // is no longer chosen.
    Effect::new(move |_| {
        let list = choices.get();
        let chosen = state.tier.get_untracked();
        if list.len() == 1 && chosen.is_none() {
            state.tier.set(Some(list[0].tier_name.clone()));
        } else if let Some(t) = chosen
            && !list.iter().any(|c| c.tier_name == t)
        {
            state.tier.set(None);
        }
    });
    let unknown = Memo::new(move |_| state.buy.with(PassBuy::shows_unknown));
    let total = move || {
        let price = state.shown_price()?;
        state
            .season
            .with(|s| s.as_ref().map(|s| ga_total(&price, s)))
    };
    let form = move || {
        if unknown.get() {
            return unknown_box(state).into_any();
        }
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
                                        state.tier.with(|t| t.as_deref() == Some(checked_name.as_str()))
                                    }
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
            />
            {move || total().map(|t| view! { <p>{t}</p> })}
            {actions(state, false)}
        }
        .into_any()
    };
    view! {
        <PassAlerts state/>
        {form}
    }
}
