import { useTaskName } from '../../../hooks/useTaskName';
import { useTimerStore } from '../../../stores/timerStore';
import { LABEL } from './deskActions';
import { getCurrentDate } from '../../../utils/time';
import { FocusButton, FocusClock } from './DetailParts';
import { useFocusLook } from './focusLink';
import { clockOf, moveTargetsFor, type FocusRow, type MeetingRow, type PlanRow } from './todayLogic';
import { wakeDate, wakesText } from './laterLogic';
import { titleOf } from './deskLogic';
import Kbd from './Kbd';
import type { AgendaCard } from './agendaApi';
import type { ListItemColumn } from '../../../types';

export interface PlanItemActions {
  busy: boolean;
  /** Focus on a plan item no card is joined to (a joined one focuses through its card). */
  onFocusItem: (row: PlanRow) => void;
  onFocusCard: (card: AgendaCard) => void;
  onMove: (row: PlanRow, to: ListItemColumn) => void;
  onDone: (row: PlanRow) => void;
  /** Session: a Claude session on this item (its card is made or found, the launch panel opens in auto mode). */
  onSession?: (row: PlanRow) => void;
  /** Later and Overview, a card that was put off: Run a step (the card's launch panel) and Drop. */
  onRun?: (card: AgendaCard) => void;
  onDrop?: (card: AgendaCard, itemId: string | null) => void;
}

/** The view a detail belongs to: its back button, and what a put-off card may do there (Run a step and Drop are for Later and Overview). */
export type DetailHome = 'Today' | 'Later' | 'Overview';

const COLUMN_WORD: Record<ListItemColumn, string> = { today: 'Planned for today', this_week: 'This week', backlog: 'Backlog' };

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

/** Run a step and Drop of a card that was put off (a card that is not asleep has its own buttons). */
function PutOffButtons({ card, itemId, actions, part }: { card: AgendaCard; itemId: string | null; actions: PlanItemActions; part: 'run' | 'drop' }) {
  if (card.state !== 'snoozed') return null;
  if (part === 'run') return actions.onRun && card.source !== 'plan' ? <button type="button" className="ad-btn" disabled={actions.busy} title="Open the card's step in the launch panel" onClick={() => actions.onRun?.(card)}>Run a step</button> : null;
  return actions.onDrop ? <button type="button" className="ad-btn ghost" disabled={actions.busy} title="Not for me: the card and its plan item go away (Undo brings them back)" onClick={() => actions.onDrop?.(card, itemId)}>{LABEL.drop}</button> : null;
}

