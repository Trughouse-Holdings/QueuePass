import { describe, expect, it } from 'vitest';
import { groupSeasons, passPrice, seasonGamesLine, sportName } from '../src/season-groups';
import { season } from './helpers';

/**
 * Spec 042 FR-002 (parity SP2, SP3; tasks T028): the Season tickets list, grouped by sport in the
 * contract's order, then team A to Z ignoring case, with Seasons without a sport last under
 * "Other"; only Seasons whose pass sales are open; and the card's texts.
 */
const cancelled = (id: string) => ({
  id,
  name: `Game ${id}`,
  startsAt: '2026-12-20T23:00:00.000Z',
  endsAt: '2026-12-21T02:00:00.000Z',
  status: 'CANCELLED' as const,
});

describe('groupSeasons (SP2)', () => {
  it('orders sports as the contract does, teams A to Z ignoring case, Seasons in API order', () => {
    const list = [
      season({ id: 'h', sport: 'HOCKEY', team: 'Ice Cats' }),
      season({ id: 'b2', sport: 'BASKETBALL', team: 'wildcats' }),
      season({ id: 'b1', sport: 'BASKETBALL', team: 'Cardinals' }),
      season({ id: 'f', sport: 'FOOTBALL', team: 'Bengals' }),
      season({ id: 'b3', sport: 'BASKETBALL', team: 'Bears' }),
      season({ id: 'b4', sport: 'BASKETBALL', team: 'Cardinals' }),
    ];
    const g = groupSeasons(list);
    expect(g.sports.map((s) => s.name)).toEqual(['Basketball', 'Football', 'Hockey']);
    expect(g.sports[0].teams.map((t) => t.team)).toEqual(['Bears', 'Cardinals', 'wildcats']);
    expect(g.sports[0].teams[1].seasons.map((s) => s.id)).toEqual(['b1', 'b4']);
    expect(g.other).toEqual([]);
  });

  it('puts Seasons without a sport last, under Other, without teams', () => {
    const g = groupSeasons([
      season({ id: 'o1', sport: null, team: null }),
      season({ id: 's1', sport: 'VOLLEYBALL', team: 'Spikers' }),
      season({ id: 'o2', sport: null, team: null }),
    ]);
    expect(g.sports.map((s) => s.sport)).toEqual(['VOLLEYBALL']);
    expect(g.other.map((s) => s.id)).toEqual(['o1', 'o2']);
  });

  it('keeps only Seasons whose pass sales are open, dropping groups left empty', () => {
    const g = groupSeasons([
      season({ id: 'a', sport: 'SOCCER', team: 'United', salesOpen: false }),
      season({ id: 'b', sport: 'BASEBALL', team: 'Sox' }),
      season({ id: 'c', sport: null, team: null, salesOpen: false }),
    ]);
    expect(g.sports.map((s) => s.sport)).toEqual(['BASEBALL']);
    expect(g.other).toEqual([]);
    expect(groupSeasons([season({ salesOpen: false })])).toEqual({ sports: [], other: [] });
  });

  it('names every sport', () => {
    expect(
      (['BASKETBALL', 'FOOTBALL', 'BASEBALL', 'SOCCER', 'HOCKEY', 'VOLLEYBALL'] as const).map(
        sportName,
      ),
    ).toEqual(['Basketball', 'Football', 'Baseball', 'Soccer', 'Hockey', 'Volleyball']);
  });
});

describe('the Season card texts (SP3)', () => {
  it('counts home games, not cancelled, for a sport', () => {
    const s = season();
    expect(seasonGamesLine(s)).toBe('Season ticket: 3 home games at Alpha Arena');
    expect(seasonGamesLine({ ...s, events: [...s.events, cancelled('x')] })).toBe(
      'Season ticket: 3 home games at Alpha Arena',
    );
    expect(seasonGamesLine({ ...s, events: [s.events[0], cancelled('x')] })).toBe(
      'Season ticket: 1 home game at Alpha Arena',
    );
  });

  it('counts events under Other', () => {
    const s = season({ sport: null, team: null, venueName: 'Hall' });
    expect(seasonGamesLine(s)).toBe('3 events at Hall');
    expect(seasonGamesLine({ ...s, events: [s.events[0]] })).toBe('1 event at Hall');
  });

  it('shows one price, or the range from the lowest to the highest', () => {
    expect(passPrice(season())).toBe('$120.00');
    const p = (price: string, levelName: string) => ({
      levelId: levelName,
      levelName,
      tierName: null,
      price,
    });
    expect(
      passPrice(season({ prices: [p('960', 'Courtside'), p('480.5', 'Upper'), p('1200', 'Box')] })),
    ).toBe('$480.50–$1,200.00');
    expect(passPrice(season({ prices: [p('500', 'A'), p('500.00', 'B')] }))).toBe('$500.00');
    expect(passPrice(season({ prices: [] }))).toBeNull();
  });
});
