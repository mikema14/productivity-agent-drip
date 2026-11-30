import { useEffect, useRef, useState } from 'react';
import { useAgendaStore } from './agendaStore';
import { agendaPost, logClick, type AgendaHistory } from './agendaApi';
import { LABEL } from './deskActions';
import {
  SOURCES, SOURCE_NAME, barScale, cardTimeText, closedDay, closedTitle, dayText, daySegments, hasWeekend, isEmptyWeek, stepsText, timeText, visibleDays, weekLabel,
} from './historyLogic';

/** How often the open week is read again (the numbers move while you track time). */
const REFRESH_MS = 30_000;

function Stat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="ad-stat">
      <i>{label}</i>
      <b data-testid={testId}>{value}</b>
    </div>
  );
}

function Week({ h }: { h: AgendaHistory }) {
  const [busy, setBusy] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Reopen: one request; the server runs `reopen`, the card is new again and shows in Today. */
  const reopen = async (id: number) => {
    setBusy(id); setProblem(null);
    void logClick(id, LABEL.reopen);
    const r = await agendaPost<{ ok?: boolean; error?: string; message?: string }>('/api/act', { id, action: 'reopen' });
    const bad = !r.ok ? r.error : r.data && r.data.ok === false ? (r.data.message || r.data.error || 'It could not be reopened.') : null;
    if (bad) setProblem(bad);
    else { await useAgendaStore.getState().refresh(); await useAgendaStore.getState().loadHistory(); }
    setBusy(null);
  };
  const days = visibleDays(h.days);
  const scale = barScale(h.days);
  return (
    <>
      <div className="ad-hstats" role="group" aria-label="The week in four numbers">
        <Stat label="Tracked" value={timeText(h.totals.logged_minutes)} testId="history-tracked" />
        <Stat label="Cards closed" value={String(h.totals.cards_closed)} testId="history-closed" />
        <Stat label="Waited over a day" value={String(h.totals.waited_over_day)} testId="history-waited" />
        <Stat label="Steps run unchanged" value={stepsText(h.totals.steps_run_unchanged)} testId="history-steps" />
      </div>
      <div className="ad-hdays" role="img" aria-label={`Time per day: ${days.map(dayText).join(', ')}`}>
        {days.map(d => (
          <div key={d.date} className="ad-hday" title={dayText(d)}>
            <div className="ad-hstack">
              {daySegments(d, scale).map(s => <i key={s.source} className={`s-${s.source}`} style={{ height: `${s.percent}%` }} />)}
            </div>
            <span>{dayText(d)}</span>
          </div>
        ))}
      </div>
      {problem ? <div className="ad-err" role="alert">Could not reopen: {problem}</div> : null}
      {h.closed.length === 0 ? (
        <div className="ad-empty">
          <b>{isEmptyWeek(h) ? 'Nothing this week' : 'No card closed this week'}</b>
          {isEmptyWeek(h) ? 'No time was tracked and no card was closed.' : 'Cards you approve, answer, finish or dismiss show up here.'}
        </div>
      ) : (
        <div className="ad-hwrap">
          <table className="ad-htable">
            <thead>
              <tr><th scope="col">Closed</th><th scope="col">Task</th><th scope="col">How it ended</th><th scope="col" className="r">Time</th><th scope="col" className="r">Day</th><th scope="col" aria-label="Reopen" /></tr>
            </thead>
            <tbody>
              {h.closed.map(c => (
                <tr key={c.id} data-testid="history-row">
                  <td>
                    <span className="ad-hwhat">
                      <span className={`ad-st ${c.state === 'dismissed' ? 'new' : 'done'}`} aria-hidden="true" />
                      <span className="t" title={closedTitle(c)}>{closedTitle(c)}</span>
                      {c.waited ? <span className="ad-tag" title="It waited on you for more than a working day">waited</span> : null}
                    </span>
                  </td>
                  <td>{c.task_id ? <span className="ad-id" data-task-id={String(c.task_id)}>{c.task_id}</span> : <span aria-label="No task">{'—'}</span>}</td>
                  <td>{c.outcome}</td>
                  <td className="r">{cardTimeText(c.minutes)}</td>
                  <td className="r">{closedDay(c.closed_at)}</td>
                  <td><button type="button" className="ad-btn ghost" disabled={busy !== null} title="Put the card back in Today as new" onClick={() => void reopen(c.id)}>{LABEL.reopen}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/**
 * History (C11, replaces Insights): one week of time from every source and the cards that closed in it. Read only. The arrows
 * step by week and stop at this week (no future); a week with nothing in it shows zeros.
 */
export default function HistoryView() {
  const history = useAgendaStore(s => s.history);
  const error = useAgendaStore(s => s.historyError);
  const week = useAgendaStore(s => s.historyWeek);

  useEffect(() => {
    void useAgendaStore.getState().loadHistory();
    const id = setInterval(() => { void useAgendaStore.getState().loadHistory(); }, REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  // Insights was the only thing that refreshed `weekly_summaries` (Raycast's weekly-stats reads it): the same call, once per week shown
  const summarised = useRef(new Set<string>());
  const shownWeek = history && (week === null || history.week === week) ? history.week : null;
  useEffect(() => {
    if (!shownWeek || summarised.current.has(shownWeek)) return;
    summarised.current.add(shownWeek);
    void Promise.resolve(window.dashboardAPI?.computeWeeklySummary?.(shownWeek)).catch(() => { /* no data yet */ });
  }, [shownWeek]);

  const go = (to: string | null) => useAgendaStore.getState().setHistoryWeek(to);
  // the arrows work on the data that is on screen; before the first answer there is no week to step from
  const shown = history && (week === null || history.week === week) ? history : null;

  return (
    <section className="ad-history" aria-label="History">
      <div className="ad-lhead">
        <h2>History</h2>
        <span className="ad-wk" role="group" aria-label="Week">
          <button type="button" className="ad-btn ghost" aria-label="Previous week" disabled={!shown} title={shown ? undefined : 'Loading the week'} onClick={() => shown && go(shown.prev)}>{'‹'}</button>
          <b data-testid="history-week">{shown ? `Week ${weekLabel(shown.week, hasWeekend(shown.days))}` : 'Week'}</b>
          <button type="button" className="ad-btn ghost" aria-label="Next week" disabled={!shown?.next} title={shown?.next ? undefined : shown ? 'This is the latest week' : 'Loading the week'} onClick={() => shown?.next && go(shown.next)}>{'›'}</button>
        </span>
        <span className="ad-hkey" aria-label="Colours">
          {SOURCES.map(s => <span key={s}><i className={`s-${s}`} aria-hidden="true" />{SOURCE_NAME[s]}</span>)}
        </span>
      </div>
      <div className="ad-scroll">
        {shown && error ? <div className="ad-err" role="alert">Could not refresh: {error}</div> : null}
        {shown ? <Week h={shown} /> : error ? (
          <div className="ad-empty" role="alert">
            <b>History could not be read</b>
            {error}
            <div style={{ marginTop: 10 }}><button type="button" className="ad-btn" onClick={() => void useAgendaStore.getState().loadHistory()}>Try again</button></div>
          </div>
        ) : <div className="ad-empty"><b>Loading…</b></div>}
      </div>
    </section>
  );
}
