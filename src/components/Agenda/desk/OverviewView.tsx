import type { ReactNode } from 'react';
import { useScrollTo } from './TodayView';
import { cardStatus } from './deskLogic';
import { FLAT_KEY, describeRow, groupMinutes, overviewCount, timeText, type OverviewGroup } from './overviewLogic';
import { hoursText, type TodayRow } from './todayLogic';
import type { OverviewMode } from './agendaStore';
import type { TaskList } from '../../../types';

/** The List | Board switch of the Overview, in both modes. */
export function ModeSwitch({ mode, onMode }: { mode: OverviewMode; onMode: (m: OverviewMode) => void }) {
  return (
    <div className="ad-seg" role="group" aria-label="Overview as">
      <button type="button" className="ad-btn" aria-pressed={mode === 'list'} onClick={() => onMode('list')}>List</button>
      <button type="button" className="ad-btn" aria-pressed={mode === 'board'} onClick={() => onMode('board')}>Board</button>
    </div>
  );
}

/** The toolbar of the list: both buttons are toggles whose state is kept in the store. */
export interface OverviewToolbar { groupByList: boolean; onlyWithTask: boolean; onGroupByList: () => void; onOnlyWithTask: () => void }

interface HeaderProps {
  count: number;
  waiting: number;
  lists: number;
  /** Minutes tracked this week (the sum of the week's per-task minutes). */
  loggedMinutes: number;
  mode: OverviewMode;
  onMode: (m: OverviewMode) => void;
  /** Only in List mode. */
  toolbar?: OverviewToolbar;
}

export function OverviewHeader({ count, waiting, lists, loggedMinutes, mode, onMode, toolbar }: HeaderProps) {
  return (
    <div className="ad-lhead">
      <h2>Overview</h2>
      <span className="c" data-testid="overview-count">{count}</span>
      <span className="c" data-testid="overview-stats">{waiting} waiting on you · {lists} {lists === 1 ? 'list' : 'lists'} · <span data-testid="overview-logged">{hoursText(loggedMinutes)}</span> tracked this week</span>
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {toolbar ? (
          <>
            <button type="button" className="ad-btn ghost" aria-pressed={toolbar.groupByList} onClick={toolbar.onGroupByList}>Group by list</button>
            <button type="button" className="ad-btn ghost" aria-pressed={toolbar.onlyWithTask} onClick={toolbar.onOnlyWithTask}>Only with task id</button>
          </>
        ) : null}
        <ModeSwitch mode={mode} onMode={onMode} />
      </span>
    </div>
  );
}

interface RowProps { row: TodayRow; selected: boolean; lists: TaskList[]; today: string; week: Record<string, number>; onSelect: (key: string) => void }

function Row({ row, selected, lists, today, week, onSelect }: RowProps) {
  const ref = useScrollTo(selected);
  const f = describeRow(row, lists, today);
  const title = row.kind === 'plan' ? row.item.title : row.kind === 'card' ? row.card.title : '';
  const dot = row.kind === 'card' ? cardStatus(row.card).dot : 'sq';
  return (
    <div ref={ref} role="option" aria-selected={selected} className="ad-row ad-ovrow" data-today-key={row.key} onClick={() => onSelect(row.key)}>
      <span className="ad-ovwhat">
        <span className={`ad-st ${dot}`} aria-hidden="true" />
        <span className="t" title={title}>{title}</span>
      </span>
      <span className="ad-ovtask">{f.taskId ? <span className="ad-id" data-task-id={f.taskId}>{f.taskId}</span> : <span aria-label="No task">{'—'}</span>}</span>
      <span className="ad-ovwhere">{f.where}</span>
      <span className="r">{f.taskId ? timeText(week[f.taskId]) : ''}</span>
      <span className="r">{f.lastMove}</span>
    </div>
  );
}

interface Props {
  groups: OverviewGroup[];
  collapsed: readonly string[];
  selectedKey: string | null;
  lists: TaskList[];
  today: string;
  week: Record<string, number>;
  loaded: boolean;
  /** The Agenda server does not answer: the cards are missing, the plan is shown. */
  offline?: boolean;
  header: ReactNode;
  onSelect: (key: string) => void;
  onToggle: (key: string) => void;
}

/** Middle column of the Overview: every open thing once, by list, with its Easy8 task number, where it is, the time this week and its last move. */
export default function OverviewView({ groups, collapsed, selectedKey, lists, today, week, loaded, offline, header, onSelect, onToggle }: Props) {
  const total = overviewCount(groups);
  return (
    <section className="ad-list" aria-label="Overview">
      {header}
      <div className="ad-scroll" role="listbox" aria-label="Overview rows">
        {offline && <div className="ad-gh" role="status">The Agenda server is not answering, so its cards are missing. Plan items are shown.</div>}
        <div className="ad-ovcols" aria-hidden="true">
          <span>What</span><span>Task</span><span>Where it is</span><span className="r">This week</span><span className="r">Last move</span>
        </div>
        {groups.map(g => {
          const folded = collapsed.includes(g.key);
          const minutes = groupMinutes(g.rows, lists, today, week);
          return (
            <div key={g.key} role="group" aria-label={g.label}>
              {g.key === FLAT_KEY ? null : (
                <button type="button" className="ad-gh ad-ovgh" aria-expanded={!folded} onClick={() => onToggle(g.key)}>
                  <span className="ad-chev" aria-hidden="true" />
                  <b>{g.label}</b>
                  <span className="c">{g.rows.length} open{minutes > 0 ? ` · ${hoursText(minutes)} this week` : ''}</span>
                </button>
              )}
              {folded && g.key !== FLAT_KEY ? null : g.rows.map(r => <Row key={r.key} row={r} selected={r.key === selectedKey} lists={lists} today={today} week={week} onSelect={onSelect} />)}
            </div>
          );
        })}
        {total === 0 && (
          <div className="ad-empty">
            {!loaded ? <b>Loading…</b> : <><b>Nothing open</b>Plan items, cards waiting or running and cards put off show up here (with Only with task id on: those with a task number).</>}
          </div>
        )}
      </div>
    </section>
  );
}
