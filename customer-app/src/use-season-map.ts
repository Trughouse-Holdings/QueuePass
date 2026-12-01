import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiComponents } from '@queuepass/shared';
import { useAuth } from '@queuepass/shared/web';

/** Spec 042 research R8: the open section is read every second, the overview every 5. */
export const SECTION_EVERY_MS = 1_000;
export const OVERVIEW_EVERY_MS = 5_000;
/** After a failed read: 1 s, doubling, at most 10 s (the cart's back-off, spec 033). */
const BACK_OFF_MS = 1_000;
const BACK_OFF_MAX_MS = 10_000;

/** The contract's venue map and section, as the shared map component reads them. */
type VenueMap = ApiComponents['schemas']['VenueMap'];
type VenueMapSection = ApiComponents['schemas']['VenueMapSection'];

/** The wait before the next read after `failures` failed reads in a row. */
export const backOff = (failures: number): number =>
  Math.min(BACK_OFF_MS * 2 ** (failures - 1), BACK_OFF_MAX_MS);

/**
 * Spec 042 research R8 (parity SP6): reads with `read` every `everyMs` while `active` and the
 * document is visible: at once when started (or when `key` changes), stopped while hidden and read
 * at once on becoming visible. One read at a time; `read` says whether it succeeded, and after a
 * failure the next read waits 1 s, doubling to 10 s, until one succeeds. The function returned
 * reads at once (after the read in flight, if any), as after a hold, release, refusal or run-out.
 * With `immediate` false, the first read waits `everyMs` (what it reads was just loaded).
 */
export function usePoll(
  read: () => Promise<boolean>,
  everyMs: number,
  active: boolean,
  key: string,
  immediate = true,
): () => void {
  const readRef = useRef(read);
  readRef.current = read;
  const now = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let inFlight = false;
    let again = false;
    let stopped = false;
    const visible = (): boolean => document.visibilityState !== 'hidden';
    const stop = (): void => {
      clearTimeout(timer);
      timer = undefined;
    };
    const run = async (): Promise<void> => {
      stop();
      if (stopped || !visible()) return;
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      let ok = false;
      try {
        ok = await readRef.current();
      } catch {
        ok = false;
      }
      inFlight = false;
      if (stopped) return;
      failures = ok ? 0 : failures + 1;
      if (again) {
        again = false;
        void run();
        return;
      }
      if (visible()) timer = setTimeout(() => void run(), ok ? everyMs : backOff(failures));
    };
    const onVisibility = (): void => {
      if (visible()) void run();
      else stop();
    };
    now.current = () => void run();
    if (immediate) void run();
    else if (visible()) timer = setTimeout(() => void run(), everyMs);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      stop();
      now.current = () => undefined;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, everyMs, key, immediate]);

  return useCallback(() => now.current(), []);
}

export interface SeasonMapState {
  /** The overview, as last read; kept on screen while a read runs or after one fails. */
  map: VenueMap | null;
  /** Whether the last overview read failed (no answer, or an error other than 404). */
  failed: boolean;
  /** The open section's seats, as last read; `null` until read, or when another is open. */
  section: VenueMapSection | null;
  /** Reads the overview and the open section again at once (SP6). */
  refresh(): void;
}

/**
 * Spec 042 FR-004 (parity SP6; research R8): a seated Season's venue map, kept current by
 * polling, never a stream: the open section every second and the overview every 5 seconds while
 * visible, backing off after a failed read. `onOverview` runs with each overview read (the page
 * reads the pass hold with it, SP10); `onMissing` when the map is `404` (the Season changed, so
 * the page reads it again).
 */
export function useSeasonMap(
  seasonId: string,
  openSectionId: string | null,
  {
    active = true,
    onOverview,
    onMissing,
  }: { active?: boolean; onOverview?: () => void; onMissing?: () => void } = {},
): SeasonMapState {
  const { api, signIn } = useAuth();
  const [map, setMap] = useState<VenueMap | null>(null);
  const [failed, setFailed] = useState(false);
  const [section, setSection] = useState<VenueMapSection | null>(null);
  const handlers = useRef({ onOverview, onMissing });
  handlers.current = { onOverview, onMissing };

  const readMap = async (): Promise<boolean> => {
    handlers.current.onOverview?.();
    let answer;
    try {
      answer = await api.GET('/seasons/{id}/venue-map', { params: { path: { id: seasonId } } });
    } catch {
      setFailed(true);
      return false;
    }
    const { data, response } = answer;
    if (response.status === 401) {
      await signIn();
      return false;
    }
    if (response.ok && data) {
      setMap(data as VenueMap);
      setFailed(false);
      return true;
    }
    if (response.status === 404) handlers.current.onMissing?.();
    else setFailed(true);
    return false;
  };
  const nowMap = usePoll(readMap, OVERVIEW_EVERY_MS, active, `map:${seasonId}`);

  const readSection = async (): Promise<boolean> => {
    if (openSectionId === null) return true;
    const { data, response } = await api.GET('/seasons/{id}/venue-map/sections/{sectionId}', {
      params: { path: { id: seasonId, sectionId: openSectionId } },
    });
    if (response.status === 401) {
      await signIn();
      return false;
    }
    if (response.ok && data) {
      setSection(data as VenueMapSection);
      return true;
    }
    return false;
  };
  const nowSection = usePoll(
    readSection,
    SECTION_EVERY_MS,
    active && openSectionId !== null,
    `section:${seasonId}:${openSectionId}`,
  );

  const refresh = useCallback(() => {
    nowMap();
    nowSection();
  }, [nowMap, nowSection]);

  return {
    map,
    failed,
    section: section && section.sectionId === openSectionId ? section : null,
    refresh,
  };
}
