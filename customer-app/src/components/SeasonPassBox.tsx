import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { holderNameProblem, nameNeededToBuy, type ErrorEnvelope } from '@queuepass/shared';
import { seatWithPrice, usd } from '../format';
import { liveEvents, type Season } from '../season-groups';
import { usePurchase, type BuyOutcome, type WaitsApi } from '../use-buy';
import type { PassHold } from '../use-pass-hold';
import { WaitMessage } from './GetTickets';
import { HoldCountdown } from './HoldCountdown';
import { HolderNameField } from './HolderNameField';
import type { SeasonPass } from './PassConfirmation';

/** Spec 042 SP9: the needs-name line's id, which Buy pass is described by. */
const NEEDS_NAME_ID = 'pass-needs-name';

const events = (n: number): string => `${n} ${n === 1 ? 'event' : 'events'}`;

/** What the page does with a buy's answer (SP13, SP14). */
export interface BuyHandlers {
  /** Bought: the pass, and the price shown when Buy pass was pressed. */
  onBought(pass: SeasonPass, shownPrice: string): void;
  /** Refused: nothing was bought. */
  onRefused(status: number, error: ErrorEnvelope | undefined): void;
  /** In flight or settled (the countdown's end waits for it). */
  onBuying?(on: boolean): void;
}

/**
 * Spec 042 SP12 (spec 006): Buy pass, `buySeasonPass` with one request id per confirmation,
 * retried by Check again as `use-buy.ts` retries Confirm order.
 */
function usePassBuy(seasonId: string, waits: WaitsApi) {
  // The status of the last refusal, which `usePurchase` does not keep.
  const status = useRef(0);
  const buyer = usePurchase<{ holderName: string; tierName?: string }, SeasonPass>(
    async (api, body) => {
      const answer = await api.POST('/seasons/{id}/passes', {
        params: { path: { id: seasonId } },
        body,
      });
      status.current = answer.response.status;
      return answer as { data?: SeasonPass; error?: unknown; response: Response };
    },
    waits,
  );
  return { ...buyer, status };
}

/** The unknown outcome, as the event page and the cart show it (spec 006, SP12). */
function UnknownOutcome({
  waits,
  onCheckAgain,
  button,
}: {
  waits: WaitsApi;
  onCheckAgain(): void;
  button: React.RefObject<HTMLButtonElement | null>;
}) {
  return (
    <div role="alert" className="banner banner--conflict">
      <div className="banner__body">
        <p>We couldn&apos;t confirm whether your order went through.</p>
        <p>
          Check again, which never places a second order, or look for it in{' '}
          <Link to="/my-tickets">My tickets</Link>.
        </p>
        {waits.waits.BUY && <WaitMessage wait={waits.waits.BUY} />}
        <button
          ref={button}
          type="button"
          className="btn btn--ghost"
          aria-disabled={waits.waits.BUY ? true : undefined}
          onClick={onCheckAgain}
        >
          Check again
        </button>
      </div>
    </div>
  );
}

/** SP9: the needs-name line, while the name is the only thing keeping Buy pass disabled. */
function NeedsName({ text }: { text: string | null }) {
  return text === null ? null : (
    <p id={NEEDS_NAME_ID} className="note">
      {text}
    </p>
  );
}

/**
 * Spec 042 FR-020, FR-021 (parity SP8, SP9, SP12): the Your pass box of a seated Season. With a
 * live hold: the seat with its level and pass price, the number of events, the countdown with its
 * 1-minute warning, Name on tickets, [Buy pass, Release seat], then the needs-name line and the
 * BUY wait. Without one: "No seat held yet."
 */
