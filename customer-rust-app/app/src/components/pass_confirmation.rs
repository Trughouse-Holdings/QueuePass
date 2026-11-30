//! Spec 042 FR-023 (parity SP13, SL16; `customer-app/src/components/PassConfirmation.tsx`): Pass
//! bought, in place of the purchase section: the Season, the seat or ticket type, the name, the
//! total (and the price-changed line when it differs from the price shown at Buy), each event's
//! ticket, and the way to My tickets (`core::pass_hold::confirmation`).

use customer_rust_core::{
    api::types::{Season, SeasonPass},
    pass_hold::confirmation,
};
use leptos::prelude::*;

use crate::components::AppLink;

#[component]
pub fn PassConfirmation(
    pass: SeasonPass,
    season: Season,
    shown_price: Option<String>,
) -> impl IntoView {
    let c = confirmation(&pass, &season, shown_price.as_deref());
    view! {
        <section class="card card--padded" aria-label="Pass bought">
            <h2>"Pass bought"</h2>
            <p>{c.season_name}</p>
            {c.seat_or_type.map(|t| view! { <p>{t}</p> })}
            <p>{c.holder}</p>
            <p>{c.total}</p>
            {c.price_changed.map(|text| view! { <p class="note">{text}</p> })}
            <ul aria-label="Tickets in this pass">
                {c.lines.into_iter().map(|line| view! { <li>{line}</li> }).collect_view()}
            </ul>
            <AppLink href="/my-tickets">"Go to My tickets"</AppLink>
        </section>
    }
}
