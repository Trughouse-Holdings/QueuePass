import { Link } from 'react-router-dom';

/**
 * Spec 042 FR-001 (parity SP1, SL13; research R14): the two views of Events, under its heading on
 * `/`, `/events` and `/events/seasons`. The current one has `aria-current="page"` and
 * `subtab--active`; Single tickets keeps no filters.
 */
export function EventsTabs({ current }: { current: 'single' | 'seasons' }) {
  const tab = (to: string, which: 'single' | 'seasons', label: string) => (
    <Link
      to={to}
      className={`subtab${current === which ? ' subtab--active' : ''}`}
      aria-current={current === which ? 'page' : undefined}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Events view" className="subtabs">
      {tab('/events', 'single', 'Single tickets')}
      {tab('/events/seasons', 'seasons', 'Season tickets')}
    </nav>
  );
}
