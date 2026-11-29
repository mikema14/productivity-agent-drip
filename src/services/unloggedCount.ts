import { countToLog, type UnloggedRows } from '../utils/unlogged';

/** The part of a better-sqlite3 database this read needs (so a test can hand in a fake). */
export interface ReadOnlyDb {
  prepare: (sql: string) => { all: (...params: string[]) => unknown[] };
}

/** Only these three SELECTs; nothing here writes. Rows that are already logged are left out in SQL; the pure rule checks again. */
export const UNLOGGED_SQL = {
  sessions: `SELECT source, logged FROM pomodoro_sessions WHERE COALESCE(logged, 0) != 1 AND date(start_at) BETWEEN date(?) AND date(?)`,
  adhoc: `SELECT logged FROM adhoc_entries WHERE COALESCE(logged, 0) != 1 AND date BETWEEN ? AND ?`,
  proposals: `SELECT dismissed, logged FROM calendar_proposals WHERE dismissed = 0 AND COALESCE(logged, 0) != 1 AND date BETWEEN ? AND ?`,
} as const;

/** How many rows Review would list under "To log" on the local dates `from` to `to` (both included, `YYYY-MM-DD`). */
export function unloggedCount(db: ReadOnlyDb, from: string, to: string): number {
  const rows: UnloggedRows = {
    sessions: db.prepare(UNLOGGED_SQL.sessions).all(from, to) as UnloggedRows['sessions'],
    adhoc: db.prepare(UNLOGGED_SQL.adhoc).all(from, to) as UnloggedRows['adhoc'],
    proposals: db.prepare(UNLOGGED_SQL.proposals).all(from, to) as UnloggedRows['proposals'],
  };
  return countToLog(rows);
}
