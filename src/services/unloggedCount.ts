import { countToLog, type UnloggedRows } from '../utils/unlogged';

/** The part of a better-sqlite3 database this read needs (so a test can hand in a fake). */
export interface ReadOnlyDb {
  prepare: (sql: string) => { all: () => unknown[] };
}

/** Only these three SELECTs; nothing here writes. Rows that are already logged are left out in SQL; the pure rule checks again. */
export const UNLOGGED_SQL = {
  sessions: `SELECT source, logged FROM pomodoro_sessions WHERE COALESCE(logged, 0) != 1`,
  adhoc: `SELECT logged FROM adhoc_entries WHERE COALESCE(logged, 0) != 1`,
  proposals: `SELECT dismissed, logged FROM calendar_proposals WHERE dismissed = 0 AND COALESCE(logged, 0) != 1`,
} as const;

/** How many rows Review would list under "To log", over all days. */
export function unloggedCount(db: ReadOnlyDb): number {
  const rows: UnloggedRows = {
    sessions: db.prepare(UNLOGGED_SQL.sessions).all() as UnloggedRows['sessions'],
    adhoc: db.prepare(UNLOGGED_SQL.adhoc).all() as UnloggedRows['adhoc'],
    proposals: db.prepare(UNLOGGED_SQL.proposals).all() as UnloggedRows['proposals'],
  };
  return countToLog(rows);
}
