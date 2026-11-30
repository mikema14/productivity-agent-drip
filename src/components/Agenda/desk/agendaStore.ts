import { create } from 'zustand';
import { retryPendingLinks } from './focusLink';
import { agendaGet, agendaHistory, logClick, type AgendaHistory, type AgendaNow, type StepRules } from './agendaApi';

/** Refresh rhythm (plan: data flow): quick while something works, calm otherwise, rare when Agenda is closed. */
export const POLL_BUSY_MS = 2500;
export const POLL_IDLE_MS = 10_000;
export const POLL_CLOSED_MS = 60_000;

const BUSY_STATES = ['running', 'approving'];

/** Something is running, being posted, the agent is proposing a step, or the collector is reading. */
export function isBusy(now: AgendaNow | null): boolean {
  if (!now) return false;
  if (now.server?.collecting) return true;
  return now.cards.some(c => BUSY_STATES.includes(c.state) || c.step_source === 'pending');
}

export function pollDelay(now: AgendaNow | null, open: boolean): number {
  if (!open) return POLL_CLOSED_MS;
  return isBusy(now) ? POLL_BUSY_MS : POLL_IDLE_MS;
}

/** After a refresh: keep the selected card (also one shown under Log time or For info); if it vanished, take the next one in the list order (or the last). */
export function keepSelection(prev: AgendaNow | null, next: AgendaNow, id: number | null): number | null {
  if (id === null || next.cards.some(c => c.id === id)) return id;
  if ((next.info ?? []).some(c => c.id === id) || (next.later ?? []).some(c => c.id === id) || (next.to_log ?? []).some(c => c.id === id) || (next.logged ?? []).some(c => c.id === id)) return id;
  const idx = prev ? prev.cards.findIndex(c => c.id === id) : -1;
  if (idx < 0 || next.cards.length === 0) return next.cards[0]?.id ?? null;
  const after = prev!.cards.slice(idx + 1).find(c => next.cards.some(n => n.id === c.id));
  return after?.id ?? next.cards[next.cards.length - 1].id;
}

export type DeskView = 'waiting' | 'running' | 'today' | 'later' | 'overview' | 'history' | 'log' | 'info';
/** The views built of rows that may be plan items as well as cards (C9, C10); their selection is `todayKey`. */
export type RowView = 'today' | 'later' | 'overview';
/** The views that list only Agenda cards (History is a screen of its own: a week of time and closed cards). */
export type CardView = Exclude<DeskView, RowView | 'history'>;
export const isRowView = (v: DeskView): v is RowView => v === 'today' || v === 'later' || v === 'overview';

/** Overview shows a list (default) or today's Plan board with its lists. */
export type OverviewMode = 'list' | 'board';

/** What the sidebar asks the Agenda to do (it lives outside the desk): consumed once by AgendaDesk (`view`, `feedback`, `rules`); AgendaView also switches to the desk for those and handles `classic`. */
export type AgendaCommandKind = 'view' | 'feedback' | 'rules' | 'classic';
export interface AgendaCommand { kind: AgendaCommandKind; n: number }

interface AgendaStoreState {
  now: AgendaNow | null;
  /** The view in the left column and the search text; typing in the search never moves the selection. */
  view: DeskView;
  search: string;
  setView: (view: DeskView) => void;
  /** Today, Later and Overview (C9, C10): the selected row by key (`card:<id>`, `plan:<item id>`, `meeting:<proposal id>`); a card row also selects that card, any other row selects no card. */
  todayKey: string | null;
  selectToday: (key: string | null) => void;
  /** Overview (C10): List or Board, and the groups folded away (kept here so they survive switching views). */
  overviewMode: OverviewMode;
  setOverviewMode: (mode: OverviewMode) => void;
  overviewCollapsed: string[];
  toggleOverviewGroup: (key: string) => void;
  /** Overview's toolbar: Group by list (on by default; off = one flat list, latest move first) and Only with task id. */
  overviewGroupByList: boolean;
  overviewOnlyWithTask: boolean;
  toggleOverviewGroupByList: () => void;
  toggleOverviewOnlyWithTask: () => void;
  /** History (C11): the week on screen (its Monday; null = this week), its data, the last problem and whether a read is out. */
  historyWeek: string | null;
  history: AgendaHistory | null;
  historyError: string | null;
  setHistoryWeek: (week: string | null) => void;
  /** One read of /api/history for the week on screen. Never writes anything. */
  loadHistory: () => Promise<void>;
  setSearch: (search: string) => void;
  /** True while the Agenda desk is on screen: the Board's opened item only offers Session then. */
  sessionReady: boolean;
  setSessionReady: (ready: boolean) => void;
  /** The Board's Session button asks the desk to start a session on a plan item (consumed once by AgendaDesk). */
  sessionRequest: { itemId: string; n: number } | null;
  requestSession: (itemId: string) => void;
  clearSession: () => void;
  command: AgendaCommand | null;
  sendCommand: (kind: AgendaCommandKind) => void;
  clearCommand: () => void;
  rules: StepRules | null;
  /** Last connection problem, null when the last read worked. */
  error: string | null;
  selectedId: number | null;
  /** The Agenda screen is showing: refresh quickly. */
  open: boolean;
  setOpen: (open: boolean) => void;
  select: (id: number | null) => void;
  /** One read of /api/now. Never writes anything. */
  refresh: () => Promise<void>;
  /** Agenda opened: read now and rules once and write the one `open:drip` line (the only POST the store makes by itself). */
  connect: () => Promise<void>;
  startPolling: () => void;
  stopPolling: () => void;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let polling = false;
let inflight: Promise<void> | null = null;

export const useAgendaStore = create<AgendaStoreState>((set, get) => {
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!polling) return;
    const { now, open } = get();
    timer = setTimeout(() => { void get().refresh().finally(schedule); }, pollDelay(now, open));
  };

