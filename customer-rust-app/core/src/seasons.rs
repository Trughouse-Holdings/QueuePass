//! Spec 042 T041 (parity SP1–SP5, SP11, SP15; FR-001 to FR-005, FR-018, research R9, R10, R14):
//! the Season tickets sub-tab's grouping (`customer-app/src/season-groups.ts`), the Season card's
//! and the Season page's texts and states (`pages/SeasonTickets.tsx`, `pages/SeasonPage.tsx`), the
//! general-admission choice (`components/SeasonPassBox.tsx`), and the event page's presale notice
//! (`components/GetTickets.tsx`). Times are in the venue's zone (`020`), prices in `usd`.

use chrono::{DateTime, Utc};

use crate::api::types::{Event, Season, SeasonEventSummaryStatus, Sport};
use crate::format::{cents, usd};
use crate::load::Load;
use crate::time::format_event_time;

/// SP2: the sub-tab's text when nothing is on sale.
pub const EMPTY: &str = "No season tickets are on sale.";
/// SP4: a Season the customer can't see (cancelled, draft, missing).
pub const NOT_ON_SALE: &str = "This Season is no longer on sale.";
/// SP4: the link back to the sub-tab.
pub const ALL_SEASONS: &str = "All season tickets";
pub const ALL_SEASONS_HREF: &str = "/events/seasons";
/// SP4: the events list's accessible name.
pub const EVENTS_LABEL: &str = "Events in this Season";
/// SP5: the line above the seated map.
pub const CHOOSE_ONE_SEAT: &str = "Choose one seat. You get it at every event of this Season.";
/// SP15: the event page's link to the pass.
pub const BUY_A_PASS: &str = "Buy a season pass";

/// SP2: the sports in the contract's order.
pub const SPORTS: [Sport; 6] = [
    Sport::Basketball,
    Sport::Football,
    Sport::Baseball,
    Sport::Soccer,
    Sport::Hockey,
    Sport::Volleyball,
];

/// SP2: a sport's heading, "Other" for Seasons without one.
pub fn sport_name(sport: Option<Sport>) -> &'static str {
    match sport {
        Some(Sport::Basketball) => "Basketball",
        Some(Sport::Football) => "Football",
        Some(Sport::Baseball) => "Baseball",
        Some(Sport::Soccer) => "Soccer",
        Some(Sport::Hockey) => "Hockey",
        Some(Sport::Volleyball) => "Volleyball",
        None => "Other",
    }
}

/// One team's Seasons, in the API's order.
#[derive(Clone, Debug)]
pub struct TeamGroup {
    pub team: String,
    pub seasons: Vec<Season>,
}

/// One sport's group: its teams A to Z; under Other (`sport: None`), its Seasons directly.
#[derive(Clone, Debug)]
pub struct SportGroup {
    pub sport: Option<Sport>,
    /// The h2's text.
    pub name: &'static str,
    /// The h2's id, the section's `aria-labelledby`.
    pub id: String,
    pub teams: Vec<TeamGroup>,
    pub seasons: Vec<Season>,
}

/// SP2: the Seasons whose sales are open, by sport in the contract's order, then team A to Z
/// (ignoring case), each team's Seasons in the API's order; Seasons without a sport last under
/// Other, with no team level. Groups with nothing to show are left out.
pub fn group_seasons(seasons: &[Season]) -> Vec<SportGroup> {
    let open: Vec<&Season> = seasons.iter().filter(|s| s.sales_open).collect();
    let mut groups = Vec::new();
    for sport in SPORTS {
        let mut teams: Vec<TeamGroup> = Vec::new();
        for s in open.iter().filter(|s| s.sport == Some(sport)) {
            let team = s.team.as_ref().map(|t| t.to_string()).unwrap_or_default();
            match teams.iter_mut().find(|g| g.team == team) {
                Some(g) => g.seasons.push((*s).clone()),
                None => teams.push(TeamGroup {
                    team,
                    seasons: vec![(*s).clone()],
                }),
            }
        }
        if teams.is_empty() {
            continue;
        }
        teams.sort_by(|a, b| {
            a.team
                .to_lowercase()
                .cmp(&b.team.to_lowercase())
                .then_with(|| a.team.cmp(&b.team))
        });
        groups.push(group(Some(sport), teams, Vec::new()));
    }
    let other: Vec<Season> = open
        .iter()
        .filter(|s| s.sport.is_none())
        .map(|s| (*s).clone())
        .collect();
    if !other.is_empty() {
        groups.push(group(None, Vec::new(), other));
    }
    groups
}

