//! Spec 042 T040 (parity SP1–SP5, SP11, SP13, SP15, SP16; FR-001 to FR-005, FR-018, FR-024):
//! the Season tickets sub-tab's grouping and card texts (T028's cases of
//! `customer-app/test/season-groups.test.ts`), the Season page's states and texts (SP4, SP5,
//! research R9), the general-admission choice (SP11), the event page's presale notice (SP15), My
//! tickets' Season pass entry (SP16), and the seven pass operations and the two Season reads, as
//! the React app sends them (T041).

use customer_rust_core::api::client::{Body, Method, SeatRef, ops};
use customer_rust_core::api::types::{Event, MyOrder, Season};
use customer_rust_core::format::when;
use customer_rust_core::my_tickets::season_pass_name;
use customer_rust_core::seasons::{
    ALL_SEASONS, ALL_SEASONS_HREF, CHOOSE_ONE_SEAT, EMPTY, EVENTS_LABEL, NOT_ON_SALE, Purchase,
    SeasonPage, TicketTypeChoice, all_cancelled, event_suffix, events_in_season, ga_total,
    group_seasons, pass_price, presale_note, purchase, sales_end, season_href, season_line,
    sport_name, team_line, ticket_type_choices, ticket_type_default,
};
use serde_json::{Value, json};

const NY: &str = "America/New_York";
/// 2026-11-30T12:00:00Z, the tests' "now".
const NOW: i64 = 1_796_040_000_000;

fn merge(base: &mut Value, over: Value) {
    for (k, v) in over.as_object().unwrap() {
        base[k] = v.clone();
    }
}

fn event(id: u32, status: &str) -> Value {
    json!({
        "id": format!("00000000-0000-4000-8000-0000000000{id:02}"),
        "name": format!("Game {id}"),
        "startsAt": format!("2026-12-{id:02}T23:00:00.000Z"),
        "endsAt": format!("2026-12-{id:02}T23:59:00.000Z"),
        "status": status,
    })
}

fn level_price(name: &str, price: &str) -> Value {
    json!({
        "levelId": "00000000-0000-4000-8000-00000000aaaa",
        "levelName": name, "tierName": null, "price": price,
    })
}

fn tier_price(name: &str, price: &str) -> Value {
    json!({ "levelId": null, "levelName": null, "tierName": name, "price": price })
}

/// A seated Basketball Season on sale, three events, one price level.
fn season_json(n: u32, over: Value) -> Value {
    let mut s = json!({
        "id": format!("00000000-0000-4000-8000-00000000c{n:03}"),
        "name": format!("Season {n}"),
        "sport": "BASKETBALL",
        "team": "Louisville Cardinals",
        "locationId": "00000000-0000-4000-8000-0000000000b1",
        "venueName": "KFC Yum! Center",
        "timeZone": NY,
        "layoutId": "00000000-0000-4000-8000-0000000000d1",
        "layoutName": "Arena",
        "status": "ON_SALE",
        "salesEndAt": "2026-12-01T23:00:00.000Z",
        "singleSalesOpenAt": null,
        "maxPassesPerCustomer": null,
        "salesOpen": true,
        "publishedAt": "2026-11-01T12:00:00.000Z",
        "cancelledAt": null,
        "events": [event(1, "SCHEDULED"), event(2, "SCHEDULED"), event(3, "SCHEDULED")],
        "prices": [level_price("Lower", "640.00")],
        "passesSold": null,
        "passRevenue": null,
        "createdAt": "2026-11-01T12:00:00.000Z",
        "updatedAt": "2026-11-01T12:00:00.000Z",
    });
    merge(&mut s, over);
    s
}

fn season(n: u32, over: Value) -> Season {
    serde_json::from_value(season_json(n, over)).unwrap()
}

fn names(seasons: &[Season]) -> Vec<String> {
    seasons.iter().map(|s| s.name.to_string()).collect()
}

// --- SP2: grouping (T028's cases) ---

