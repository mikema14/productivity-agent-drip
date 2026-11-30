import { useEffect, useId, useState } from 'react';
import type { TaskCache } from '../../../types';
import { useTaskSearch } from '../../../hooks/useTaskSearch';
import { todayString } from '../../DailyLog/reviewLogic';
import type { AgendaCard } from './agendaApi';
import type { DetailActions } from './CardDetail';
import { LABEL } from './deskActions';
import { finishReport } from './deskLogic';
import { LENGTH_LABEL, canLog, finishLabel, logLabel, minutesOf, needsTask, taskOf } from './deskTime';
import { parseDuration } from '../../DailyLog/reviewLogic';

/** Time of a card in Log time (B25 to B27): length (nothing preselected), custom minutes, the Easy8 task for a card without one, Log, No time. */

const SUGGESTIONS = 6;

/** Tasks Drip remembers: the Timer's recent list first, the plain recent list when that is not there. Empty when Drip has none. */
function useRecentTasks(): TaskCache[] {
  const [tasks, setTasks] = useState<TaskCache[]>([]);
  useEffect(() => {
    let alive = true;
    const api = window.logAPI;
    const load = api?.getRankedRecentTasks ? api.getRankedRecentTasks(SUGGESTIONS, todayString()) : api?.getRecentTasks?.();
    Promise.resolve(load).then(r => { if (alive && Array.isArray(r)) setTasks(r as TaskCache[]); }).catch(() => { /* no suggestions, the field still works */ });
    return () => { alive = false; };
  }, []);
  return tasks;
}