fn group(sport: Option<Sport>, teams: Vec<TeamGroup>, seasons: Vec<Season>) -> SportGroup {
    let name = sport_name(sport);
    SportGroup {
        sport,
        name,
        id: format!("season-sport-{}", name.to_lowercase()),
        teams,
        seasons,
    }
}

/// The events not cancelled.
pub fn events_on(season: &Season) -> usize {
    season
        .events
        .iter()
        .filter(|e| e.status != SeasonEventSummaryStatus::Cancelled)
        .count()
}

/// Every event of the Season is cancelled (R9).
pub fn all_cancelled(season: &Season) -> bool {
    season
        .events
        .iter()
        .all(|e| e.status == SeasonEventSummaryStatus::Cancelled)
}

/// "1 event", "3 events".
pub fn events_count(n: usize) -> String {
    format!("{n} {}", if n == 1 { "event" } else { "events" })
}

/// SP3: "Season ticket: {n} home games at {venue}" for a sport, "{n} events at {venue}" under
/// Other; `n` counts the events not cancelled.
pub fn season_line(season: &Season) -> String {
    let n = events_on(season);
    if season.sport.is_some() {
        let games = if n == 1 { "home game" } else { "home games" };
        format!("Season ticket: {n} {games} at {}", season.venue_name)
    } else {
        format!("{} at {}", events_count(n), season.venue_name)
    }
}

/// SP3: the pass price, or "{min}–{max}" when the prices differ, compared in whole cents.
pub fn pass_price(season: &Season) -> String {
    let prices: Vec<&str> = season.prices.iter().map(|p| p.price.as_str()).collect();
    let by_cents = |p: &&str| cents(p).unwrap_or(0);
    let (Some(lo), Some(hi)) = (
        prices.iter().copied().min_by_key(by_cents),
        prices.iter().copied().max_by_key(by_cents),
    ) else {
        return String::new();
    };
    if cents(lo) == cents(hi) {
        usd(lo)
    } else {
        format!("{}\u{2013}{}", usd(lo), usd(hi))
    }
}

fn zone(season: &Season) -> String {
    season.time_zone.to_string()
}

fn at(instant: DateTime<Utc>, season: &Season) -> String {
    format_event_time(instant, &zone(season))
}

/// SP3, SP4: when pass sales end, in the venue's zone.
pub fn sales_end(season: &Season) -> String {
    at(season.sales_end_at, season)
}

/// SP3: the Season page's address.
pub fn season_href(season: &Season) -> String {
    format!("{ALL_SEASONS_HREF}/{}", season.id)
}

/// SP4: "{Sport} · {team}", only with a sport.
pub fn team_line(season: &Season) -> Option<String> {
    let sport = season.sport?;
    let team = season
        .team
        .as_ref()
        .map(|t| t.to_string())
        .unwrap_or_default();
    Some(format!("{} \u{b7} {team}", sport_name(Some(sport))))
}

/// SP4: "Single tickets for these events go on sale {time}." while that time is after `now_ms`.
pub fn presale_note(season: &Season, now_ms: i64) -> Option<String> {
    let opens = season.single_sales_open_at?;
    (opens.timestamp_millis() > now_ms).then(|| {
        format!(
            "Single tickets for these events go on sale {}.",
            at(opens, season)
        )
    })
}

/// SP4: one entry of the events list.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SeasonEventLine {
    pub id: String,
    pub href: String,
    pub name: String,
    /// " · {startsAt}", and " · Cancelled" when cancelled.
    pub suffix: String,
}

/// SP4: what follows an event's name: " · {startsAt}" and " · Cancelled" when cancelled.
pub fn event_suffix(starts_at: &str, cancelled: bool, time_zone: &str) -> String {
    let start = crate::format::when(starts_at, Some(time_zone));
    if cancelled {
        format!(" \u{b7} {start} \u{b7} Cancelled")
    } else {
        format!(" \u{b7} {start}")
    }
}