#[test]
fn sports_come_in_the_contracts_order_with_other_last() {
    let list = vec![
        season(1, json!({ "sport": null, "team": null })),
        season(2, json!({ "sport": "VOLLEYBALL", "team": "Spikers" })),
        season(3, json!({ "sport": "FOOTBALL", "team": "Bears" })),
        season(4, json!({ "sport": "BASKETBALL", "team": "Cats" })),
        season(5, json!({ "sport": "HOCKEY", "team": "Ice" })),
        season(6, json!({ "sport": "BASEBALL", "team": "Bats" })),
        season(7, json!({ "sport": "SOCCER", "team": "Kicks" })),
    ];
    let groups = group_seasons(&list);
    let headings: Vec<&str> = groups.iter().map(|g| g.name).collect();
    assert_eq!(
        headings,
        [
            "Basketball",
            "Football",
            "Baseball",
            "Soccer",
            "Hockey",
            "Volleyball",
            "Other"
        ]
    );
    // Other has no team level; its Seasons sit directly under it.
    let other = groups.last().unwrap();
    assert!(other.sport.is_none());
    assert!(other.teams.is_empty());
    assert_eq!(names(&other.seasons), ["Season 1"]);
    // A sport's Seasons sit under their team.
    assert!(groups[0].seasons.is_empty());
    assert_eq!(groups[0].teams.len(), 1);
}

#[test]
fn teams_go_a_to_z_ignoring_case_and_keep_the_apis_order_inside() {
    let list = vec![
        season(1, json!({ "team": "cats" })),
        season(2, json!({ "team": "Arrows" })),
        season(3, json!({ "team": "Bears" })),
        season(4, json!({ "team": "cats" })),
        season(5, json!({ "team": "Arrows" })),
    ];
    let groups = group_seasons(&list);
    assert_eq!(groups.len(), 1);
    let teams: Vec<&str> = groups[0].teams.iter().map(|t| t.team.as_str()).collect();
    assert_eq!(teams, ["Arrows", "Bears", "cats"]);
    assert_eq!(names(&groups[0].teams[0].seasons), ["Season 2", "Season 5"]);
    assert_eq!(names(&groups[0].teams[2].seasons), ["Season 1", "Season 4"]);
}

#[test]
fn only_seasons_with_sales_open_are_listed_and_empty_groups_are_dropped() {
    let list = vec![
        season(1, json!({ "salesOpen": false })),
        season(2, json!({ "sport": "FOOTBALL", "team": "Bears" })),
        season(
            3,
            json!({ "sport": null, "team": null, "salesOpen": false }),
        ),
    ];
    let groups = group_seasons(&list);
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].name, "Football");
    assert_eq!(groups[0].id, "sport-FOOTBALL");
    assert!(group_seasons(&[season(1, json!({ "salesOpen": false }))]).is_empty());
    assert!(group_seasons(&[]).is_empty());
    assert_eq!(EMPTY, "No season tickets are on sale.");
}

#[test]
fn group_heading_ids_are_unique_per_sport() {
    let groups = group_seasons(&[
        season(1, json!({ "sport": null, "team": null })),
        season(2, json!({})),
    ]);
    let ids: Vec<&str> = groups.iter().map(|g| g.id.as_str()).collect();
    assert_eq!(ids, ["sport-BASKETBALL", "sport-OTHER"]);
    assert_eq!(sport_name(None), "Other");
}

// --- SP3: the card ---

#[test]
fn a_sport_cards_line_counts_the_home_games_not_cancelled() {
    let s = season(
        1,
        json!({ "events": [event(1, "SCHEDULED"), event(2, "CANCELLED"), event(3, "SCHEDULED")] }),
    );
    assert_eq!(
        season_line(&s),
        "Season ticket: 2 home games at KFC Yum! Center"
    );
    let one = season(
        2,
        json!({ "events": [event(1, "SCHEDULED"), event(2, "CANCELLED")] }),
    );
    assert_eq!(
        season_line(&one),
        "Season ticket: 1 home game at KFC Yum! Center"
    );
}

#[test]
fn an_other_cards_line_counts_events() {
    let s = season(1, json!({ "sport": null, "team": null }));
    assert_eq!(season_line(&s), "3 events at KFC Yum! Center");
    let one = season(
        2,
        json!({ "sport": null, "team": null, "events": [event(1, "SCHEDULED")] }),
    );
    assert_eq!(season_line(&one), "1 event at KFC Yum! Center");
}

#[test]
fn the_pass_price_is_one_price_or_a_range_in_cents() {
    assert_eq!(
        pass_price(&season(1, json!({}))).as_deref(),
        Some("$640.00")
    );
    let same = season(
        2,
        json!({ "prices": [level_price("Lower", "640.00"), level_price("Upper", "640.00")] }),
    );
    assert_eq!(pass_price(&same).as_deref(), Some("$640.00"));
    // Compared in whole cents, not as text ("95.00" > "1200.00" as text).
    let range = season(
        3,
        json!({ "prices": [level_price("Lower", "1200.00"), level_price("Upper", "95.00")] }),
    );
    assert_eq!(
        pass_price(&range).as_deref(),
        Some("$95.00\u{2013}$1,200.00")
    );
    // Without prices, the entry is left out.
    let none = season(4, json!({ "prices": [] }));
    assert_eq!(pass_price(&none), None);
}

