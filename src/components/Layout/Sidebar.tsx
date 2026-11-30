import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import '../../theme/agendaTokens.css';
import { useAgendaStore, type DeskView } from '../Agenda/desk/agendaStore';
import { VIEW_LABEL, agoText, viewCounts, type DotKind } from '../Agenda/desk/deskLogic';
import { useTodayLoader } from '../Agenda/desk/useTodayData';
import { useLater, useOverview } from '../Agenda/desk/useRowViews';
import { LABEL } from '../Agenda/desk/deskActions';
import { agendaPost, logClick } from '../Agenda/desk/agendaApi';
import { useTimerStore } from '../../stores/timerStore';
import { useLogStore } from '../../stores/logStore';
import { useWindowFocus } from '../../hooks/useWindowFocus';
import { formatTime } from '../../utils/time';
import { shiftDate, todayString } from '../DailyLog/reviewLogic';
import { SETTINGS_ITEM, TIME_ITEMS, isNavItemActive, type NavItem, type ViewId } from './views';

interface SidebarProps {
  view: ViewId;
  onNavigate: (view: ViewId) => void;
}

/** Window narrower than this: the sidebar is hidden and opens over the content (window width; Tailwind's `wide:` is 1220 px of content width, i.e. with the open sidebar, and is a different breakpoint). */
export const NARROW_BELOW = 1000;
const WIDTH = 220;
/** The Review badge counts the last 14 local days, today included (older proposals would drown it). */
export const TO_LOG_DAYS = 14;
const STORAGE_KEY = 'drip.sidebar.hidden';

const dragRegion = { WebkitAppRegion: 'drag' } as CSSProperties;
const noDragRegion = { WebkitAppRegion: 'no-drag' } as CSSProperties;

/** Batch 1, decision 8: Today is home and shows what waits on Marek (`N waiting`); Waiting on you is no longer a view of its own. */
const AGENDA_VIEWS: Array<{ id: DeskView; dot: DotKind }> = [
  { id: 'today', dot: 'sq' },
  { id: 'running', dot: 'run' },
  { id: 'later', dot: 'new' },
  { id: 'log', dot: 'done' },
  { id: 'info', dot: 'info' },
  { id: 'overview', dot: 'sq' },
  { id: 'history', dot: 'done' },
];

const readHidden = (): boolean => {
  try { return localStorage.getItem(STORAGE_KEY) === '1'; } catch { return false; }
};
const writeHidden = (hidden: boolean) => {
  try { localStorage.setItem(STORAGE_KEY, hidden ? '1' : '0'); } catch { /* not remembered, still toggles */ }
};

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth < NARROW_BELOW);
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < NARROW_BELOW);
    window.addEventListener('resize', onResize);
    onResize();
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return narrow;
}

/** Rows Review would list under "To log" in the last 14 days; read again when the view, the Review rows or the timer state change. */
function useUnloggedCount(view: ViewId): number | null {
  const [count, setCount] = useState<number | null>(null);
  const entries = useLogStore(s => s.entries);
  const status = useTimerStore(s => s.status);
  useEffect(() => {
    let alive = true;
    const read = () => {
      const api = window.logAPI?.getUnloggedCount;
      if (!api) return;
      const today = todayString();
      api(shiftDate(today, -(TO_LOG_DAYS - 1)), today).then(n => { if (alive) setCount(typeof n === 'number' ? n : null); }, () => { if (alive) setCount(null); });
    };
    read();
    const id = setInterval(read, 30_000);
    return () => { alive = false; clearInterval(id); };
  }, [view, entries, status]);
  return count;
}