/** The field takes a number or a name: digits are the task, any other text searches the tasks Drip knows by title and project. */
function TaskField({ shown, edited, onType, onPick, disabled }: {
  shown: string; edited: boolean; onType: (text: string) => void; onPick: (t: TaskCache) => void; disabled: boolean;
}) {
  const recents = useRecentTasks();
  const { results } = useTaskSearch(edited ? shown : '', recents);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const list = results.slice(0, SUGGESTIONS);
  const id = useId();
  const show = open && list.length > 0;
  const pick = (t: TaskCache) => { onPick(t); setOpen(false); setHi(-1); };
  return (
    <div className="ad-taskwrap">
      <input
        className="ad-taskf"
        type="text"
        autoComplete="off"
        placeholder="Easy8 task number or name"
        aria-label="Easy8 task"
        aria-autocomplete="list"
        aria-expanded={show}
        aria-controls={`${id}-sugg`}
        disabled={disabled}
        value={shown}
        onChange={e => { onType(e.target.value); setHi(-1); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => { setOpen(false); setHi(-1); }}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.stopPropagation(); (e.target as HTMLElement).blur(); return; }
          if (!show) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(list.length - 1, h + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(-1, h - 1)); }
          else if (e.key === 'Enter' && hi >= 0) { e.preventDefault(); pick(list[hi]); }
        }}
      />
      {show ? (
        <div className="ad-sugg" id={`${id}-sugg`} role="listbox" aria-label="Tasks Drip remembers">
          {list.map((t, i) => (
            <div
              key={t.task_id}
              role="option"
              aria-selected={i === hi}
              className={i === hi ? 'on' : undefined}
              // mouse down before the field loses focus, so the pick is not lost
              onMouseDown={e => { e.preventDefault(); pick(t); }}
            >
              <span className="ad-id">{t.task_id}</span>
              <span className="t">{[t.title, t.project_name].filter(Boolean).join(' · ')}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The finish screen's duration: "2h", "45m", "1h30" or minutes; a good value is the length Finish and log sends. */
function DurationField({ cardId, disabled, onSet, onEnter }: { cardId: number; disabled: boolean; onSet: (id: number, minutes: number | null) => void; onEnter: () => void }) {
  const [text, setText] = useState('');
  const m = parseDuration(text);
  const bad = text.trim() !== '' && (m === null || m > 600);
  return (
    <label className="ad-duration">
      <span className="ad-lbl">Duration</span>
      <input
        className="ad-min"
        data-time-custom=""
        type="text"
        autoComplete="off"
        maxLength={8}
        placeholder="2h, 45m, 1h30"
        aria-label="Duration"
        aria-invalid={bad || undefined}
        disabled={disabled}
        value={text}
        onChange={e => { setText(e.target.value); const v = parseDuration(e.target.value); onSet(cardId, v !== null && v <= 600 ? v : null); }}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.stopPropagation(); (e.target as HTMLElement).blur(); }
          else if (e.key === 'Enter') { e.preventDefault(); onEnter(); }
        }}
      />
      {bad ? <span className="ad-sub" role="status">Write it like 2h, 45m or 1h30 (up to 10 h).</span> : null}
    </label>
  );
}

export function DetailLogTime({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  // The finish screen: after Approve, and whenever the card's session has ended its work (Marek 30 Nov: the time is his, the session never
  // runs /finish alone). Finish and log writes the Review row and tells the session "/finish, log 45m".
  const sessionDone = card.state === 'running' && !!card.session?.quiet;
  const finishing = card.state === 'approved' || sessionDone;
  const d = actions.timeOf(card.id);
  const off = actions.busy;
  const ok = canLog(card, d);
  const task = needsTask(card);
  const chosen = taskOf(card, d);
  const fromFolder = d.query === null && !!chosen;
  const hint = d.len === null ? (finishing ? 'Write how long it took, like 2h or 45m.' : 'Choose how long it took.') : !ok && task && !chosen ? 'Type an Easy8 task number or name to log it.' : !ok ? 'Enter the minutes, 1 to 600.' : null;
  const choose = (len: 30 | 45 | 60) => actions.setTime(card.id, { len });
  const report = finishing ? finishReport(card) : [];
  return (
    <>
      {report.length ? (
        <div className="ad-report" data-testid="finish-report">
          {report.map((l, i) => (
            <p key={i}>{i === 0 && card.out_link
              ? <>{l} · <a href={card.out_link} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--b-acc-tx)' }}>{card.source === 'mail' ? 'open the draft' : 'see comment'}</a></>
              : l}</p>
          ))}
        </div>
      ) : null}
      <div className="ad-note">
        How much time did it take? It goes to Review in Drip, nothing to Easy8.
      </div>
      <div className="ad-time" role="group" aria-label="Time">
        {finishing ? (
          <DurationField cardId={card.id} disabled={off} onSet={(id, minutes) => actions.setTime(id, minutes === null ? { len: null, custom: '' } : { len: 'custom', custom: String(minutes) })} onEnter={() => { if (ok) actions.onLog(card); }} />
        ) : (
        <div className="ad-seg" role="group" aria-label="Length">
          {([30, 45, 60] as const).map((m, i) => (
            <button key={m} type="button" className="ad-btn" data-key={String(i + 1)} aria-pressed={d.len === m} disabled={off} onClick={() => choose(m)}>{LENGTH_LABEL[m]}</button>
          ))}
          <button
            type="button"
            className="ad-btn"
            data-key="4"
            aria-pressed={d.len === 'custom'}
            disabled={off}
            onClick={e => { actions.setTime(card.id, { len: 'custom' }); (e.currentTarget.nextElementSibling as HTMLInputElement | null)?.focus(); }}
          >Custom</button>
          <input
            className="ad-min"
            data-time-custom=""
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={3}
            placeholder="min"
            aria-label="Custom minutes"
            disabled={off}
            value={d.custom}
            onFocus={() => { if (d.len !== 'custom') actions.setTime(card.id, { len: 'custom' }); }}
            onChange={e => actions.setTime(card.id, { len: 'custom', custom: e.target.value.replace(/\D/g, '').slice(0, 3) })}
            onKeyDown={e => {
              if (e.key === 'Escape') { e.stopPropagation(); (e.target as HTMLElement).blur(); }
              else if (e.key === 'Enter') { e.preventDefault(); if (ok) actions.onLog(card); }
            }}
          />
        </div>
        )}
        {task ? (
          <div className="ad-taskrow">
            <span className="ad-lbl">{fromFolder ? 'Easy8 task · from this project folder' : 'Easy8 task · this card has none'}</span>
            <TaskField
              shown={d.query ?? chosen}
              edited={d.query !== null}
              disabled={off}
              onType={text => actions.setTime(card.id, { query: text, task: /^[0-9]{1,9}$/.test(text.trim()) ? text.trim() : '' })}
              onPick={t => { const id = String(t.task_id).replace(/\D/g, '').slice(0, 9); actions.setTime(card.id, { task: id, query: `${id} ${t.title ?? ''}`.trim() }); }}
            />
          </div>
        ) : null}
      </div>
      <div className="ad-acts">
        <button type="button" className="ad-btn pri lg" data-key="↵" disabled={!ok || off} title={finishing && minutesOf(d) !== null ? finishLabel(card, d) : undefined} onClick={() => actions.onLog(card)}>{finishing ? 'Finish and log' : logLabel(card, d)}</button>
        {sessionDone ? null : <button type="button" className="ad-btn ghost" data-key="0" disabled={off} onClick={() => actions.onAct(card, 'notime')}>{LABEL.noTime}</button>}
        <span className="sp" />
        {card.session_id ? <button type="button" className="ad-btn ghost" onClick={() => actions.onChat(card)}>{LABEL.openChat}</button> : null}
        {sessionDone ? null : <button type="button" className="ad-btn ghost" data-key="G R" onClick={() => actions.onReview(card.id)}>{LABEL.openReview}</button>}
      </div>
      {actions.noTimeArmed === card.id ? <p className="ad-sub" role="status">Press 0 again for No time</p> : null}
      {hint ? <p className="ad-sub" role="status">{hint}</p> : null}
    </>
  );
}