#[test]
fn the_cards_sales_end_and_link_are_the_seasons() {
    let s = season(1, json!({}));
    assert_eq!(sales_end(&s), when("2026-12-01T23:00:00.000Z", Some(NY)));
    assert_eq!(sales_end(&s), "Dec 1, 2026, 6:00 PM EST");
    assert_eq!(
        season_href(&s),
        "/events/seasons/00000000-0000-4000-8000-00000000c001"
    );
}

// --- SP4: the Season page ---

#[test]
fn the_page_texts_are_the_parity_rows() {
    assert_eq!(NOT_ON_SALE, "This Season is no longer on sale.");
    assert_eq!(ALL_SEASONS, "All season tickets");
    assert_eq!(ALL_SEASONS_HREF, "/events/seasons");
    assert_eq!(EVENTS_LABEL, "Events in this Season");
    assert_eq!(
        CHOOSE_ONE_SEAT,
        "Choose one seat. You get it at every event of this Season."
    );
}

#[test]
fn the_team_line_shows_only_with_a_sport() {
    assert_eq!(
        team_line(&season(1, json!({}))).as_deref(),
        Some("Basketball \u{b7} Louisville Cardinals")
    );
    assert_eq!(
        team_line(&season(
            1,
            json!({ "sport": "VOLLEYBALL", "team": "Spikers" })
        ))
        .as_deref(),
        Some("Volleyball \u{b7} Spikers")
    );
    assert_eq!(
        team_line(&season(1, json!({ "sport": null, "team": null }))),
        None
    );
}

#[test]
fn the_presale_note_shows_while_single_sales_open_later() {
    let later = season(
        1,
        json!({ "singleSalesOpenAt": "2026-12-01T17:00:00.000Z" }),
    );
    assert_eq!(
        presale_note(&later, NOW).as_deref(),
        Some("Single tickets for these events go on sale Dec 1, 2026, 12:00 PM EST.")
    );
    let past = season(
        1,
        json!({ "singleSalesOpenAt": "2026-11-30T11:59:59.000Z" }),
    );
    assert_eq!(presale_note(&past, NOW), None);
    // At the instant itself single tickets are on sale.
    let now = season(
        1,
        json!({ "singleSalesOpenAt": "2026-11-30T12:00:00.000Z" }),
    );
    assert_eq!(presale_note(&now, NOW), None);
    assert_eq!(presale_note(&season(1, json!({})), NOW), None);
}

#[test]
fn each_event_shows_its_start_and_cancelled_ones_are_marked() {
    let s = season(
        1,
        json!({ "events": [event(1, "SCHEDULED"), event(2, "CANCELLED")] }),
    );
    let shown = events_in_season(&s);
    assert_eq!(shown.len(), 2);
    assert_eq!(
        shown[0].href,
        "/events/00000000-0000-4000-8000-000000000001"
    );
    assert_eq!(shown[0].name, "Game 1");
    assert_eq!(shown[0].suffix, " \u{b7} Dec 1, 2026, 6:00 PM EST");
    assert_eq!(
        shown[1].suffix,
        " \u{b7} Dec 2, 2026, 6:00 PM EST \u{b7} Cancelled"
    );
    assert_eq!(
        event_suffix("2026-12-02T23:00:00.000Z", true, NY),
        shown[1].suffix
    );
}

// --- SP5, R9: the purchase section's state ---

#[test]
fn an_open_seated_season_offers_the_map_and_a_general_admission_one_the_ticket_types() {
    assert_eq!(purchase(&season(1, json!({}))), Purchase::Seated);
    let ga = season(
        1,
        json!({ "layoutId": null, "layoutName": null, "prices": [tier_price("General", "300.00")] }),
    );
    assert_eq!(purchase(&ga), Purchase::General);
}

#[test]
fn sales_ended_shows_only_the_ended_line() {
    let s = season(1, json!({ "salesOpen": false }));
    assert_eq!(
        purchase(&s),
        Purchase::Closed("Pass sales ended Dec 1, 2026, 6:00 PM EST.".into())
    );
}

#[test]
fn every_event_cancelled_wins_over_sales_ended() {
    let all = json!([event(1, "CANCELLED"), event(2, "CANCELLED")]);
    let s = season(1, json!({ "events": all.clone() }));
    assert!(all_cancelled(&s));
    assert_eq!(
        purchase(&s),
        Purchase::Closed("Every event of this Season has been cancelled.".into())
    );
    let ended = season(1, json!({ "events": all, "salesOpen": false }));
    assert_eq!(
        purchase(&ended),
        Purchase::Closed("Every event of this Season has been cancelled.".into())
    );
    assert!(!all_cancelled(&season(1, json!({}))));
}