/// SP4: the events list, in the API's order (by `startsAt`).
pub fn events_in_season(season: &Season) -> Vec<SeasonEventLine> {
    let z = zone(season);
    season
        .events
        .iter()
        .map(|e| SeasonEventLine {
            id: e.id.to_string(),
            href: format!("/events/{}", e.id),
            name: e.name.clone(),
            suffix: event_suffix(
                &crate::time::to_iso_string(e.starts_at),
                e.status == SeasonEventSummaryStatus::Cancelled,
                &z,
            ),
        })
        .collect()
}

/// SP5, R9: what the purchase section holds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Purchase {
    /// The map and the Your pass box.
    Seated,
    /// The ticket types (SP11).
    General,
    /// Only this line: every event cancelled (which wins), or sales ended.
    Closed(String),
}

/// SP5: the purchase section's state.
pub fn purchase(season: &Season) -> Purchase {
    if all_cancelled(season) {
        return Purchase::Closed("Every event of this Season has been cancelled.".into());
    }
    if !season.sales_open {
        return Purchase::Closed(format!("Pass sales ended {}.", sales_end(season)));
    }
    if season.layout_id.is_some() {
        Purchase::Seated
    } else {
        Purchase::General
    }
}

/// SP4: what the page shows for its load of the Season.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SeasonPage {
    Loading,
    /// `404`: "This Season is no longer on sale." and "All season tickets".
    NotOnSale,
    /// "Can't reach the QueuePass service." (as the event page).
    Unreachable,
    Shown,
}

impl SeasonPage {
    pub fn of<T>(load: &Load<T>) -> SeasonPage {
        match load {
            Load::Loading => SeasonPage::Loading,
            Load::Missing => SeasonPage::NotOnSale,
            Load::Unreachable => SeasonPage::Unreachable,
            Load::Ok(_) => SeasonPage::Shown,
        }
    }
}

/// SP11: one radio of the Ticket type fieldset.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TicketTypeChoice {
    pub tier_name: String,
    pub price: String,
    /// "{tierName}, {price}".
    pub label: String,
}

/// SP11: one radio per priced ticket type name, in the API's order.
pub fn ticket_type_choices(season: &Season) -> Vec<TicketTypeChoice> {
    season
        .prices
        .iter()
        .filter_map(|p| {
            let name = p.tier_name.as_ref()?.to_string();
            Some(TicketTypeChoice {
                label: format!("{name}, {}", usd(&p.price)),
                tier_name: name,
                price: p.price.to_string(),
            })
        })
        .collect()
}

/// SP11: the first is chosen when there is only one, none otherwise.
pub fn ticket_type_default(season: &Season) -> Option<String> {
    let choices = ticket_type_choices(season);
    match choices.as_slice() {
        [only] => Some(only.tier_name.clone()),
        _ => None,
    }
}

/// SP11: "Total: {price} for {n} events", the events not cancelled.
pub fn ga_total(price: &str, season: &Season) -> String {
    format!(
        "Total: {} for {}",
        usd(price),
        events_count(events_on(season))
    )
}

/// SP15: the event page's Get tickets during a presale.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EventPresale {
    /// "Single tickets on sale from {singleSalesOpenAt}."
    pub text: String,
    /// The Season page, for "Buy a season pass", when the event has a Season.
    pub season_href: Option<String>,
}

/// SP15: while the event's `singleSalesOpenAt` is after `now_ms`, its single tickets are not on
/// sale yet: the text and the link to the pass.
pub fn event_presale(event: &Event, now_ms: i64) -> Option<EventPresale> {
    let opens = event.single_sales_open_at?;
    if opens.timestamp_millis() <= now_ms {
        return None;
    }
    Some(EventPresale {
        text: format!(
            "Single tickets on sale from {}.",
            format_event_time(opens, &event.location.time_zone.to_string())
        ),
        season_href: event
            .season
            .as_ref()
            .map(|s| format!("{ALL_SEASONS_HREF}/{}", s.id)),
    })
}
