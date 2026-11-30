import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  SectionsList,
  ServiceUnreachable,
  VenueMap,
  useAuth,
  type MapSeat,
  type SeatView,
} from '@queuepass/shared/web';
import { when } from '../format';
import { liveEvents, passPrice, sportName, type Season } from '../season-groups';
import { usePassHold, type PassHold } from '../use-pass-hold';
import { usePoll, useSeasonMap, OVERVIEW_EVERY_MS } from '../use-season-map';

type SeasonLoad =
  | { kind: 'loading' }
  | { kind: 'ok'; season: Season }
  | { kind: 'missing' }
  | { kind: 'unreachable' };

/**
 * Spec 042 research R9: the Season, read on open and again whenever the page learns it changed
 * (a refusal, a hold ended by an admin's change, every 5 seconds for general admission). A read
 * again keeps the Season on screen until its answer; a `404` replaces it ("no longer on sale").
 * Only the latest read's answer counts.
 */
function useSeason(id: string) {
  const { api, signIn } = useAuth();
  const [state, setState] = useState<SeasonLoad>({ kind: 'loading' });
  const latest = useRef(0);

  const read = useCallback(async (): Promise<boolean> => {
    latest.current += 1;
    const mine = latest.current;
    const keepOr = (s: SeasonLoad): SeasonLoad => (s.kind === 'ok' ? s : { kind: 'unreachable' });
    try {
      const { data, response } = await api.GET('/seasons/{id}', { params: { path: { id } } });
      if (mine !== latest.current) return true;
      if (response.status === 401) {
        await signIn();
        return false;
      }
      if (response.ok && data) {
        setState({ kind: 'ok', season: data });
        return true;
      }
      if (response.status === 404) {
        setState({ kind: 'missing' });
        return true;
      }
      setState(keepOr);
      return false;
    } catch {
      if (mine === latest.current) setState(keepOr);
      return false;
    }
  }, [api, signIn, id]);

  useEffect(() => {
    setState({ kind: 'loading' });
    void read();
  }, [read]);

  return { state, reload: read };
}

/**
 * Spec 042 US2 (FR-003 to FR-005; parity SP4, SP5, SL15): one Season: its details, its events,
 * and the purchase section, which offers the map and the Your pass box (seated) or the ticket
 * types (general admission) while pass sales are open, and says why not otherwise.
 */
export function SeasonPage() {
  const { id = '' } = useParams();
  const { state, reload } = useSeason(id);
  const s = state.kind === 'ok' ? state.season : null;
  const seated = s !== null && s.layoutId !== null;
  const everyCancelled = s !== null && liveEvents(s).length === 0;
  const buying = s !== null && s.salesOpen && !everyCancelled;
  // R10: a general-admission Season is read again every 5 seconds, so its prices stay current.
  usePoll(reload, OVERVIEW_EVERY_MS, buying && !seated, `season:${id}`, false);
  const reloadSeason = useCallback(() => void reload(), [reload]);

  if (state.kind === 'loading') return <p className="loading">Loading…</p>;
  if (state.kind === 'unreachable') return <ServiceUnreachable />;
  if (state.kind === 'missing' || s === null) {
    return (
      <section>
        <p>This Season is no longer on sale.</p>
        <Link to="/events/seasons">All season tickets</Link>
      </section>
    );
  }

  const price = passPrice(s);
  const presale =
    s.singleSalesOpenAt !== null && Date.parse(s.singleSalesOpenAt) > Date.now()
      ? s.singleSalesOpenAt
      : null;
  return (
    <section>
      <h1 className="page-title">{s.name}</h1>
      <div className="card">
        <dl>
          <dt>Venue</dt>
          <dd>
            <Link to={`/venues/${s.locationId}`}>{s.venueName}</Link>
          </dd>
          {s.sport && (
            <>
              <dt>Team</dt>
              <dd>{`${sportName(s.sport)} · ${s.team ?? ''}`}</dd>
            </>
          )}
          <dt>Pass sales end</dt>
          <dd>{when(s.salesEndAt, s.timeZone)}</dd>
          {price !== null && (
            <>
              <dt>Pass price</dt>
              <dd>{price}</dd>
            </>
          )}
        </dl>
      </div>
      {presale && (
        <p className="note">{`Single tickets for these events go on sale ${when(presale, s.timeZone)}.`}</p>
      )}
      <h2>Events</h2>
      <ul aria-label="Events in this Season">
        {s.events.map((e) => (
          <li key={e.id}>
            <Link to={`/events/${e.id}`}>{e.name}</Link>
            {` · ${when(e.startsAt, s.timeZone)}`}
            {e.status === 'CANCELLED' && ' · Cancelled'}
          </li>
        ))}
      </ul>
      <section className="card card--padded" aria-labelledby="buy-pass-heading">
        <h2 id="buy-pass-heading">Buy a season pass</h2>
        {everyCancelled ? (
          <p className="note">Every event of this Season has been cancelled.</p>
        ) : !s.salesOpen ? (
          <p className="note">{`Pass sales ended ${when(s.salesEndAt, s.timeZone)}.`}</p>
        ) : seated ? (
          <SeatedPurchase season={s} onSeasonChanged={reloadSeason} />
        ) : null}
      </section>
      <Link to="/events/seasons">All season tickets</Link>
    </section>
  );
}

/** SP6: whether a map seat is the held one, matched by section name, row and seat (R11). */
const isHeld = (hold: PassHold | null, seat: MapSeat): boolean =>
  hold !== null &&
  hold.seat.section === seat.section &&
  hold.seat.row === seat.row &&
  hold.seat.seat === seat.seat;

/**
 * Spec 042 FR-004, FR-020 (parity SP5–SP10): a seated Season's purchase: the line, the venue map
 * fed by the Season's map (SP6), and the Your pass box.
 */
function SeatedPurchase({ season, onSeasonChanged }: { season: Season; onSeasonChanged(): void }) {
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [focusSeats, setFocusSeats] = useState(0);
  const sectionsHeading = useId();
  const pass = usePassHold(season.id);
  const live = useSeasonMap(season.id, openSection, {
    onOverview: () => void pass.readHold(),
    onMissing: onSeasonChanged,
  });
  const map = live.map;
  const shownSection = map?.sections.some((x) => x.sectionId === openSection) ? openSection : null;

  const seatView = (seat: MapSeat): SeatView => {
    if (isHeld(pass.hold, seat)) return { shown: 'mine', disabled: false };
    return { shown: seat.state, disabled: seat.state !== 'open' };
  };

  return (
    <>
      <p>Choose one seat. You get it at every event of this Season.</p>
      {map === null ? (
        live.failed ? (
          <p className="banner banner--error">
            The seat map is unavailable right now. Try again later.
          </p>
        ) : (
          <p className="loading">Loading the seat map…</p>
        )
      ) : (
        <div className="venue-map-layout">
          <VenueMap
            map={map}
            colorBy="price"
            openSectionId={shownSection}
            section={live.section}
            onOpenSection={setOpenSection}
            seatView={seatView}
            skipTo={sectionsHeading}
            focusSeats={focusSeats}
          />
          <SectionsList
            headingId={sectionsHeading}
            map={map}
            openSectionId={shownSection}
            onOpenSection={(sid) => {
              setOpenSection(sid);
              if (sid) setFocusSeats((n) => n + 1);
            }}
          />
        </div>
      )}
      <section className="note reservation" aria-labelledby="your-pass-heading">
        <h3 id="your-pass-heading">Your pass</h3>
        {pass.hold === null && <p>No seat held yet.</p>}
      </section>
    </>
  );
}