#[test]
fn the_page_state_follows_the_load() {
    use customer_rust_core::api::client::{ApiError, StatusError};
    use customer_rust_core::load::Load;
    let missing = Load::<Season>::from_result(Err(ApiError::Status(StatusError {
        status: 404,
        code: "NOT_FOUND".into(),
        message: "No such Season.".into(),
        details: None,
        enveloped: true,
    })));
    assert_eq!(SeasonPage::of(&missing), SeasonPage::NotOnSale);
    assert_eq!(
        SeasonPage::of(&Load::<Season>::Loading),
        SeasonPage::Loading
    );
    assert_eq!(
        SeasonPage::of(&Load::<Season>::Unreachable),
        SeasonPage::Unreachable
    );
    assert_eq!(
        SeasonPage::of(&Load::Ok(season(1, json!({})))),
        SeasonPage::Shown
    );
}

// --- SP11: general admission ---

#[test]
fn general_admission_lists_each_priced_name_and_chooses_only_a_lone_one() {
    let two = season(
        1,
        json!({ "layoutId": null, "prices": [tier_price("General", "300.00"), tier_price("VIP", "1250.50")] }),
    );
    assert_eq!(
        ticket_type_choices(&two),
        vec![
            TicketTypeChoice {
                tier_name: "General".into(),
                price: "300.00".into(),
                label: "General, $300.00".into(),
            },
            TicketTypeChoice {
                tier_name: "VIP".into(),
                price: "1250.50".into(),
                label: "VIP, $1,250.50".into(),
            },
        ]
    );
    assert_eq!(ticket_type_default(&two), None);
    let one = season(
        1,
        json!({ "layoutId": null, "prices": [tier_price("General", "300.00")] }),
    );
    assert_eq!(ticket_type_default(&one).as_deref(), Some("General"));
}

#[test]
fn the_general_admission_total_counts_the_events_not_cancelled() {
    let s = season(
        1,
        json!({ "events": [event(1, "SCHEDULED"), event(2, "CANCELLED"), event(3, "SCHEDULED")] }),
    );
    assert_eq!(ga_total("300.00", &s), "Total: $300.00 for 2 events");
    let one = season(
        1,
        json!({ "events": [event(1, "SCHEDULED"), event(2, "CANCELLED")] }),
    );
    assert_eq!(ga_total("300.00", &one), "Total: $300.00 for 1 event");
}

// --- SP15: the event page during a presale ---

fn event_json(over: Value) -> Event {
    let mut e: Value =
        serde_json::from_str(include_str!("fixtures/api/Event.json")).expect("the fixture");
    merge(&mut e, over);
    serde_json::from_value(e).unwrap()
}

#[test]
fn the_event_page_offers_no_single_tickets_during_a_presale() {
    use customer_rust_core::seasons::{BUY_A_PASS, event_presale};
    let e = event_json(json!({
        "singleSalesOpenAt": "2026-12-01T17:00:00.000Z",
        "season": { "id": "00000000-0000-4000-8000-00000000c001", "name": "Season 1" },
    }));
    let p = event_presale(&e, NOW).unwrap();
    assert_eq!(
        p.text,
        "Single tickets on sale from Dec 1, 2026, 12:00 PM EST."
    );
    assert_eq!(
        p.season_href.as_deref(),
        Some("/events/seasons/00000000-0000-4000-8000-00000000c001")
    );
    assert_eq!(BUY_A_PASS, "Buy a season pass");
    // Without a Season, no link.
    let alone = event_json(json!({ "singleSalesOpenAt": "2026-12-01T17:00:00.000Z" }));
    assert_eq!(event_presale(&alone, NOW).unwrap().season_href, None);
    // Once the time has come, or with none, the panel is as before.
    let past = event_json(json!({ "singleSalesOpenAt": "2026-11-30T11:00:00.000Z" }));
    assert_eq!(event_presale(&past, NOW), None);
    assert_eq!(event_presale(&event_json(json!({})), NOW), None);
}

// --- SP16: My tickets ---

