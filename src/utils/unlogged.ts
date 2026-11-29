/**
 * "To log" over every day: the same rule as Review's `logSummary(...).toLog.count` (work rows that are not logged),
 * applied to raw table rows instead of one day's entries. Breaks are not work; a dismissed meeting is not shown in
 * Review, so it is not counted. Pure; the main process feeds it rows (`electron/unlogged.ts`).
 */
export interface UnloggedRows {
  sessions: Array<{ source: string | null; logged: number | null }>;
  adhoc: Array<{ logged: number | null }>;
  proposals: Array<{ dismissed: number | null; logged: number | null }>;
}

export function countToLog({ sessions, adhoc, proposals }: UnloggedRows): number {
  return (
    sessions.filter(s => s.source !== 'break' && s.logged !== 1).length +
    adhoc.filter(e => e.logged !== 1).length +
    proposals.filter(p => p.dismissed === 0 && p.logged !== 1).length
  );
}
