import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ApiComponents, ErrorEnvelope } from '@queuepass/shared';
import { useAuth, type MapSeat } from '@queuepass/shared/web';
import { seatLabel } from './format';
import { limitedFor } from './use-buy';

/** Spec 042: the caller's live pass hold of one seat at every event of a Season. */
export type PassHold = ApiComponents['schemas']['PassHold'];

/** Spec 042 FR-020 (SP8): the countdown's 1-minute warning. */
export const ONE_MINUTE_LEFT_PASS = '1 minute left to buy your pass.';
/** SP10: the alert when the hold's 5 minutes ran out, shown until the next hold. */
export const HOLD_RAN_OUT =
  'Your hold ran out, so the seat was released. You can hold it again in 2 minutes, or pick ' +
  'another seat now.';
/** SP10, SP14: the alert when the hold ended with time left (an admin changed the Season). */
export const HOLD_ENDED_BY_SEASON =
  'Your hold ended because the Season changed. Pick a seat again.';

/** A hold read as gone within this long of its end is the run-out the countdown is about to show. */
const RUN_OUT_SLACK_MS = 2_000;

export interface PassHoldHandlers {
  /** An alert above the Your pass box: a refusal, the run-out, a hold ended; `null` clears it. */
  say(text: string | null): void;
  /** Reads the Season's map again at once (SP6: after a hold, release, refusal or run-out). */
  onChanged(): void;
  /** Reads the Season again (`getSeason`): it changed, went off sale, or its sales ended. */
  onSeasonChanged(): void;
  /** A hold refused for the hold allowance (spec 026), with the seconds to wait. */
  onLimited(seconds: number): void;
}

/** Spec 042 SP14: refusals after which the page reads the Season again. */
export const seasonChangedBy = (status: number, e: ErrorEnvelope['error'] | undefined): boolean =>
  status === 404 || e?.code === 'SEASON_NOT_ON_SALE' || e?.code === 'SEASON_SALES_CLOSED';

/** Whether a map seat is the held one, matched by section name, row and seat (research R11). */
export const isHeldSeat = (
  hold: PassHold | null,
  seat: Pick<MapSeat, 'section' | 'row' | 'seat'>,
): boolean =>
  hold !== null &&
  hold.seat.section === seat.section &&
  hold.seat.row === seat.row &&
  hold.seat.seat === seat.seat;

/**
 * Spec 042 FR-006, FR-007, FR-010, FR-020 (parity SP7, SP8, SP10, SP14): the customer's pass hold
 * for a Season, as the Backend has it:
 *
 * - read on load and with every overview read (`readHold`): `200` restores it, its countdown from
 *   `secondsLeft` (never moved while the same hold lasts); `404` shows none, and when the box showed
 *   a hold with time left, the "Season changed" alert and the Season read again;
 * - a click on an open seat holds it (`holdSeasonSeat`), replacing the hold; one request at a time
 *   (a click meanwhile is ignored); a click on the held seat does nothing;
 * - the countdown, its 1-minute warning, and at 0 the run-out alert (not while a buy is in flight);
 * - Release seat (`releaseSeasonSeat`).
 *
 * A read started before the latest hold or release is out of date and ignored.
 */