#[test]
fn an_order_bought_on_a_pass_names_its_season() {
    let order = |season_pass: Value| -> MyOrder {
        serde_json::from_value(json!({
            "id": "00000000-0000-4000-8000-0000000000f1",
            "eventId": "00000000-0000-4000-8000-0000000000e1",
            "tierId": null, "tierName": null, "customerUsername": "customer1",
            "holderName": "Jordan Lee", "quantity": 1, "unitPrice": "213.34", "totalPrice": "213.34",
            "status": "CONFIRMED", "createdAt": "2026-10-03T15:00:00.000Z", "refundedAt": null,
            "seasonPass": season_pass, "tickets": [],
            "event": {
                "id": "00000000-0000-4000-8000-0000000000e1", "name": "Game 1",
                "startsAt": "2026-12-01T23:00:00.000Z", "endsAt": "2026-12-02T02:00:00.000Z",
                "doorsOpenAt": "2026-12-01T22:00:00.000Z", "status": "SCHEDULED",
                "checkInDetailsRemovedAt": null,
                "location": { "id": "00000000-0000-4000-8000-0000000000b1", "name": "Alpha Arena",
                              "address": "1 ARENA PLAZA", "timeZone": NY },
            },
        }))
        .unwrap()
    };
    let pass = order(json!({
        "id": "00000000-0000-4000-8000-0000000000a9",
        "seasonId": "00000000-0000-4000-8000-00000000c001",
        "seasonName": "Cardinals 2026\u{2013}27",
    }));
    assert_eq!(
        season_pass_name(&pass).as_deref(),
        Some("Cardinals 2026\u{2013}27")
    );
    assert_eq!(season_pass_name(&order(Value::Null)), None);
}

// --- T041: the operations, as the React app sends them ---

const S: &str = "00000000-0000-4000-8000-00000000c001";

#[test]
fn the_season_reads_are_gets() {
    let c = ops::list_seasons();
    assert_eq!((c.method, c.path.as_str()), (Method::Get, "/seasons"));
    assert_eq!(c.body, Body::None);
    let c = ops::get_season(S);
    assert_eq!((c.method, c.path), (Method::Get, format!("/seasons/{S}")));
    let c = ops::get_season_venue_map(S);
    assert_eq!(
        (c.method, c.path),
        (Method::Get, format!("/seasons/{S}/venue-map"))
    );
    let c = ops::get_season_venue_map_section(S, "sec-1");
    assert_eq!(
        (c.method, c.path),
        (
            Method::Get,
            format!("/seasons/{S}/venue-map/sections/sec-1")
        )
    );
    let c = ops::get_my_pass_hold(S);
    assert_eq!(
        (c.method, c.path),
        (Method::Get, format!("/seasons/{S}/pass-hold"))
    );
    let c = ops::list_my_passes();
    assert_eq!((c.method, c.path.as_str()), (Method::Get, "/me/passes"));
}

#[test]
fn the_pass_writes_send_the_contracts_bodies() {
    let seat = SeatRef {
        section_id: "sec-1".into(),
        row: 3,
        seat: 7,
    };
    let c = ops::hold_season_seat(S, &seat);
    assert_eq!(
        (c.method, c.path),
        (Method::Post, format!("/seasons/{S}/pass-hold"))
    );
    assert_eq!(
        c.body,
        Body::Json(json!({ "seat": { "sectionId": "sec-1", "row": 3, "seat": 7 } }))
    );
    let c = ops::release_season_seat(S);
    assert_eq!(
        (c.method, c.path),
        (Method::Post, format!("/seasons/{S}/pass-hold/release"))
    );
    assert_eq!(c.body, Body::None);
    let body = json!({ "holderName": "Jordan Lee", "requestId": "r-1" });
    let c = ops::buy_season_pass(S, &body);
    assert_eq!(
        (c.method, c.path),
        (Method::Post, format!("/seasons/{S}/passes"))
    );
    assert_eq!(c.body, Body::Json(body));
}

#[tokio::test(flavor = "current_thread")]
async fn the_client_decodes_the_season_answers() {
    use customer_rust_core::api::client::ApiClient;
    use std::rc::Rc;
    use wiremock::{
        Mock, MockServer, ResponseTemplate,
        matchers::{method, path},
    };
    let server = MockServer::start().await;
    let api = ApiClient::new(server.uri(), Rc::new(|| None), Rc::new(|| {}));
    Mock::given(method("GET"))
        .and(path("/seasons"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([season_json(1, json!({}))])))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path(format!("/seasons/{S}")))
        .respond_with(ResponseTemplate::new(200).set_body_json(season_json(1, json!({}))))
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path(format!("/seasons/{S}/pass-hold/release")))
        .respond_with(ResponseTemplate::new(204))
        .mount(&server)
        .await;
    let list = api.list_seasons().await.unwrap();
    assert_eq!(names(&list), ["Season 1"]);
    let one = api.get_season(S).await.unwrap();
    assert_eq!(one.venue_name, "KFC Yum! Center");
    api.release_season_seat(S).await.unwrap();
}