/** Detail of a plan item (Today, Later, Overview): Focus, Done, the moves to the other two columns; a card that was put off adds Run a step and Drop (Later, Overview). */
export function PlanItemDetail({ row, actions, home = 'Today', ...navProps }: NavProps & { row: PlanRow; actions: PlanItemActions; home?: DetailHome }) {
  const { item } = row;
  const putOff = home !== 'Today' && !!row.card && row.card.state === 'snoozed';
  const crumb = [row.listName, item.task_id ? `Task ${item.task_id}` : 'Plan item'].filter(Boolean) as string[];
  return (
    <section className="ad-detail" aria-label="Detail">
      <button type="button" className="ad-back" onClick={navProps.onBack}>‹ {home}</button>
      <div className="ad-dhead">
        {crumb.map((p, i) => (i === 0 && crumb.length > 1 ? <span key={i}>{p} /</span> : <b key={i}>{p}</b>))}
        {nav(navProps)}
      </div>
      <div className="ad-dbody">
        <div className="ad-main">
          <h3 className="ad-h">{item.title}</h3>
          <div className="ad-status"><span className="ad-st sq" aria-hidden="true" />{COLUMN_WORD[item.column]}{row.card ? ' · from card' : ''}{row.carried > 0 ? ` · Carried ${row.carried}\u00d7` : ''}</div>
          {item.description ? <div className="ad-msg">{item.description}</div> : null}
          <div className="ad-acts">
            {row.card ? <FocusButton card={row.card} actions={{ busy: actions.busy, onFocus: actions.onFocusCard }} /> : <PlanFocusButton row={row} actions={actions} />}
            {putOff && row.card ? <PutOffButtons card={row.card} itemId={item.id} actions={actions} part="run" /> : null}
            {actions.onSession ? <button type="button" className="ad-btn" disabled={actions.busy} title="Start a Claude session on this item (auto mode by default)" onClick={() => actions.onSession?.(row)}>Session</button> : null}
            <button type="button" className="ad-btn" disabled={actions.busy} onClick={() => actions.onDone(row)}>{LABEL.done}</button>
          </div>
          <div className="ad-acts sec">
            {moveTargetsFor(item.column).map(t => (
              <button key={t.to} type="button" className="ad-btn ghost" disabled={actions.busy} onClick={() => actions.onMove(row, t.to)}>{t.label}</button>
            ))}
            {putOff && row.card ? <PutOffButtons card={row.card} itemId={item.id} actions={actions} part="drop" /> : null}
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
  const name = useTaskName(row.taskId);
  const title = row.title || name || 'Focus session';
  return (
    <section className="ad-detail" aria-label="Detail">
      <button type="button" className="ad-back" onClick={navProps.onBack}>‹ Today</button>
      <div className="ad-dhead"><b>Running focus</b>{nav(navProps)}</div>
      <div className="ad-dbody" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div className="ad-main">
          <h3 className="ad-h">{title}</h3>
          <div className="ad-status"><span className="ad-st run" aria-hidden="true" /><FocusClock /></div>
          <div className="ad-note">{row.taskId ? `On task ${row.taskId}. ` : 'No task. '}Pause or finish it in Now.</div>
        </div>
      </div>
    </section>
  );
}

export interface SleepingActions {
  busy: boolean;
  onFocusCard: (card: AgendaCard) => void;
  onRun: (card: AgendaCard) => void;
  /** Move to Today: Later puts the card in Today (the same call as Later's Today choice, Undo takes it back). */
  onToday: (card: AgendaCard) => void;
  onDrop: (card: AgendaCard, itemId: string | null) => void;
}

/** Detail of a card that sleeps until a day (no plan item): Move to Today, Run a step, Focus, Drop. */
export function SleepingDetail({ card, home, actions, ...navProps }: NavProps & { card: AgendaCard; home: DetailHome; actions: SleepingActions }) {
  const wake = wakeDate(card);
  const crumb = [card.folder_label, card.task_id ? `Task ${card.task_id}` : 'Card'].filter(Boolean) as string[];
  return (
    <section className="ad-detail" aria-label="Detail">
      <button type="button" className="ad-back" onClick={navProps.onBack}>‹ {home}</button>
      <div className="ad-dhead">
        {crumb.map((p, i) => (i === 0 && crumb.length > 1 ? <span key={i}>{p} /</span> : <b key={i}>{p}</b>))}
        {nav(navProps)}
      </div>
      <div className="ad-dbody">
        <div className="ad-main">
          <h3 className="ad-h">{titleOf(card)}</h3>
          <div className="ad-status"><span className="ad-st info" aria-hidden="true" />{wake ? `Sleeping until ${wakesText(wake, getCurrentDate())}` : 'Sleeping'}</div>
          {card.snippet ? <div className="ad-msg">{card.snippet}</div> : null}
          <div className="ad-acts">
            <FocusButton card={card} actions={{ busy: actions.busy, onFocus: actions.onFocusCard }} />
            <button type="button" className="ad-btn" disabled={actions.busy} onClick={() => actions.onToday(card)}>Move to Today</button>
            <button type="button" className="ad-btn" disabled={actions.busy} title="Open the card's step in the launch panel" onClick={() => actions.onRun(card)}>Run a step</button>
          </div>
          <div className="ad-acts sec">
            <button type="button" className="ad-btn ghost" disabled={actions.busy} title="Not for me: the card goes away (Undo brings it back)" onClick={() => actions.onDrop(card, null)}>{LABEL.drop}</button>
          </div>
        </div>
        <aside className="ad-props" aria-label="Properties">
          {card.task_id ? <div><div className="k">Task</div><div className="v ad-id" data-task-id={String(card.task_id)}>{card.task_id}</div></div> : null}
          {card.folder_label ? <div><div className="k">Folder</div><div className="v">{card.folder_label}</div></div> : null}
        </aside>
      </div>
    </section>
  );
}
