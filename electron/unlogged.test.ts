import { describe, expect, it } from 'vitest';
import { UNLOGGED_SQL, unloggedCount, type ReadOnlyDb } from '../src/services/unloggedCount';

/** A fake database that records every statement and answers per table. */
function fakeDb(rows: { sessions: unknown[]; adhoc: unknown[]; proposals: unknown[] }) {
  const prepared: string[] = [];
  const params: string[][] = [];
  const db: ReadOnlyDb = {
    prepare: (sql: string) => {
      prepared.push(sql);
      const table = sql.includes('pomodoro_sessions') ? 'sessions' : sql.includes('adhoc_entries') ? 'adhoc' : 'proposals';
      return { all: (...p: string[]) => { params.push(p); return rows[table]; } };
    },
  };
  return { db, prepared, params };
}

describe('unloggedCount (the sidebar "N to log")', () => {
  it('counts sessions that are not breaks, adhoc rows and non-dismissed meetings, none of them logged', () => {
    const { db } = fakeDb({
      sessions: [{ source: 'pomodoro', logged: 0 }, { source: 'manual', logged: 0 }, { source: 'break', logged: 0 }],
      adhoc: [{ logged: 0 }, { logged: 0 }],
      proposals: [{ dismissed: 0, logged: 0 }],
    });
    expect(unloggedCount(db, '2026-11-15', '2026-11-28')).toBe(6 - 1); // the break is not work
  });

  it('is 0 when nothing is waiting', () => {
    expect(unloggedCount(fakeDb({ sessions: [], adhoc: [], proposals: [] }).db, '2026-11-15', '2026-11-28')).toBe(0);
  });

  it('only reads: three SELECTs, no write verbs', () => {
    const { db, prepared } = fakeDb({ sessions: [], adhoc: [], proposals: [] });
    unloggedCount(db, '2026-11-15', '2026-11-28');
    expect(prepared).toHaveLength(3);
    for (const sql of prepared) {
      expect(sql.trim()).toMatch(/^SELECT /);
      expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE|PRAGMA)\b/i);
    }
    expect(Object.values(UNLOGGED_SQL)).toEqual(prepared);
  });

  it('asks only for the given local dates (from and to, both included) in all three queries', () => {
    const { db, params } = fakeDb({ sessions: [], adhoc: [], proposals: [] });
    unloggedCount(db, '2026-11-15', '2026-11-28');
    expect(params).toEqual([['2026-11-15', '2026-11-28'], ['2026-11-15', '2026-11-28'], ['2026-11-15', '2026-11-28']]);
    for (const sql of Object.values(UNLOGGED_SQL)) expect(sql).toContain('BETWEEN');
  });

  it('the SQL leaves out logged rows, breaks are dropped by the rule and dismissed meetings in SQL', () => {
    expect(UNLOGGED_SQL.sessions).toContain('!= 1');
    expect(UNLOGGED_SQL.adhoc).toContain('!= 1');
    expect(UNLOGGED_SQL.proposals).toContain('dismissed = 0');
  });
});
