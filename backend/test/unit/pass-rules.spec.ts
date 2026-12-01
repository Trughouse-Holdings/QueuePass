import { Prisma } from '@prisma/client';
import {
  byPassEventOrder,
  combineSeatState,
  passLimitProblem,
  splitPassPrice,
  ticketLimitProblem,
} from '../../src/seasons/passes/pass-rules';
import { passTermsChanged } from '../../src/seasons/passes/end-season-pass-holds';

/**
 * Spec 042 FR-012, FR-014 (research R6, R8, R12): the pure rules of a pass, in exact decimals: the
 * even split with the leftover cents on the earliest event, the Season map's seat state over N
 * events, and the two per-customer limits' refusal details.
 */
describe('pass rules (042 R6, R8, R12)', () => {
  const split = (total: string, n: number): string[] =>
    splitPassPrice(new Prisma.Decimal(total), n).map((d) => d.toFixed(2));
  const sum = (parts: string[]): string =>
    parts.reduce((t, p) => t.add(p), new Prisma.Decimal(0)).toFixed(2);

  describe('splitPassPrice', () => {
    it('splits 100.00 over 3 as 33.34, 33.33, 33.33', () => {
      expect(split('100.00', 3)).toEqual(['33.34', '33.33', '33.33']);
    });

    it('splits 0.00 and 0.01 over 3 with the cent on the first', () => {
      expect(split('0.00', 3)).toEqual(['0.00', '0.00', '0.00']);
      expect(split('0.01', 3)).toEqual(['0.01', '0.00', '0.00']);
    });

    it('splits the largest price over 16 without floating point', () => {
      const parts = split('99999999.99', 16);
      // 9999999999 cents / 16 = 624999999 rest 15: 6249999.99 each, the first 15 cents more.
      expect(parts[0]).toBe('6250000.14');
      expect(parts.slice(1)).toEqual(Array(15).fill('6249999.99'));
      expect(sum(parts)).toBe('99999999.99');
    });

    it('gives the whole price to a single event', () => {
      expect(split('45.67', 1)).toEqual(['45.67']);
    });

    it('always sums to the total', () => {
      for (const total of ['0.07', '1.00', '19.99', '640.00', '1234.56', '99999999.99']) {
        for (let n = 1; n <= 50; n++) {
          const parts = split(total, n);
          expect(parts).toHaveLength(n);
          expect(sum(parts)).toBe(total);
          // Never more than a cent apart beyond the first, and never negative.
          expect(parts.every((p) => Number(p) >= 0)).toBe(true);
          expect(new Set(parts.slice(1)).size).toBeLessThanOrEqual(1);
        }
      }
    });

    it('refuses no events', () => {
      expect(() => splitPassPrice(new Prisma.Decimal('1.00'), 0)).toThrow();
    });
  });

  describe('byPassEventOrder', () => {
    it('orders events by startsAt, then id', () => {
      const at = (iso: string) => new Date(iso);
      const events = [
        { id: 'c', startsAt: at('2027-01-02T00:00:00Z') },
        { id: 'b', startsAt: at('2027-01-01T00:00:00Z') },
        { id: 'a', startsAt: at('2027-01-02T00:00:00Z') },
      ];
      expect([...events].sort(byPassEventOrder).map((e) => e.id)).toEqual(['b', 'a', 'c']);
    });
  });

  describe('combineSeatState', () => {
    it('is offSale over sold over reserved over open (038 order)', () => {
      expect(combineSeatState(['open', 'open'])).toBe('open');
      expect(combineSeatState(['open', 'reserved'])).toBe('reserved');
      expect(combineSeatState(['reserved', 'sold', 'open'])).toBe('sold');
      expect(combineSeatState(['sold', 'offSale', 'reserved'])).toBe('offSale');
      expect(combineSeatState(['offSale'])).toBe('offSale');
    });

    it('is open with no events', () => {
      expect(combineSeatState([])).toBe('open');
    });
  });

  describe('passLimitProblem', () => {
    it('is null without a limit or under it', () => {
      expect(passLimitProblem(5, null)).toBeNull();
      expect(passLimitProblem(0, 1)).toBeNull();
      expect(passLimitProblem(1, 2)).toBeNull();
    });

    it("gives the contract's details at or over the limit", () => {
      expect(passLimitProblem(1, 1)).toEqual({ limit: 1, held: 1 });
      expect(passLimitProblem(3, 2)).toEqual({ limit: 2, held: 3 });
    });
  });

  describe('ticketLimitProblem', () => {
    it('is null without a limit or with a ticket left', () => {
      expect(ticketLimitProblem(10, null)).toBeNull();
      expect(ticketLimitProblem(3, 4)).toBeNull();
    });

    it("gives the contract's details, the pass counted as one ticket", () => {
      expect(ticketLimitProblem(4, 4)).toEqual({ limit: 4, held: 4, remaining: 0, requested: 1 });
      // A limit lowered below what is held: remaining is clamped at 0.
      expect(ticketLimitProblem(6, 4)).toEqual({ limit: 4, held: 6, remaining: 0, requested: 1 });
    });
  });
});

describe('passTermsChanged (042 R7)', () => {
  const stored = {
    eventIds: ['b', 'a'],
    layoutId: 'L',
    prices: [
      { levelId: 'x', tierName: null, price: new Prisma.Decimal('100.00') },
      { levelId: null, tierName: 'General', price: new Prisma.Decimal('50.00') },
    ],
  };
  const saved = (change: Record<string, unknown> = {}) =>
    ({
      eventIds: ['a', 'b'],
      layoutId: 'L',
      prices: [
        { tierName: ' general ', price: '50' },
        { levelId: 'x', price: '100.00' },
      ],
      ...change,
    }) as never;

  it('is false for the same events (any order), layout and prices (names ignoring case)', () => {
    expect(passTermsChanged(stored, saved())).toBe(false);
  });

  it('is false when a save sends the same ids in upper case (review finding 4)', () => {
    expect(
      passTermsChanged(
        stored,
        saved({
          eventIds: ['A', 'B'],
          layoutId: 'l',
          prices: [
            { tierName: 'General', price: '50.00' },
            { levelId: 'X', price: '100' },
          ],
        }),
      ),
    ).toBe(false);
  });

  it('is true when the events, the layout or any price change', () => {
    expect(passTermsChanged(stored, saved({ eventIds: ['a'] }))).toBe(true);
    expect(passTermsChanged(stored, saved({ layoutId: null }))).toBe(true);
    expect(
      passTermsChanged(stored, saved({ prices: [{ levelId: 'x', price: '100.01' }] as never })),
    ).toBe(true);
    expect(
      passTermsChanged(
        stored,
        saved({
          prices: [
            { levelId: 'x', price: '100.00' },
            { tierName: 'VIP', price: '50.00' },
          ] as never,
        }),
      ),
    ).toBe(true);
  });
});
