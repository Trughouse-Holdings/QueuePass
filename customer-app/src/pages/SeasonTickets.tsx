import { Link } from 'react-router-dom';
import { ServiceUnreachable } from '@queuepass/shared/web';
import { EventsTabs } from '../components/EventsTabs';
import { when } from '../format';
import { groupSeasons, passPrice, seasonGamesLine, type Season } from '../season-groups';
import { useLoad } from '../use-load';

/**
 * Spec 042 US1 (FR-002; parity SP2, SP3, SL14): the Seasons whose pass sales are open, by sport
 * in the contract's order, then team A to Z, Seasons without a sport last under "Other". Loading
 * and an unreachable Backend show as on the event list.
 */
export function SeasonTickets() {
  const load = useLoad<Season[]>('seasons', (api) => api.GET('/seasons'));
  const groups = load.kind === 'ok' ? groupSeasons(load.data) : null;
  return (
    <section>
      <h1 className="page-title">Events</h1>
      <EventsTabs current="seasons" />
      {load.kind === 'loading' && <p className="loading">Loading…</p>}
      {(load.kind === 'unreachable' || load.kind === 'missing') && <ServiceUnreachable />}
      {groups &&
        (groups.sports.length === 0 && groups.other.length === 0 ? (
          <p>No season tickets are on sale.</p>
        ) : (
          <>
            {groups.sports.map((g) => (
              <section key={g.sport} aria-labelledby={`sport-${g.sport}`}>
                <h2 id={`sport-${g.sport}`}>{g.name}</h2>
                {g.teams.map((t) => (
                  <div key={t.team}>
                    <h3>{t.team}</h3>
                    <SeasonCards seasons={t.seasons} level={4} />
                  </div>
                ))}
              </section>
            ))}
            {groups.other.length > 0 && (
              <section aria-labelledby="sport-OTHER">
                <h2 id="sport-OTHER">Other</h2>
                <SeasonCards seasons={groups.other} level={3} />
              </section>
            )}
          </>
        ))}
    </section>
  );
}

/** SP3: a team's (or Other's) Seasons as cards, side by side, one column on a phone. */
function SeasonCards({ seasons, level }: { seasons: Season[]; level: 3 | 4 }) {
  return (
    <ul className="card-grid">
      {seasons.map((s) => (
        <li key={s.id}>
          <SeasonCard season={s} level={level} />
        </li>
      ))}
    </ul>
  );
}

/**
 * SP3: one Season: its name linked to its page (an h4 under a team, an h3 under Other), its
 * games line, and its pass price and when pass sales end, in the venue's zone.
 */
function SeasonCard({ season: s, level }: { season: Season; level: 3 | 4 }) {
  const headingId = `season-${s.id}`;
  const Heading = level === 3 ? 'h3' : 'h4';
  const price = passPrice(s);
  return (
    <article className="card card--padded season-card" aria-labelledby={headingId}>
      <Heading id={headingId} className="season-card__title">
        <Link to={`/events/seasons/${s.id}`} className="tap">
          {s.name}
        </Link>
      </Heading>
      <p>{seasonGamesLine(s)}</p>
      <dl className="season-card__facts">
        {price !== null && (
          <>
            <dt>Pass price</dt>
            <dd>{price}</dd>
          </>
        )}
        <dt>Pass sales end</dt>
        <dd>{when(s.salesEndAt, s.timeZone)}</dd>
      </dl>
    </article>
  );
}
