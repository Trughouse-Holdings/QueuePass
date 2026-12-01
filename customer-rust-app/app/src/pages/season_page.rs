//! Spec 042 US2, US4 (FR-003 to FR-005, FR-020; parity SP4–SP7, SP11, SP13, SL15, SL16;
//! `customer-app/src/pages/SeasonPage.tsx`, `use-season-map.ts`): one Season: its details, its
//! events, and the purchase section, which offers the map and the Your pass box (seated) or the
//! ticket types (general admission) while pass sales are open, and says why not otherwise
//! (`core::seasons::purchase`). The Season is read on open and again whenever the page learns it
//! changed (a refusal, a hold ended by a change, every 5 seconds for general admission); a read
//! again keeps it on screen until its answer, and a `404` replaces it. The seated map is read
//! again rather than streamed (R8): the open section every second, the overview with the pass
//! hold every 5 seconds, while the page is visible (`poll.rs`).

use customer_rust_core::{
    api::{
        client::ops,
        types::{Season, VenueMap as ApiVenueMap, VenueMapSection as ApiSection},
    },
    hold_queue::ChosenSeat,
    load::Load,
    pass_hold::{OVERVIEW_EVERY_MS, SEASON_EVERY_MS, SECTION_EVERY_MS},
    seasons::{
        ALL_SEASONS, ALL_SEASONS_HREF, CHOOSE_ONE_SEAT, EVENTS_LABEL, NOT_ON_SALE, Purchase,
        SeasonPage as PageState, events_in_season, pass_price, presale_note, purchase, sales_end,
        team_line,
    },
    seating::{
        map_state::{VenueMap as MapData, VenueMapSection},
        venue_map::{ColorBy, MapSeatInfo},
    },
};
use leptos::{prelude::*, task::spawn_local};
use leptos_router::hooks::use_params_map;

use crate::{
    auth::use_auth,
    components::{
        AppLink, ServiceUnreachable,
        pass_confirmation::PassConfirmation,
        season_pass_box::{
            Bought, GeneralPassForm, PassAlert, PassState, PassWait, RateLimitRegion, SeasonPassBox,
        },
    },
    poll::use_poll,
    util::now_ms,
    venue_map::{SectionsList, VenueMap},
};

/// The Sections list heading's id, the map's skip-link target (`useId()` in React).
const SECTIONS_HEADING: &str = "season-sections-heading";

#[component]
pub fn SeasonPage() -> impl IntoView {
    let params = use_params_map();
    let id = Memo::new(move |_| params.with(|p| p.get("id").unwrap_or_default()));
    let auth = use_auth();
    let state: RwSignal<Load<()>> = RwSignal::new(Load::Loading);
    let season: RwSignal<Option<Season>> = RwSignal::new(None);
    let bought: RwSignal<Option<Bought>> = RwSignal::new(None);
    let latest = StoredValue::new(0u64);

    // `useSeason`'s read: only the latest read's answer counts; a failed read again keeps the
    // Season shown.
    let read = move || {
        let api = auth.api();
        let sid = id.get_untracked();
        latest.update_value(|n| *n += 1);
        let mine = latest.get_value();
        async move {
            let result = api.send::<Season>(ops::get_season(&sid)).await;
            if latest.try_get_value() != Some(mine) {
                return true;
            }
            match result {
                Ok(s) => {
                    season.set(Some(s));
                    state.set(Load::Ok(()));
                    true
                }
                Err(e) if e.status() == Some(401) => false,
                Err(e) if e.status() == Some(404) => {
                    // R9: a 404 replaces the Season, so its general-admission read stops (as
                    // React's does).
                    season.set(None);
                    state.set(Load::Missing);
                    true
                }
                Err(_) => {
                    if state.with_untracked(|s| s.ok().is_none()) {
                        state.set(Load::Unreachable);
                    }
                    false
                }
            }
        }
    };
    Effect::new(move |_| {
        id.track();
        state.set(Load::Loading);
        season.set(None);
        bought.set(None);
        spawn_local(async move {
            read().await;
        });
    });
    let reload = Callback::new(move |()| {
        spawn_local(async move {
            read().await;
        });
    });

    let kind = Memo::new(move |_| state.with(PageState::of));
    let shown_purchase = Memo::new(move |_| season.with(|s| s.as_ref().map(purchase)));
    // R10: a general-admission Season is read again every 5 seconds, so its prices stay current.
    let ga_open = Signal::derive(move || {
        shown_purchase.get() == Some(Purchase::General) && bought.with(Option::is_none)
    });
    let _ = use_poll(
        read,
        SEASON_EVERY_MS,
        ga_open,
        Signal::derive(move || format!("season:{}", id.get())),
        false,
    );

    move || match kind.get() {
        PageState::Loading => view! { <p class="loading">"Loading…"</p> }.into_any(),
        PageState::Unreachable => view! { <ServiceUnreachable/> }.into_any(),
        PageState::NotOnSale => view! {
            <section>
                <p>{NOT_ON_SALE}</p>
                <AppLink href=ALL_SEASONS_HREF>{ALL_SEASONS}</AppLink>
            </section>
        }
        .into_any(),
        PageState::Shown => shown(season, shown_purchase, bought, reload).into_any(),
    }
}