export function usePassHold(seasonId: string, handlers: PassHoldHandlers) {
  const { api, signIn } = useAuth();
  const [hold, setHold] = useState<PassHold | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  // The seat whose hold is in flight, drawn as being held.
  const [pending, setPending] = useState<MapSeat | null>(null);
  const holdRef = useRef<PassHold | null>(null);
  // The end by this browser's monotonic clock, from the Backend's secondsLeft (spec 033 R13).
  const deadline = useRef<number | null>(null);
  const warned = useRef(false);
  const busy = useRef(false);
  const reading = useRef(false);
  const lastWrite = useRef(-Infinity);
  const buying = useRef(false);
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });

  /** Shows a hold; the countdown starts only for a new one, never restarts while it lasts. */
  const adopt = useCallback((h: PassHold | null): void => {
    const before = holdRef.current;
    holdRef.current = h;
    setHold(h);
    if (!h) {
      deadline.current = null;
      setSecondsLeft(null);
      setWarning(null);
      return;
    }
    if (deadline.current === null || before?.id !== h.id) {
      deadline.current = performance.now() + h.secondsLeft * 1000;
      warned.current = false;
      setWarning(null);
      setSecondsLeft(h.secondsLeft);
    }
  }, []);

  /** SP10, SP14: the hold ended: run out, or ended by a change to the Season. */
  const end = useCallback(
    (why: 'ran-out' | 'season-changed'): void => {
      adopt(null);
      latest.current.say(why === 'ran-out' ? HOLD_RAN_OUT : HOLD_ENDED_BY_SEASON);
      latest.current.onChanged();
      if (why === 'season-changed') latest.current.onSeasonChanged();
    },
    [adopt],
  );

  /** SP10: `getMyPassHold`, on load and with every overview read. */
  const readHold = useCallback(async (): Promise<void> => {
    if (reading.current) return;
    reading.current = true;
    const started = performance.now();
    try {
      const { data, response } = await api.GET('/seasons/{id}/pass-hold', {
        params: { path: { id: seasonId } },
      });
      if (started < lastWrite.current || busy.current) return;
      if (response.status === 401) {
        await signIn();
      } else if (response.ok && data) {
        adopt(data);
      } else if (response.status === 404 && holdRef.current && !buying.current) {
        const left = deadline.current === null ? 0 : deadline.current - performance.now();
        // Close to the end: the run-out the countdown is about to show.
        if (left <= RUN_OUT_SLACK_MS) deadline.current = performance.now();
        else end('season-changed');
      }
    } catch {
      // The next read tries again.
    } finally {
      reading.current = false;
    }
  }, [api, signIn, seasonId, adopt, end]);

  // SP8, SP10: the countdown, a single 1-minute warning, and the end of the 5 minutes.
  useEffect(() => {
    if (!hold) return;
    const tick = (): void => {
      if (deadline.current === null) return;
      const left = Math.max(0, Math.ceil((deadline.current - performance.now()) / 1000));
      setSecondsLeft(left);
      if (left > 0 && left <= 60 && !warned.current) {
        warned.current = true;
        setWarning(ONE_MINUTE_LEFT_PASS);
      }
      // A buy in flight decides itself: bought, or refused as run out.
      if (left === 0 && !buying.current) end('ran-out');
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [hold, end]);

  /** SP7: a click on a seat of the map. */
  const click = async (seat: MapSeat): Promise<void> => {
    if (busy.current || isHeldSeat(holdRef.current, seat)) return;
    busy.current = true;
    setPending(seat);
    const h = latest.current;
    h.say(null);
    try {
      let answer;
      try {
        answer = await api.POST('/seasons/{id}/pass-hold', {
          params: { path: { id: seasonId } },
          body: { seat: { sectionId: seat.sectionId, row: seat.row, seat: seat.seat } },
        });
      } catch {
        // No answer: what is true is read again, so a hold that did go through shows as held.
        latest.current.say(`Your click on ${seatLabel(seat)} didn't go through. Try again.`);
        busy.current = false;
        void readHold();
        latest.current.onChanged();
        return;
      }
      const { data, response } = answer;
      const error = answer.error as ErrorEnvelope | undefined;
      const limited = limitedFor(response, error);
      lastWrite.current = performance.now();
      if (response.ok && data) {
        adopt(data);
      } else if (response.status === 401) {
        await signIn();
        return;
      } else if (limited !== null) {
        latest.current.onLimited(limited);
        return;
      } else {
        latest.current.say(error?.error?.message ?? `${seatLabel(seat)} couldn't be held.`);
        if (seasonChangedBy(response.status, error?.error)) latest.current.onSeasonChanged();
      }
      latest.current.onChanged();
    } finally {
      busy.current = false;
      setPending(null);
    }
  };

  /** SP10: Release seat. */
  const release = async (): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    latest.current.say(null);
    try {
      const { response, error } = await api.POST('/seasons/{id}/pass-hold/release', {
        params: { path: { id: seasonId } },
      });
      lastWrite.current = performance.now();
      if (response.ok) adopt(null);
      else if (response.status === 401) return void (await signIn());
      else {
        latest.current.say(
          (error as ErrorEnvelope | undefined)?.error?.message ?? "Your seat couldn't be released.",
        );
      }
      latest.current.onChanged();
    } catch {
      latest.current.say("Release seat didn't go through. Try again.");
      busy.current = false;
      void readHold();
    } finally {
      busy.current = false;
    }
  };

  return {
    hold,
    secondsLeft,
    warning,
    pending,
    readHold,
    click,
    release,
    end,
    /** A buy in flight: the countdown's end waits for its answer. */
    setBuying: (on: boolean): void => {
      buying.current = on;
    },
  };
}
