import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ErrorEnvelope } from '@queuepass/shared';
import {
  SectionsList,
  ServiceUnreachable,
  VenueMap,
  useAuth,
  type MapSeat,
  type SeatView,
} from '@queuepass/shared/web';
import { WaitMessage } from '../components/GetTickets';
import { PassConfirmation, type SeasonPass } from '../components/PassConfirmation';
import { GaPassBox, SeasonPassBox, type BuyHandlers } from '../components/SeasonPassBox';
import { when } from '../format';
import { liveEvents, passPrice, sportName, type Season } from '../season-groups';
import { useWaits, type WaitsApi } from '../use-buy';
import { isHeldSeat, seasonChangedBy, usePassHold } from '../use-pass-hold';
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
 * types (general admission) while pass sales are open, and says why not otherwise. Once a pass is
 * bought, Pass bought replaces the purchase section (SP13, SL16).
 */
export function SeasonPage() {
  const { id = '' } = useParams();
  // A link to another Season starts its page afresh (alert, Pass bought, polls), as the Rust app.
  return <SeasonPageOf key={id} id={id} />;
}

function SeasonPageOf({ id }: { id: string }) {
  const { state, reload } = useSeason(id);
  // SP14: the alert above the Your pass box (a refusal, the run-out, a hold ended), kept here so
  // it stays when the purchase section changes state (sales ended).
  const [alert, setAlert] = useState<string | null>(null);
  const [bought, setBought] = useState<{ pass: SeasonPass; shownPrice: string } | null>(null);
  const s = state.kind === 'ok' ? state.season : null;
  const seated = s !== null && s.layoutId !== null;
  const everyCancelled = s !== null && liveEvents(s).length === 0;
  const buying = s !== null && s.salesOpen && !everyCancelled && bought === null;
  // R10: a general-admission Season is read again every 5 seconds, so its prices stay current.
  usePoll(reload, OVERVIEW_EVERY_MS, buying && !seated, `season:${id}`, false);
  const reloadSeason = useCallback(() => void reload(), [reload]);
  const onBought = useCallback((pass: SeasonPass, shownPrice: string) => {
    setAlert(null);
    setBought({ pass, shownPrice });
  }, []);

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
  const alertLine = alert && (
    <p role="alert" className="banner banner--error">
      {alert}
    </p>
  );
  const purchase: PurchaseProps = {
    season: s,
    alert: alertLine,
    say: setAlert,
    onSeasonChanged: reloadSeason,
    onBought,
  };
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
      {bought ? (
        <PassConfirmation pass={bought.pass} season={s} shownPrice={bought.shownPrice} />
      ) : (
        <section className="card card--padded" aria-labelledby="buy-pass-heading">
          <h2 id="buy-pass-heading">Buy a season pass</h2>
          {everyCancelled ? (
            <>
              {alertLine}
              <p className="note">Every event of this Season has been cancelled.</p>
            </>
          ) : !s.salesOpen ? (
            <>
              {alertLine}
              <p className="note">{`Pass sales ended ${when(s.salesEndAt, s.timeZone)}.`}</p>
            </>
          ) : seated ? (
            <SeatedPurchase {...purchase} />
          ) : (
            <GaPurchase {...purchase} />
          )}
        </section>
      )}
      <Link to="/events/seasons">All season tickets</Link>
    </section>
  );
}

interface PurchaseProps {
  season: Season;
  /** SP14: the alert, shown above the Your pass box (or the ticket types). */
  alert: ReactNode;
  say(text: string | null): void;
  onSeasonChanged(): void;
  onBought: BuyHandlers['onBought'];
}

/**
 * Spec 026 FR-013 (independent review M2, M3): the one live region for refusals for the limit,
 * as on the event page and in the cart.
 */
function RateLimitRegion({ waits }: { waits: WaitsApi }) {
  return (
    <p
      className="visually-hidden"
      aria-live="assertive"
      aria-atomic="true"
      data-announces="rate-limit"
    >
      {waits.announcement}
    </p>
  );
}