/// SP4: the Season's details, presale note, events, and purchase section (or Pass bought).
fn shown(
    season: RwSignal<Option<Season>>,
    shown_purchase: Memo<Option<Purchase>>,
    bought: RwSignal<Option<Bought>>,
    reload: Callback<()>,
) -> impl IntoView {
    let with =
        move |f: fn(&Season) -> String| season.with(|s| s.as_ref().map(f).unwrap_or_default());
    let team = move || season.with(|s| s.as_ref().and_then(team_line));
    let price = move || season.with(|s| s.as_ref().and_then(pass_price));
    let presale = move || {
        season
            .with(|s| s.as_ref().and_then(|s| presale_note(s, now_ms())))
            .map(|text| view! { <p class="note">{text}</p> })
    };
    let events = move || {
        season
            .with(|s| s.as_ref().map(events_in_season).unwrap_or_default())
            .into_iter()
            .map(|e| {
                view! {
                    <li>
                        <AppLink href=e.href>{e.name}</AppLink>
                        {e.suffix}
                    </li>
                }
            })
            .collect_view()
    };
    // SP14: the purchase's state, with the alert line, kept here so the alert stays when the
    // purchase section changes state (sales ended).
    let state = PassState::new(season, bought, reload);
    let purchase_section = move || {
        if let Some(b) = bought.get() {
            let s = season.get_untracked()?;
            return Some(
                view! { <PassConfirmation pass=b.pass season=s shown_price=b.shown_price/> }
                    .into_any(),
            );
        }
        let kind = shown_purchase.get()?;
        let body = match kind {
            Purchase::Closed(text) => {
                // No purchase now: a hold left is no longer shown or counted down.
                state.pass.update(|p| p.forget());
                view! {
                    <PassAlert state/>
                    <p class="note">{text}</p>
                }
                .into_any()
            }
            Purchase::Seated => view! { <SeatedPurchase state/> }.into_any(),
            Purchase::General => view! {
                <RateLimitRegion state/>
                <PassAlert state/>
                <GeneralPassForm state/>
            }
            .into_any(),
        };
        Some(
            view! {
                <section class="card card--padded" aria-labelledby="buy-pass-heading">
                    <h2 id="buy-pass-heading">"Buy a season pass"</h2>
                    {body}
                </section>
            }
            .into_any(),
        )
    };
    view! {
        <section>
            <h1 class="page-title">{move || with(|s| s.name.to_string())}</h1>
            <div class="card">
                <dl>
                    <dt>"Venue"</dt>
                    <dd>
                        <AppLink href=with(|s| format!("/venues/{}", s.location_id))>
                            {move || with(|s| s.venue_name.clone())}
                        </AppLink>
                    </dd>
                    {move || {
                        team()
                            .map(|t| {
                                view! {
                                    <dt>"Team"</dt>
                                    <dd>{t}</dd>
                                }
                            })
                    }}
                    <dt>"Pass sales end"</dt>
                    <dd>{move || with(sales_end)}</dd>
                    {move || {
                        price()
                            .map(|p| {
                                view! {
                                    <dt>"Pass price"</dt>
                                    <dd>{p}</dd>
                                }
                            })
                    }}
                </dl>
            </div>
            {presale}
            <h2>"Events"</h2>
            <ul aria-label=EVENTS_LABEL>{events}</ul>
            {purchase_section}
            <AppLink href=ALL_SEASONS_HREF>{ALL_SEASONS}</AppLink>
        </section>
    }
}

