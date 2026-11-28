import { useTimerStore } from '../../../stores/timerStore';
import { LABEL } from './deskActions';
import { FocusButton, FocusClock } from './DetailParts';
import { useFocusLook } from './focusLink';
import { MOVE_TARGETS, clockOf, type FocusRow, type MeetingRow, type PlanRow } from './todayLogic';
import Kbd from './Kbd';
import type { AgendaCard } from './agendaApi';
import type { ListItemColumn } from '../../../types';

export interface PlanItemActions {
  busy: boolean;
  /** Focus on a plan item no card is joined to (a joined one focuses through its card). */
  onFocusItem: (row: PlanRow) => void;
  onFocusCard: (card: AgendaCard) => void;
  onMove: (row: PlanRow, to: Exclude<ListItemColumn, 'today'>) => void;
  onDone: (row: PlanRow) => void;
}

interface NavProps { onBack: () => void; onPrev: () => void; onNext: () => void }

const nav = ({ onPrev, onNext }: NavProps) => (
  <span className="nav">
    <button type="button" className="ad-btn ghost" aria-label="Previous row" title="Previous row (K or ↑)" onClick={onPrev}><span aria-hidden="true">↑</span> <Kbd>K</Kbd></button>
    <button type="button" className="ad-btn ghost" aria-label="Next row" title="Next row (J or ↓)" onClick={onNext}><span aria-hidden="true">↓</span> <Kbd>J</Kbd></button>
  </span>
);

/** On the row of a plan item whose task the timer is focusing on. */
export function PlanFocusTag({ taskId }: { taskId: string | null }) {
  const status = useTimerStore(s => s.status);
  const current = useTimerStore(s => s.currentTaskId);
  if (!taskId || status !== 'focus' || current !== taskId) return null;
  return <span className="ad-or" data-testid="focus-tag"><FocusClock /></span>;
}

function PlanFocusButton({ row, actions }: { row: PlanRow; actions: PlanItemActions }) {
  const look = useFocusLook();
  const status = useTimerStore(s => s.status);
  const current = useTimerStore(s => s.currentTaskId);
  const taskId = row.item.task_id;
  if (status === 'focus' && taskId && current === taskId) {
    return <button type="button" className="ad-btn" disabled title="The timer is running on this task. Pause or finish it in Now."><FocusClock /></button>;
  }
  const why = look.status === 'focus' ? 'A focus session is already running. Finish it in Now first.'
    : look.status === 'break' ? 'A break is running. Skip it in Now first.' : null;
  const title = why ?? `Start a ${look.minutes}-minute focus timer${taskId ? ` on task ${taskId}` : ' with no task'}`;
  return <button type="button" className="ad-btn" disabled={!!why || actions.busy} title={title} onClick={() => actions.onFocusItem(row)}>{LABEL.focus}</button>;
}

/** Detail of a Today plan item: Focus, Move to This week / Backlog, Done. */
export function PlanItemDetail({ row, actions, ...navProps }: NavProps & { row: PlanRow; actions: PlanItemActions }) {
  const { item } = row;
  const crumb = [row.listName, item.task_id ? `Task ${item.task_id}` : 'Plan item'].filter(Boolean) as string[];
  return (
    <section className="ad-detail" aria-label="Detail">
      <button type="button" className="ad-back" onClick={navProps.onBack}>‹ Today</button>
      <div className="ad-dhead">
        {crumb.map((p, i) => (i === 0 && crumb.length > 1 ? <span key={i}>{p} /</span> : <b key={i}>{p}</b>))}
        {nav(navProps)}
      </div>
      <div className="ad-dbody">
        <div className="ad-main">
          <h3 className="ad-h">{item.title}</h3>
          <div className="ad-status"><span className="ad-st sq" aria-hidden="true" />Planned for today{row.carried > 0 ? ` · Carried ${row.carried}\u00d7` : ''}</div>
          {item.description ? <div className="ad-msg">{item.description}</div> : null}
          <div className="ad-acts">
            {row.card ? <FocusButton card={row.card} actions={{ busy: actions.busy, onFocus: actions.onFocusCard }} /> : <PlanFocusButton row={row} actions={actions} />}
            <button type="button" className="ad-btn" disabled={actions.busy} onClick={() => actions.onDone(row)}>{LABEL.done}</button>
          </div>
          <div className="ad-acts sec">
            {MOVE_TARGETS.map(t => (
              <button key={t.to} type="button" className="ad-btn ghost" disabled={actions.busy} onClick={() => actions.onMove(row, t.to)}>{t.label}</button>
            ))}
          </div>
        </div>
        <aside className="ad-props" aria-label="Properties">
          {row.listName ? <div><div className="k">List</div><div className="v">{row.listName}</div></div> : null}
          {item.task_id ? <div><div className="k">Task</div><div className="v ad-id" data-task-id={item.task_id}>{item.task_id}</div></div> : null}
          <div><div className="k">Billable</div><div className="v">{item.billable ? 'Yes' : 'No'}</div></div>
          {row.card ? <div><div className="k">From card</div><div className="v">{row.card.title}</div></div> : null}
        </aside>
      </div>
    </section>
  );
}

/** Detail of a meeting: read only. The one button opens Review, where the meeting is logged. */
export function MeetingDetail({ row, onReview, ...navProps }: NavProps & { row: MeetingRow; onReview: () => void }) {
  const p = row.proposal;
  return (
    <section className="ad-detail" aria-label="Detail">
      <button type="button" className="ad-back" onClick={navProps.onBack}>‹ Today</button>
      <div className="ad-dhead"><b>Meeting</b>{nav(navProps)}</div>
      <div className="ad-dbody" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div className="ad-main">
          <h3 className="ad-h">{p.title}</h3>
          <div className="ad-status"><span className="ad-st sq" aria-hidden="true" />{clockOf(p.start_at)}–{clockOf(p.end_at)} · {p.duration_minutes} min</div>
          <div className="ad-note" style={p.logged ? { color: 'var(--b-gr)' } : undefined}>
            {p.logged ? 'Logged to Easy8.' : 'Not logged yet. Review lists it with the rest of today.'}
          </div>
          <div className="ad-acts"><button type="button" className="ad-btn ghost" data-key="G R" onClick={onReview}>{LABEL.openReview}</button></div>
        </div>
      </div>
    </section>
  );
}

/** Detail of the running focus row: nothing to press here, the timer is driven from Now. */
export function FocusDetail({ row, ...navProps }: NavProps & { row: FocusRow }) {
  return (
    <section className="ad-detail" aria-label="Detail">
      <button type="button" className="ad-back" onClick={navProps.onBack}>‹ Today</button>
      <div className="ad-dhead"><b>Running focus</b>{nav(navProps)}</div>
      <div className="ad-dbody" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div className="ad-main">
          <h3 className="ad-h">{row.title}</h3>
          <div className="ad-status"><span className="ad-st run" aria-hidden="true" /><FocusClock /></div>
          <div className="ad-note">{row.taskId ? `On task ${row.taskId}. ` : 'No task. '}Pause or finish it in Now.</div>
        </div>
      </div>
    </section>
  );
}
