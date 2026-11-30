//! Spec 042 US1 (FR-002; parity SP2, SP3, SL14; `customer-app/src/pages/SeasonTickets.tsx`): the
//! Seasons whose pass sales are open, by sport in the contract's order, then team A to Z, Seasons
//! without a sport last under "Other" (`core::seasons::group_seasons`). Loading and an unreachable
//! Backend show as on the event list.

use customer_rust_core::{
    api::{client::ApiClient, types::Season},
    load::Load,
    seasons::{EMPTY, SportGroup, group_seasons, pass_price, sales_end, season_href, season_line},
};
use leptos::prelude::*;

use crate::{
    components::{
        AppLink, ServiceUnreachable,
        events_tabs::{EventsTabs, EventsView},
    },
    load::use_load,
};

#[component]
pub fn SeasonTickets() -> impl IntoView {
    let load = use_load(
        || (),
        |api: ApiClient, ()| async move { api.list_seasons().await },
    );
    let state = move || {
        load.with(|l| match l {
            Load::Loading => view! { <p class="loading">"Loading…"</p> }.into_any(),
            Load::Unreachable | Load::Missing => view! { <ServiceUnreachable/> }.into_any(),
            Load::Ok(seasons) => {
                let groups = group_seasons(seasons);
                if groups.is_empty() {
                    view! { <p>{EMPTY}</p> }.into_any()
                } else {
                    groups
                        .into_iter()
                        .map(sport_group)
                        .collect_view()
                        .into_any()
                }
            }
        })
    };
    view! {
        <section>
            <h1 class="page-title">"Events"</h1>
            <EventsTabs current=EventsView::Seasons/>
            {state}
        </section>
    }
}

/// SP2: one sport's section, its teams (h3) each with their cards; Other's cards directly.
fn sport_group(g: SportGroup) -> impl IntoView {
    let id = g.id.clone();
    let labelled_by = g.id.clone();
    let body = if g.sport.is_some() {
        g.teams
            .into_iter()
            .map(|t| {
                view! {
                    <div>
                        <h3>{t.team}</h3>
                        {season_cards(t.seasons, 4)}
                    </div>
                }
            })
            .collect_view()
            .into_any()
    } else {
        season_cards(g.seasons, 3).into_any()
    };
    view! {
        <section aria-labelledby=labelled_by>
            <h2 id=id>{g.name}</h2>
            {body}
        </section>
    }
}

/// SP3: a team's (or Other's) Seasons as cards, side by side, one column on a phone.
fn season_cards(seasons: Vec<Season>, level: u8) -> impl IntoView {
    view! {
        <ul class="card-grid">
            {seasons
                .into_iter()
                .map(|s| view! { <li>{season_card(s, level)}</li> })
                .collect_view()}
        </ul>
    }
}

/// SP3: one Season: its name linked to its page (an h4 under a team, an h3 under Other), its
/// games line, and its pass price and when pass sales end, in the venue's zone.
fn season_card(s: Season, level: u8) -> impl IntoView {
    let heading_id = format!("season-{}", s.id);
    let name = s.name.to_string();
    let link = view! {
        <AppLink href=season_href(&s) class="tap">
            {name}
        </AppLink>
    };
    let heading = if level == 3 {
        view! { <h3 id=heading_id.clone() class="season-card__title">{link}</h3> }.into_any()
    } else {
        view! { <h4 id=heading_id.clone() class="season-card__title">{link}</h4> }.into_any()
    };
    let price = pass_price(&s).map(|p| {
        view! {
            <dt>"Pass price"</dt>
            <dd>{p}</dd>
        }
    });
    view! {
        <article class="card card--padded season-card" aria-labelledby=heading_id>
            {heading}
            <p>{season_line(&s)}</p>
            <dl class="season-card__facts">
                {price}
                <dt>"Pass sales end"</dt>
                <dd>{sales_end(&s)}</dd>
            </dl>
        </article>
    }
}