/// SP5–SP7: a seated Season's purchase: the line, the venue map fed by the Season's map (SP6),
/// and the Your pass box (SP8).
#[component]
fn SeatedPurchase(state: PassState) -> impl IntoView {
    let auth = use_auth();
    let season_id = state.season_id.get_value();
    let open_section = RwSignal::new(None::<String>);
    let focus_seats = RwSignal::new(0_u64);
    let map = RwSignal::new(None::<MapData>);
    let failed = RwSignal::new(false);
    let section = RwSignal::new(None::<VenueMapSection>);
    let reading_hold = StoredValue::new(false);

    // SP10: the pass hold, on load and with every overview read; one read at a time.
    let read_hold = Callback::new(move |()| {
        if reading_hold.get_value() {
            return;
        }
        reading_hold.set_value(true);
        spawn_local(async move {
            state.read_hold().await;
            reading_hold.try_set_value(false);
        });
    });
    let map_id = season_id.clone();
    let read_map = move || {
        read_hold.run(());
        let api = auth.api();
        let id = map_id.clone();
        async move {
            match api
                .send::<ApiVenueMap>(ops::get_season_venue_map(&id))
                .await
            {
                Ok(m) => {
                    map.set(Some(MapData::from(m)));
                    failed.set(false);
                    true
                }
                Err(e) if e.status() == Some(401) => false,
                Err(e) if e.status() == Some(404) => {
                    state.apply(customer_rust_core::pass_hold::Effects {
                        reload_season: true,
                        ..Default::default()
                    });
                    false
                }
                Err(_) => {
                    failed.set(true);
                    false
                }
            }
        }
    };
    let map_key = season_id.clone();
    let now_map = use_poll(
        read_map,
        OVERVIEW_EVERY_MS,
        Signal::derive(|| true),
        Signal::derive(move || format!("map:{map_key}")),
        true,
    );
    let section_id = season_id.clone();
    let read_section = move || {
        let open = open_section.get_untracked();
        let api = auth.api();
        let id = section_id.clone();
        async move {
            let Some(open) = open else {
                return true;
            };
            match api
                .send::<ApiSection>(ops::get_season_venue_map_section(&id, &open))
                .await
            {
                Ok(s) => {
                    section.set(Some(VenueMapSection::from(s)));
                    true
                }
                Err(_) => false,
            }
        }
    };
    let key_id = season_id.clone();
    let now_section = use_poll(
        read_section,
        SECTION_EVERY_MS,
        Signal::derive(move || open_section.with(Option::is_some)),
        Signal::derive(move || format!("section:{key_id}:{:?}", open_section.get())),
        true,
    );
    state.set_hooks(
        Callback::new(move |()| {
            now_map.run(());
            now_section.run(());
        }),
        read_hold,
    );
    on_cleanup(move || state.clear_hooks());

    let hold_waiting = move || {
        state.waits.with(|w| {
            w.get(customer_rust_core::buy::RateLimitedAction::Hold)
                .is_some()
        })
    };
    let has_map = Memo::new(move |_| map.with(Option::is_some));
    let map_view = move || {
        if !has_map.get() {
            return if failed.get() {
                view! {
                    <p class="banner banner--error">
                        "The seat map is unavailable right now. Try again later."
                    </p>
                }
                .into_any()
            } else {
                view! { <p class="loading">"Loading the seat map…"</p> }.into_any()
            };
        }
        let first = map.get_untracked().expect("a map");
        let shown_map: Signal<MapData> = Memo::new(move |prev: Option<&MapData>| {
            map.get()
                .unwrap_or_else(|| prev.cloned().unwrap_or_else(|| first.clone()))
        })
        .into();
        let shown_section: Signal<Option<String>> = Memo::new(move |_| {
            let open = open_section.get();
            shown_map.with(|m| open.filter(|id| m.sections.iter().any(|x| &x.section_id == id)))
        })
        .into();
        let open_seats: Signal<Option<VenueMapSection>> = Memo::new(move |_| {
            let open = open_section.get();
            section
                .get()
                .filter(|s| Some(&s.section_id) == open.as_ref())
        })
        .into();
        let seat_view = Callback::new(move |seat: MapSeatInfo| {
            let waiting = hold_waiting();
            state
                .pass
                .with(|p| p.seat_view(&seat.section, seat.row, seat.seat, seat.state, waiting))
        });
        let on_seat = Callback::new(move |seat: MapSeatInfo| {
            let chosen = ChosenSeat {
                section_id: seat.section_id.clone(),
                section: seat.section.clone(),
                row: seat.row,
                seat: seat.seat,
                row_label: Some(seat.row_label.clone()),
                seat_label: Some(seat.seat_label.clone()),
            };
            let waiting = hold_waiting();
            if let Some(send) = state
                .pass
                .try_update(|p| p.click(chosen, seat.state, waiting))
                .flatten()
            {
                state.send_hold(send);
            }
        });
        let on_map_open = Callback::new(move |id: Option<String>| open_section.set(id));
        let on_list_open = Callback::new(move |id: Option<String>| {
            let chosen = id.is_some();
            open_section.set(id);
            if chosen {
                focus_seats.update(|n| *n += 1);
            }
        });
        view! {
            <div class="venue-map-layout">
                <VenueMap
                    map=shown_map
                    color_by=ColorBy::Price
                    open_section_id=shown_section
                    section=open_seats
                    on_open_section=on_map_open
                    seat_view
                    on_seat
                    skip_to=SECTIONS_HEADING
                    focus_seats=Signal::from(focus_seats)
                />
                <SectionsList
                    heading_id=SECTIONS_HEADING
                    map=shown_map
                    open_section_id=shown_section
                    on_open_section=on_list_open
                />
            </div>
        }
        .into_any()
    };
    view! {
        <RateLimitRegion state/>
        <p>{CHOOSE_ONE_SEAT}</p>
        <PassWait state kind=customer_rust_core::buy::RateLimitedAction::Hold/>
        {map_view}
        <PassAlert state/>
        <SeasonPassBox state/>
    }
}
