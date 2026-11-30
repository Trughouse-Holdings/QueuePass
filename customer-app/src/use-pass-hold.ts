import { useCallback, useRef, useState } from 'react';
import type { ApiComponents } from '@queuepass/shared';
import { useAuth } from '@queuepass/shared/web';

/** Spec 042: the caller's live pass hold of one seat at every event of a Season. */
export type PassHold = ApiComponents['schemas']['PassHold'];

/**
 * Spec 042 FR-010, FR-020 (parity SP7–SP10, SP14): the customer's pass hold for a Season, as the
 * Backend has it, read on load and with every overview read.
 */
export function usePassHold(seasonId: string) {
  const { api, signIn } = useAuth();
  const [hold, setHold] = useState<PassHold | null>(null);
  const reading = useRef(false);

  /** SP10: `getMyPassHold`; `200` restores the box, `404` shows none. */
  const readHold = useCallback(async (): Promise<void> => {
    if (reading.current) return;
    reading.current = true;
    try {
      const { data, response } = await api.GET('/seasons/{id}/pass-hold', {
        params: { path: { id: seasonId } },
      });
      if (response.status === 401) await signIn();
      else if (response.ok && data) setHold(data);
      else if (response.status === 404) setHold(null);
    } catch {
      // The next read tries again.
    } finally {
      reading.current = false;
    }
  }, [api, signIn, seasonId]);

  return { hold, readHold };
}
