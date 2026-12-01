import type { ApiComponents } from '@queuepass/shared';
import { cents, usd } from './format';

/** Spec 041: a Season, as `listSeasons` and `getSeason` give it. */
export type Season = ApiComponents['schemas']['Season'];
export type Sport = ApiComponents['schemas']['Sport'];

/** Spec 042 FR-002: the contract's order of sports, which the list follows. */
export const SPORTS: readonly Sport[] = [
  'BASKETBALL',
  'FOOTBALL',
  'BASEBALL',
  'SOCCER',
  'HOCKEY',
  'VOLLEYBALL',
];

/** A sport as customers read it: "Basketball". */
export const sportName = (s: Sport): string => s.charAt(0) + s.slice(1).toLowerCase();

export interface TeamGroup {
  team: string;
  seasons: Season[];
}
export interface SportGroup {
  sport: Sport;
  name: string;
  teams: TeamGroup[];
}
export interface SeasonGroups {
  sports: SportGroup[];
  /** Seasons without a sport, shown last under "Other", with no team level. */
  other: Season[];
}

/**
 * Spec 042 FR-002 (parity SP2): the Seasons whose pass sales are open, by sport in the contract's
 * order, then team A to Z ignoring case, each team's Seasons in the API's order; Seasons without
 * a sport apart, for "Other". Groups with nothing in them are left out.
 */
export function groupSeasons(list: readonly Season[]): SeasonGroups {
  const open = list.filter((s) => s.salesOpen);
  const sports = SPORTS.flatMap((sport): SportGroup[] => {
    const teams = new Map<string, Season[]>();
    for (const s of open) {
      if (s.sport !== sport) continue;
      const team = s.team ?? '';
      teams.set(team, [...(teams.get(team) ?? []), s]);
    }
    if (teams.size === 0) return [];
    return [
      {
        sport,
        name: sportName(sport),
        teams: [...teams]
          .map(([team, seasons]) => ({ team, seasons }))
          .sort((a, b) => a.team.localeCompare(b.team, 'en', { sensitivity: 'base' })),
      },
    ];
  });
  return { sports, other: open.filter((s) => s.sport === null) };
}

/** The Season's events not cancelled: those a pass is for. */
export const liveEvents = (s: Pick<Season, 'events'>): Season['events'] =>
  s.events.filter((e) => e.status !== 'CANCELLED');

/**
 * Spec 042 FR-002 (SP3): "Season ticket: 3 home games at Alpha Arena" for a sport, "3 events at
 * Hall" without one; cancelled events are not counted.
 */
export function seasonGamesLine(s: Pick<Season, 'events' | 'sport' | 'venueName'>): string {
  const n = liveEvents(s).length;
  return s.sport
    ? `Season ticket: ${n} ${n === 1 ? 'home game' : 'home games'} at ${s.venueName}`
    : `${n} ${n === 1 ? 'event' : 'events'} at ${s.venueName}`;
}

/**
 * Spec 042 FR-002 (SP3): the pass price, or the range from the lowest to the highest,
 * "$480.00–$960.00", compared in whole cents; `null` for a Season without prices.
 */
export function passPrice(s: Pick<Season, 'prices'>): string | null {
  if (s.prices.length === 0) return null;
  const sorted = [...s.prices].sort((a, b) => cents(a.price) - cents(b.price));
  const lo = sorted[0].price;
  const hi = sorted[sorted.length - 1].price;
  return cents(lo) === cents(hi) ? usd(lo) : `${usd(lo)}–${usd(hi)}`;
}