function Item({ active, onClick, children, label }: { active: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      aria-label={label}
      style={noDragRegion}
      className="ad-nav relative"
    >
      {active && <span aria-hidden data-testid="sidebar-active" className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full bg-accent" />}
      {children}
    </button>
  );
}

const Group = ({ children }: { children: string }) => <div className="ad-side-grp mt-3" role="presentation">{children}</div>;

/**
 * The one navigation (C5): Agenda views, Time (Now with the running clock, Review with what waits to be logged), the items that
 * stay for now, and a footer with the Agenda's tools. Two levels, 220 px at most, can be hidden; below 1000 px it starts hidden and
 * opens over the content. The whole bar is a window-drag region (it sits under the traffic lights), each button opts out.
 */
/** Failed runs in a row after which the server pauses the shadow (`FAIL_PAUSE` in agenda/shadow.py). */
const SHADOW_FAIL_PAUSE = 3;

export default function Sidebar({ view, onNavigate }: SidebarProps) {
  const narrow = useNarrow();
  const [hiddenPref, setHiddenPref] = useState(readHidden);
  const [overlay, setOverlay] = useState(false);
  const shown = narrow ? overlay : !hiddenPref;
  const toggle = () => { if (narrow) setOverlay(o => !o); else { writeHidden(!hiddenPref); setHiddenPref(!hiddenPref); } };
  useEffect(() => { if (!narrow) setOverlay(false); }, [narrow]);
  useEffect(() => {
    if (!(narrow && overlay)) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOverlay(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [narrow, overlay]);

  // Agenda numbers stay fresh from every screen (reads only; 60 s while Agenda is closed, quicker while it is open).
  useEffect(() => {
    useAgendaStore.getState().startPolling();
    return () => useAgendaStore.getState().stopPolling();
  }, []);
  useEffect(() => { useAgendaStore.getState().setOpen(view === 'agenda'); }, [view]);

  const now = useAgendaStore(s => s.now);
  const error = useAgendaStore(s => s.error);
  const rules = useAgendaStore(s => s.rules);
  const deskView = useAgendaStore(s => s.view);
  const status = useTimerStore(s => s.status);
  const isPaused = useTimerStore(s => s.isPaused);
  const remaining = useTimerStore(s => s.remainingSeconds);
  const unlogged = useUnloggedCount(view);
  const focused = useWindowFocus();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  useTodayLoader();
  const laterCount = useLater().count;
  const overviewCount = useOverview().count;
  const counts = now ? viewCounts(now) : null;
  const srv = now?.server;
  const sc = (now?.scores ?? {}) as { good?: number; total?: number };
  const shadow = now?.shadow?.on ? now.shadow : null;
  const problems = srv?.last_errors?.length ? `Loading: ${srv.last_errors.join(' · ')}` : srv?.notice || '';
  const running = (status === 'focus' || status === 'break') && !isPaused;

  const go = useCallback((target: ViewId) => {
    onNavigate(target);
    if (narrow) setOverlay(false);
  }, [onNavigate, narrow]);
  const toAgenda = (kind: 'view' | 'rules' | 'feedback') => {
    useAgendaStore.getState().sendCommand(kind);
    go('agenda');
  };
  const pickView = (id: DeskView) => {
    useAgendaStore.getState().setView(id);
    toAgenda('view');
  };

  // Refresh works from every screen: one click line, one collector start, then the numbers follow by themselves.
  const refresh = async () => {
    if (refreshing || srv?.collecting) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      await logClick(null, LABEL.refresh);
      const r = await agendaPost<{ ok?: boolean; message?: string; error?: string }>('/api/collect', {});
      if (!r.ok) setRefreshError(r.error || 'Refresh did not start.');
      else if (r.data && r.data.ok === false) setRefreshError(r.data.message || r.data.error || 'Refresh did not start.');
    } finally {
      setTimeout(() => { void useAgendaStore.getState().refresh(); setRefreshing(false); }, 800);
    }
  };

  const navItem = (item: NavItem, extra?: React.ReactNode, label?: string) => (
    <Item key={item.id} active={isNavItemActive(item, view)} onClick={() => go(item.target)} label={label}>
      {item.label}
      {extra}
    </Item>
  );

  const toggleButton = (
    <button
      type="button"
      onClick={toggle}
      aria-label={shown ? 'Hide navigation' : 'Show navigation'}
      aria-expanded={shown}
      title={shown ? 'Hide the sidebar' : 'Show the sidebar'}
      style={noDragRegion}
      className="w-7 h-7 rounded-md flex items-center justify-center text-txt-muted hover:text-txt-primary hover:bg-drip-elevated"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="2" y="3" width="12" height="10" rx="2" />
        <line x1="6" y1="3" x2="6" y2="13" />
      </svg>
    </button>
  );

  // MainContent keeps a 40 px band free at the top while the sidebar is hidden (the traffic lights and the toggle sit there).
  useEffect(() => {
    document.documentElement.dataset.sidebar = shown ? 'shown' : 'hidden';
    return () => { delete document.documentElement.dataset.sidebar; };
  }, [shown]);

  if (!shown) {
    // Hidden: the content has the whole width; one small button (beside the traffic lights) brings the sidebar back.
    return (
      <>
        <div aria-hidden className="fixed left-0 top-0 z-40 h-10 w-full" style={dragRegion} />
        <div className="fixed left-[84px] top-[6px] z-50" style={noDragRegion}>{toggleButton}</div>
      </>
    );
  }

  return (
    <>
      {narrow && <div data-testid="sidebar-scrim" className="fixed inset-0 z-30 bg-scrim/40" onClick={() => setOverlay(false)} aria-hidden />}
      <nav
        aria-label="Primary"
        // a mouse click leaves no focus on a button (the Agenda's keys would stop); a keyboard press keeps it
        onClick={e => { const b = (e.target as HTMLElement).closest('button'); if (b && e.detail > 0) b.blur(); }}
        style={{ ...dragRegion, width: WIDTH }}
        className={`${narrow ? 'fixed left-0 top-0 z-40 shadow-xl' : 'relative shrink-0'} h-screen max-w-[220px] flex flex-col gap-0.5 px-2 pb-3 overflow-y-auto border-r border-drip-elevated bg-[var(--b-side)] text-txt-primary`}
      >
        <div className="h-[52px] shrink-0 flex items-center justify-end pr-1">{toggleButton}</div>

        <Group>Agenda</Group>
        {AGENDA_VIEWS.map(v => (
          <Item key={v.id} active={view === 'agenda' && deskView === v.id} onClick={() => pickView(v.id)}>
            <span className={`ad-st ${v.dot}`} aria-hidden="true" />
            {VIEW_LABEL[v.id]}
            {counts && v.id !== 'history' && <span className="c">{v.id === 'today' ? `${counts.waiting} waiting` : v.id === 'later' ? laterCount : v.id === 'overview' ? overviewCount : counts[v.id]}</span>}
          </Item>
        ))}

        <Group>Time</Group>
        {navItem(TIME_ITEMS[0], running ? <span data-testid="sidebar-timer" className="c !text-focus font-medium">{formatTime(remaining)}</span> : null)}
        {navItem(TIME_ITEMS[1], unlogged ? <span data-testid="sidebar-unlogged" className="c" title={`${unlogged} to log in the last ${TO_LOG_DAYS} days`}>{unlogged} to log</span> : null)}

        <div className="ad-sidefoot mt-auto" style={noDragRegion}>
          {(['easy8', 'teams', 'mail'] as const).map(s => (
            <div key={s}>
              {s === 'easy8' ? 'Easy8' : s === 'teams' ? 'Teams' : 'Mail'} {agoText(now?.sources?.[s]?.fetched_at)}
            </div>
          ))}
          {sc.total ? <div>Suggestions this week: {sc.good ?? 0} of {sc.total}</div> : null}
          {shadow ? (
            <button
              type="button"
              data-testid="sidebar-shadow"
              className="ad-linkbtn"
              style={{ ...noDragRegion, ...(shadow.paused || shadow.hold ? { color: 'var(--b-red)' } : null) }}
              onClick={() => go('settings')}
              title="The shadow prepares drafts on its own. Switch it in Settings."
            >
              {shadow.paused ? `Shadow paused after ${SHADOW_FAIL_PAUSE} failed runs`
                : shadow.hold ? 'Shadow on hold until the usage limit resets'
                : `Shadow: ${shadow.running ? `${shadow.running} working · ` : ''}${shadow.drafts_today} ${shadow.drafts_today === 1 ? 'draft' : 'drafts'} today`}
            </button>
          ) : null}
          {rules?.ok && rules.rules?.length ? (
            <button type="button" className="ad-linkbtn" style={noDragRegion} onClick={() => toAgenda('rules')} title="How the suggested step is chosen when the agent does not answer">Step rules · {rules.rules.length}</button>
          ) : null}
          {now?.notes_open ? (
            <button type="button" className="ad-linkbtn" style={noDragRegion} onClick={() => toAgenda('feedback')} title="Your notes about Drip and where they stand (new, in a batch, built, installed)">Drip backlog {now.notes_open}</button>
          ) : null}
          {problems && <div className="ad-foot-line">{problems}</div>}
          {error && <div className="ad-foot-line" role="alert" style={{ color: 'var(--b-red)' }}>{error}</div>}
          {refreshError && <div className="ad-foot-line" role="alert" style={{ color: 'var(--b-red)' }}>{refreshError}</div>}
        </div>
        <div className="ad-row-btns" style={noDragRegion}>
          <button type="button" className="ad-btn" style={noDragRegion} data-key={view === 'agenda' && focused ? '⌘R' : undefined} disabled={refreshing || !!srv?.collecting} onClick={() => void refresh()} title="Read Easy8, Teams and mail again">{refreshing || srv?.collecting ? 'Loading…' : 'Refresh'}</button>
          <button type="button" className="ad-btn ghost" style={noDragRegion} onClick={() => toAgenda('feedback')} title="Feedback on Drip v2">Feedback</button>
        </div>

        <button type="button" className="ad-btn ghost" style={noDragRegion} onClick={() => { useAgendaStore.getState().sendCommand('classic'); go('agenda'); }} title="Back to the classic Agenda page">Classic</button>
        {navItem(SETTINGS_ITEM)}
      </nav>
    </>
  );
}
