import { useState } from 'react';
import { holderNameMessage, holderNameProblem } from '@queuepass/shared';

/**
 * Spec 017 FR-001 (research R2), spec 042 FR-020 (parity SP8; research R14): Name on tickets, the
 * same markup and rules as the cart's inline field: the hint, and the shared rule's message once
 * the field was left, linked to it. Used by the Your pass box only; the inline fields of
 * `GetTickets` and the cart stay as they are.
 */
export function HolderNameField({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange(value: string): void;
  /** Spec 042 review: while a buy is confirming or its outcome unknown, the name can't change. */
  disabled?: boolean;
}) {
  const [touched, setTouched] = useState(false);
  const problem = holderNameProblem(value);
  const error = touched && problem !== null ? holderNameMessage(problem) : null;
  return (
    <div className="holder-name">
      <label htmlFor="holder-name">Name on tickets</label>
      <input
        id="holder-name"
        type="text"
        value={value}
        autoComplete="name"
        aria-describedby={
          error !== null ? 'holder-name-hint holder-name-error' : 'holder-name-hint'
        }
        aria-invalid={error !== null ? true : undefined}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setTouched(true)}
      />
      <p id="holder-name-hint" className="note">
        Your name, as on the photo ID you&apos;ll show at the gate. It goes on every ticket.
      </p>
      {error !== null && (
        <p id="holder-name-error" className="banner banner--error">
          {error}
        </p>
      )}
    </div>
  );
}
