import { describe, expect, it } from 'vitest';
import { countToLog, type UnloggedRows } from './unlogged';
import { logSummary } from '../components/DailyLog/reviewLogic';
import type { LogEntry } from '../stores/logStore';

/** The same mapping `logStore.loadDay` applies to a day's table rows. */
type Dated = { date: string };
interface DayRows { sessions: Array<UnloggedRows['sessions'][number] & Dated>; adhoc: Array<UnloggedRows['adhoc'][number] & Dated>; proposals: Array<UnloggedRows['proposals'][number] & Dated> }
function entriesOf(rows: DayRows): LogEntry[] {
  let n = 0;
  const base = (date: string) => ({ id: `r${n++}`, date, startTime: null, durationMinutes: 25, taskId: null, title: 't', comment: null, billable: true, markedToLog: false });
  return [
    ...rows.sessions.map(s => ({ ...base(s.date), type: 'pomodoro' as const, source: (s.source as LogEntry['source']) || 'pomodoro', logged: s.logged === 1 })),
    ...rows.adhoc.map(e => ({ ...base(e.date), type: 'adhoc' as const, logged: e.logged === 1 })),
    ...rows.proposals.filter(p => p.dismissed === 0).map(p => ({ ...base(p.date), type: 'calendar' as const, logged: p.logged === 1 })),
  ] as LogEntry[];
}

describe('countToLog agrees with Review\'s "To log" (logSummary), summed over every day', () => {
  const rows = {
    sessions: [
      { date: '2026-11-25', source: 'pomodoro', logged: 0 }, { date: '2026-11-25', source: 'pomodoro', logged: 1 },
      { date: '2026-11-26', source: 'break', logged: 0 }, { date: '2026-11-27', source: 'manual', logged: 0 },
      { date: '2026-11-28', source: 'calendar', logged: 0 },
    ],
    adhoc: [{ date: '2026-11-24', logged: 0 }, { date: '2026-11-28', logged: 1 }, { date: '2026-11-28', logged: 0 }],
    proposals: [
      { date: '2026-11-27', dismissed: 0, logged: 0 }, { date: '2026-11-27', dismissed: 1, logged: 0 }, { date: '2026-11-28', dismissed: 0, logged: 1 },
    ],
  };

  it('over all days it equals the sum of Review\'s day counts', () => {
    const days = [...new Set([...rows.sessions, ...rows.adhoc, ...rows.proposals].map(r => r.date))];
    const perDay = days.map(d => {
      const day = { sessions: rows.sessions.filter(r => r.date === d), adhoc: rows.adhoc.filter(r => r.date === d), proposals: rows.proposals.filter(r => r.date === d) };
      return logSummary(entriesOf(day)).toLog.count;
    });
    expect(perDay.reduce((a, b) => a + b, 0)).toBe(countToLog(rows));
    expect(countToLog(rows)).toBe(6);
  });

  it('a break, a logged row and a dismissed meeting are not counted', () => {
    expect(countToLog({ sessions: [{ source: 'break', logged: 0 }, { source: 'pomodoro', logged: 1 }], adhoc: [{ logged: 1 }], proposals: [{ dismissed: 1, logged: 0 }] })).toBe(0);
  });
});