/**
 * SP14: a buy refused. The Backend's message as the alert; a Season gone off sale, past its sales
 * end or not found is read again (SP4 and SP5 then show why).
 */
function buyRefused(
  status: number,
  error: ErrorEnvelope | undefined,
  { say, onSeasonChanged }: Pick<PurchaseProps, 'say' | 'onSeasonChanged'>,
): void {
  say(error?.error?.message ?? 'The purchase was refused.');
  if (seasonChangedBy(status, error?.error)) onSeasonChanged();
}

/**
 * Spec 042 FR-004, FR-020 to FR-022 (parity SP5–SP10, SP14): a seated Season's purchase: the line,
 * the HOLD wait, the venue map fed by the Season's map (SP6), the alert, and the Your pass box.
 */
function SeatedPurchase({ season, alert, say, onSeasonChanged, onBought }: PurchaseProps) {
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [focusSeats, setFocusSeats] = useState(0);
  const sectionsHeading = useId();
  const waits = useWaits();
  const refresh = useRef<() => void>(() => undefined);
  const pass = usePassHold(season.id, {
    say,
    onChanged: () => refresh.current(),
    onSeasonChanged,
    onLimited: (seconds) => waits.start('HOLD', seconds),
  });
  const live = useSeasonMap(season.id, openSection, {
    onOverview: () => void pass.readHold(),
    onMissing: onSeasonChanged,
  });
  refresh.current = live.refresh;
  const map = live.map;
  const shownSection = map?.sections.some((x) => x.sectionId === openSection) ? openSection : null;
  const holdWait = waits.waits.HOLD;

  /**
   * SP6, SP7: the held seat in the map's `mine` state, the one being held as `holding`; only an
   * open seat can be chosen, and none while the hold allowance is waited out.
   */
  const seatView = (seat: MapSeat): SeatView => {
    if (isHeldSeat(pass.hold, seat)) return { shown: 'mine', disabled: false };
    const p = pass.pending;
    if (p && p.sectionId === seat.sectionId && p.row === seat.row && p.seat === seat.seat) {
      return { shown: 'holding', disabled: false };
    }
    return { shown: seat.state, disabled: seat.state !== 'open' || holdWait !== undefined };
  };

  return (
    <>
      <RateLimitRegion waits={waits} />
      <p>Choose one seat. You get it at every event of this Season.</p>
      {/* Spec 026 FR-011: the hold wait, directly above the seats it holds back. */}
      {holdWait && <WaitMessage wait={holdWait} />}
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
            onSeat={(seat) => void pass.click(seat)}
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
      {alert}
      <SeasonPassBox
        season={season}
        hold={pass.hold}
        secondsLeft={pass.secondsLeft}
        warning={pass.warning}
        waits={waits}
        onRelease={() => void pass.release()}
        onBuying={pass.setBuying}
        onBought={onBought}
        onRefused={(status, error) => {
          const e = error?.error;
          if (e?.code === 'RESERVATION_REQUIRED') {
            // SP14: nothing was bought; the hold is gone.
            pass.end(e.details?.expired === true ? 'ran-out' : 'season-changed');
            return;
          }
          buyRefused(status, error, { say, onSeasonChanged });
          live.refresh();
        }}
      />
    </>
  );
}

/** Spec 042 FR-011 (parity SP11; research R10): a general-admission Season's purchase. */
function GaPurchase({ season, alert, say, onSeasonChanged, onBought }: PurchaseProps) {
  const waits = useWaits();
  return (
    <>
      <RateLimitRegion waits={waits} />
      {alert}
      <GaPassBox
        season={season}
        waits={waits}
        onBought={onBought}
        onRefused={(status, error) => {
          buyRefused(status, error, { say, onSeasonChanged });
          // Its prices or what is left may have changed.
          if (!seasonChangedBy(status, error?.error)) onSeasonChanged();
        }}
      />
    </>
  );
}