export function SeasonPassBox({
  season,
  hold,
  secondsLeft,
  warning,
  waits,
  onRelease,
  ...handlers
}: {
  season: Season;
  hold: PassHold | null;
  secondsLeft: number | null;
  warning: string | null;
  waits: WaitsApi;
  onRelease(): void;
} & BuyHandlers) {
  const [holderName, setHolderName] = useState('');
  const buyer = usePassBuy(season.id, waits);
  const phase = buyer.phase;
  const buyButton = useRef<HTMLButtonElement>(null);
  const checkAgainButton = useRef<HTMLButtonElement>(null);
  const { reset } = buyer;
  // A new hold is a new purchase (a new request id).
  useEffect(() => reset(), [hold?.id, reset]);
  // Spec 042 review: while a buy is confirming or its outcome unknown, what it buys is fixed, and
  // Check again compares the price charged with the price shown when it was first sent.
  const locked = phase.kind === 'confirming' || phase.kind === 'unknown';
  const shownAtSend = useRef<string | null>(null);

  const nameOk = holderNameProblem(holderName) === null;
  const needsName = nameNeededToBuy({
    nameOk,
    usableWithName: phase.kind === 'choosing',
    waiting: waits.waits.BUY !== undefined,
  });

  async function buy(h: PassHold): Promise<void> {
    // Spec 026 FR-013: waiting out the limit, Buy pass does nothing (and nothing is in flight).
    if ((!nameOk && phase.kind !== 'unknown') || waits.waits.BUY) return;
    handlers.onBuying?.(true);
    const checking = phase.kind === 'unknown';
    const pressed = checking ? checkAgainButton : buyButton;
    if (!checking || shownAtSend.current === null) shownAtSend.current = h.price;
    const shown = shownAtSend.current;
    const outcome = await buyer.buy({ holderName }, pressed);
    settle(outcome, shown);
  }

  function settle(outcome: BuyOutcome<SeasonPass>, shown: string): void {
    // Still in progress: Check again settles it.
    if (outcome.kind === 'unknown' || outcome.kind === 'busy') return;
    handlers.onBuying?.(false);
    if (outcome.kind === 'done') handlers.onBought(outcome.order, shown);
    else if (outcome.kind === 'refused') handlers.onRefused(buyer.status.current, outcome.error);
  }

  return (
    <section className="note reservation" aria-labelledby="your-pass-heading">
      <h3 id="your-pass-heading">Your pass</h3>
      {hold === null ? (
        <p>No seat held yet.</p>
      ) : (
        <>
          <p>{seatWithPrice(hold.seat, hold.levelName, hold.price)}</p>
          <p>{`For ${events(hold.eventIds.length)}`}</p>
          <HoldCountdown secondsLeft={secondsLeft ?? hold.secondsLeft} warning={warning} />
          <HolderNameField
            value={holderName}
            disabled={locked}
            onChange={(v) => {
              setHolderName(v);
              reset();
            }}
          />
          {phase.kind === 'unknown' || (phase.kind === 'confirming' && phase.checking) ? (
            <UnknownOutcome
              waits={waits}
              button={checkAgainButton}
              onCheckAgain={() => void buy(hold)}
            />
          ) : (
            <>
              <div className="form__actions">
                <button
                  ref={buyButton}
                  type="button"
                  className="btn btn--primary"
                  disabled={!nameOk || phase.kind !== 'choosing'}
                  aria-disabled={waits.waits.BUY ? true : undefined}
                  aria-describedby={needsName !== null ? NEEDS_NAME_ID : undefined}
                  onClick={() => void buy(hold)}
                >
                  {phase.kind === 'confirming' ? 'Buying…' : 'Buy pass'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={phase.kind !== 'choosing'}
                  onClick={onRelease}
                >
                  Release seat
                </button>
              </div>
              <NeedsName text={needsName} />
              {waits.waits.BUY && <WaitMessage wait={waits.waits.BUY} />}
            </>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Spec 042 FR-011 (parity SP11; research R10): a general-admission Season's purchase: Ticket
 * type (one radio per price, the first chosen when there is only one), Name on tickets, the total
 * for the Season's events, and Buy pass, disabled until a type is chosen and the name is valid.
 */
export function GaPassBox({
  season,
  waits,
  ...handlers
}: { season: Season; waits: WaitsApi } & BuyHandlers) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [holderName, setHolderName] = useState('');
  const buyer = usePassBuy(season.id, waits);
  const phase = buyer.phase;
  const buyButton = useRef<HTMLButtonElement>(null);
  const checkAgainButton = useRef<HTMLButtonElement>(null);
  const prices = season.prices.filter((p) => p.tierName !== null);
  // The first is chosen when there is only one; a choice gone from a Season read again is dropped.
  const tier =
    prices.find((p) => p.tierName === chosen) ?? (prices.length === 1 ? prices[0] : null);
  const n = liveEvents(season).length;
  const nameOk = holderNameProblem(holderName) === null;
  // Spec 042 review: as the seated box (what is bought is fixed while confirming or unknown).
  const locked = phase.kind === 'confirming' || phase.kind === 'unknown';
  const shownAtSend = useRef<string | null>(null);
  const needsName = nameNeededToBuy({
    nameOk,
    usableWithName: tier !== null && phase.kind === 'choosing',
    waiting: waits.waits.BUY !== undefined,
  });

  async function buy(): Promise<void> {
    // Check again repeats the first request as it was sent (usePurchase), even if the type chosen
    // then is gone from the Season read since; the price compared is the one shown then.
    const checking = phase.kind === 'unknown';
    if (!checking && (!tier?.tierName || !nameOk)) return;
    const pressed = checking ? checkAgainButton : buyButton;
    if (!checking || shownAtSend.current === null) shownAtSend.current = tier?.price ?? null;
    const shown = shownAtSend.current ?? '';
    const outcome = await buyer.buy({ holderName, tierName: tier?.tierName ?? '' }, pressed);
    if (outcome.kind === 'done') handlers.onBought(outcome.order, shown);
    else if (outcome.kind === 'refused') handlers.onRefused(buyer.status.current, outcome.error);
  }

  return (
    <>
      <fieldset>
        <legend>Ticket type</legend>
        {prices.map((p) => (
          <label key={p.tierName} className="choice">
            <input
              type="radio"
              name="pass-tier"
              value={p.tierName ?? ''}
              checked={tier?.tierName === p.tierName}
              disabled={locked}
              onChange={() => {
                setChosen(p.tierName);
                buyer.reset();
              }}
            />{' '}
            {`${p.tierName}, ${usd(p.price)}`}
          </label>
        ))}
      </fieldset>
      <HolderNameField
        value={holderName}
        disabled={locked}
        onChange={(v) => {
          setHolderName(v);
          buyer.reset();
        }}
      />
      {tier && <p>{`Total: ${usd(tier.price)} for ${events(n)}`}</p>}
      {phase.kind === 'unknown' || (phase.kind === 'confirming' && phase.checking) ? (
        <UnknownOutcome waits={waits} button={checkAgainButton} onCheckAgain={() => void buy()} />
      ) : (
        <>
          <div className="form__actions">
            <button
              ref={buyButton}
              type="button"
              className="btn btn--primary"
              disabled={tier === null || !nameOk || phase.kind !== 'choosing'}
              aria-disabled={waits.waits.BUY ? true : undefined}
              aria-describedby={needsName !== null ? NEEDS_NAME_ID : undefined}
              onClick={() => void buy()}
            >
              {phase.kind === 'confirming' ? 'Buying…' : 'Buy pass'}
            </button>
          </div>
          <NeedsName text={needsName} />
          {waits.waits.BUY && <WaitMessage wait={waits.waits.BUY} />}
        </>
      )}
    </>
  );
}
