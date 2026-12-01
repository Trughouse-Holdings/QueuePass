//! Spec 042 FR-001 (parity SP1, SL13; research R14; `customer-app/src/components/EventsTabs.tsx`):
//! the two views of Events, under its heading on `/`, `/events` and `/events/seasons`. The current
//! one has `aria-current="page"` and `subtab--active`; Single tickets keeps no filters.

use leptos::prelude::*;

/// Which view is current.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EventsView {
    Single,
    Seasons,
}

#[component]
pub fn EventsTabs(current: EventsView) -> impl IntoView {
    let tab = move |to: &'static str, which: EventsView, label: &'static str| {
        let on = current == which;
        view! {
            <a
                href=to
                class=if on { "subtab subtab--active" } else { "subtab" }
                aria-current=on.then_some("page")
            >
                {label}
            </a>
        }
    };
    view! {
        <nav aria-label="Events view" class="subtabs">
            {tab("/events", EventsView::Single, "Single tickets")}
            {tab("/events/seasons", EventsView::Seasons, "Season tickets")}
        </nav>
    }
}
