import { PlanListRow, useScrollTo } from './TodayView';
import { laterCount, wakeDate, wakesText, type LaterGroup } from './laterLogic';
import { getCurrentDate } from '../../../utils/time';
import type { CardRow } from './todayLogic';

interface Props {
  groups: LaterGroup[];
  selectedKey: string | null;
  loaded: boolean;
  /** The Agenda server does not answer: the cards are missing, the plan is shown. */
  offline?: boolean;
  onSelect: (key: string) => void;
}

function SleepingRow({ row, selected, onSelect }: { row: CardRow; selected: boolean; onSelect: (key: string) => void }) {
  const ref = useScrollTo(selected);
  const c = row.card;
  const wake = wakeDate(c);
  return (
    <div ref={ref} role="option" aria-selected={selected} className="ad-row" data-today-key={row.key} onClick={() => onSelect(row.key)}>
      <span className="ad-st info" aria-hidden="true" />
      <span className="t" title={c.title}>{c.title}</span>
      <span className="age" />
      <span className="s">
        {c.task_id ? <span className="ad-id" data-task-id={String(c.task_id)}>{c.task_id}</span> : null}
        {c.folder_label ? <span className="ad-tag">{c.folder_label}</span> : null}
        {wake ? <span>wakes {wakesText(wake, getCurrentDate())}</span> : null}
      </span>
    </div>
  );
}

/** Middle column of Later: what you put off, in This week, Backlog and Sleeping. */
export default function LaterView({ groups, selectedKey, loaded, offline, onSelect }: Props) {
  const total = laterCount(groups);
  return (
    <section className="ad-list" aria-label="Later">
      <div className="ad-lhead">
        <h2>Later</h2>
        <span className="c" data-testid="later-count">{total}</span>
      </div>
      <div className="ad-scroll" role="listbox" aria-label="Later rows">
        {offline && <div className="ad-gh" role="status">The Agenda server is not answering, so its cards are missing. Plan items are shown.</div>}
        {groups.map(g => (
          <div key={g.key} role="group" aria-label={g.label}>
            <div className="ad-gh">{g.label} <span className="c">{g.rows.length}</span></div>
            {g.rows.map(r => (r.kind === 'plan'
              ? <PlanListRow key={r.key} row={r} selected={r.key === selectedKey} onSelect={onSelect} />
              : r.kind === 'card' ? <SleepingRow key={r.key} row={r} selected={r.key === selectedKey} onSelect={onSelect} /> : null))}
          </div>
        ))}
        {total === 0 && (
          <div className="ad-empty">
            {!loaded ? <b>Loading…</b> : <><b>Nothing put off</b>Plan items for this week and the backlog, and cards you put to sleep, show up here.</>}
          </div>
        )}
      </div>
    </section>
  );
}