  return {
    now: null,
    view: 'waiting',
    search: '',
    setView: view => set({ view }),
    todayKey: null,
    selectToday: key => set({ todayKey: key, selectedId: key && key.startsWith('card:') ? Number(key.slice(5)) : null }),
    overviewMode: 'list',
    setOverviewMode: overviewMode => set({ overviewMode }),
    overviewGroupByList: true,
    overviewOnlyWithTask: false,
    toggleOverviewGroupByList: () => set(s => ({ overviewGroupByList: !s.overviewGroupByList })),
    toggleOverviewOnlyWithTask: () => set(s => ({ overviewOnlyWithTask: !s.overviewOnlyWithTask })),
    overviewCollapsed: [],
    toggleOverviewGroup: key => set(s => ({ overviewCollapsed: s.overviewCollapsed.includes(key) ? s.overviewCollapsed.filter(k => k !== key) : [...s.overviewCollapsed, key] })),
    setSearch: search => set({ search }),
    historyWeek: null,
    history: null,
    historyError: null,
    setHistoryWeek: historyWeek => { set({ historyWeek }); void get().loadHistory(); },
    loadHistory: async () => {
      const asked = get().historyWeek;
      const res = await agendaHistory(asked);
      if (get().historyWeek !== asked) return; // the arrows moved on while this read was out
      if (res.ok && res.data && Array.isArray(res.data.days) && Array.isArray(res.data.closed)) set({ history: res.data, historyError: null });
      else set({ historyError: res.ok ? 'The Agenda server answered with something unexpected.' : res.error });
    },
    sessionReady: false,
    setSessionReady: ready => set({ sessionReady: ready }),
    sessionRequest: null,
    requestSession: itemId => set(s => ({ sessionRequest: { itemId, n: (s.sessionRequest?.n ?? 0) + 1 } })),
    clearSession: () => set({ sessionRequest: null }),
    command: null,
    sendCommand: kind => set(s => ({ command: { kind, n: (s.command?.n ?? 0) + 1 } })),
    clearCommand: () => set({ command: null }),
    rules: null,
    error: null,
    selectedId: null,
    open: false,

    setOpen: open => {
      if (get().open === open) return;
      set({ open });
      schedule();
    },

    select: id => set({ selectedId: id }),

    refresh: () => {
      if (inflight) return inflight;
      inflight = (async () => {
        const res = await agendaGet<AgendaNow>('/api/now');
        if (res.ok && res.data && Array.isArray(res.data.cards)) {
          set(s => ({ now: res.data, error: null, selectedId: keepSelection(s.now, res.data, s.selectedId) }));
          void retryPendingLinks(); // a focus session whose link failed while the server was off
        } else {
          set({ error: res.ok ? 'The Agenda server answered with something unexpected.' : res.error });
        }
      })().finally(() => { inflight = null; });
      return inflight;
    },

    connect: async () => {
      await Promise.all([
        get().refresh(),
        agendaGet<StepRules>('/api/rules').then(r => { if (r.ok) set({ rules: r.data }); }),
      ]);
      await logClick(null, 'open:drip');
      schedule();
    },

    startPolling: () => {
      if (polling) return;
      polling = true;
      void get().refresh().finally(schedule);
      // the sidebar shows "Step rules" from every screen: read them once (a read, no click line)
      if (!get().rules) void agendaGet<StepRules>('/api/rules').then(r => { if (r.ok) set({ rules: r.data }); });
    },

    stopPolling: () => {
      polling = false;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
});
