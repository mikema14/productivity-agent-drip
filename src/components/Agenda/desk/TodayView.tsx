import { useEffect, useRef } from 'react';
import CardRow from './CardRow';
import DeskTop, { type DeskTopProps } from './DeskTop';
import { useTaskName } from '../../../hooks/useTaskName';
import { PlanFocusTag } from './PlanItemDetail';
import { FocusClock } from './DetailParts';
import { capacityText, clockOf, todayCount, type Capacity, type MeetingRow, type PlanRow, type FocusRow, type TodayGroup, type TodayRow } from './todayLogic';

interface Props extends DeskTopProps {
  groups: TodayGroup[];
  selectedKey: string | null;
  capacity: Capacity;
  loaded: boolean;
  /** The Agenda server does not answer: the cards are missing, the plan is shown. */
  offline?: boolean;
  onSelect: (key: string) => void;
}

const DATE_FORMAT: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };

export function useScrollTo(selected: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (selected) ref.current?.scrollIntoView({ block: 'nearest' }); }, [selected]);
  return ref;
}

function Meeting({ row, selected, onSelect }: { row: MeetingRow; selected: boolean; onSelect: (key: string) => void }) {
  const ref = useScrollTo(selected);
  const p = row.proposal;
  return (
    <div ref={ref} role="option" aria-selected={selected} className="ad-row" data-today-key={row.key} onClick={() => onSelect(row.key)}>
      <span className="ad-st sq" aria-hidden="true" />
      <span className="t" title={p.title}>{p.title}</span>
      <span className="age">{clockOf(p.start_at)}</span>
      <span className="s">
        <span>{p.duration_minutes} min</span>
        {p.logged ? <span className="ad-gr">Logged</span> : null}
      </span>
    </div>
  );
}

/** A plan item's row: title, task id, list, `from card`, days carried; shared by Today and Later. */
export function PlanListRow({ row, selected, onSelect }: { row: PlanRow; selected: boolean; onSelect: (key: string) => void }) {
  const ref = useScrollTo(selected);
  const { item } = row;
  return (
    <div ref={ref} role="option" aria-selected={selected} className="ad-row" data-today-key={row.key} onClick={() => onSelect(row.key)}>
      <span className="ad-st sq" aria-hidden="true" />
      <span className="t" title={item.title}>{item.title}</span>
      <span className="age" />
      <span className="s">
        {item.task_id ? <span className="ad-id" data-task-id={item.task_id}>{item.task_id}</span> : null}
        {row.listName ? <span className="ad-tag">{row.listName}</span> : null}
        {row.card ? <span className="ad-tag">from card</span> : null}
        {row.carried > 0 ? <span>Carried {row.carried}{'\u00d7'}</span> : null}
        <PlanFocusTag taskId={item.task_id} />
      </span>
    </div>
  );
}

function Focus({ row, selected, onSelect }: { row: FocusRow; selected: boolean; onSelect: (key: string) => void }) {
  const ref = useScrollTo(selected);
  const name = useTaskName(row.taskId); // no session note: the task's name, else the plain words
  const title = row.title || name || 'Focus session';
  return (
    <div ref={ref} role="option" aria-selected={selected} className="ad-row" data-today-key={row.key} onClick={() => onSelect(row.key)}>
      <span className="ad-st run" aria-hidden="true" />
      <span className="t" title={title}>{title}</span>
      <span className="age" />
      <span className="s">
        {row.taskId ? <span className="ad-id" data-task-id={row.taskId}>{row.taskId}</span> : <span>No task</span>}
        <span className="ad-or" data-testid="focus-tag"><FocusClock /></span>
      </span>
    </div>
  );
}

function Row({ row, selected, onSelect }: { row: TodayRow; selected: boolean; onSelect: (key: string) => void }) {
  if (row.kind === 'meeting') return <Meeting row={row} selected={selected} onSelect={onSelect} />;
  if (row.kind === 'focus') return <Focus row={row} selected={selected} onSelect={onSelect} />;
  if (row.kind === 'plan') return <PlanListRow row={row} selected={selected} onSelect={onSelect} />;
  return <CardRow item={{ kind: 'card', id: row.id, card: row.card }} selected={selected} focusing={row.focusing} onSelect={() => onSelect(row.key)} />;
}

/** Middle column of Today: one list for the day, in three groups, with the day's room left in the header. */
export default function TodayView({ groups, selectedKey, capacity, loaded, offline, onSelect, ideaRef, onIdea, feedback, noise, onNoise }: Props) {
  const total = todayCount(groups);
  return (
    <section className="ad-list" aria-label="Today">
      <div className="ad-lhead">
        <h2>Today</h2>
        <span className="c" data-testid="today-count">{total}</span>
        <span className="c" style={{ marginLeft: 'auto' }}>{new Date().toLocaleDateString('en-GB', DATE_FORMAT)} · <span data-testid="today-capacity">{capacityText(capacity)}</span></span>
      </div>
      <DeskTop ideaRef={ideaRef} onIdea={onIdea} feedback={feedback} noise={noise} onNoise={onNoise} />
      <div className="ad-scroll" role="listbox" aria-label="Today rows">
        {offline && <div className="ad-gh" role="status">The Agenda server is not answering, so its cards are missing. Plan items are shown.</div>}
        {groups.map(g => (
          <div key={g.key} role="group" aria-label={g.label}>
            <div className="ad-gh">{g.label} <span className="c">{g.rows.length}</span></div>
            {g.rows.map(r => <Row key={r.key} row={r} selected={r.key === selectedKey} onSelect={onSelect} />)}
          </div>
        ))}
        {total === 0 && (
          <div className="ad-empty">
            {!loaded ? <b>Loading…</b> : <><b>Nothing for today</b>Meetings, cards waiting on you and plan items for today show up here.</>}
          </div>
        )}
      </div>
    </section>
  );
}
