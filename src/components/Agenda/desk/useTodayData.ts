import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { CalendarProposal } from '../../../types';
import { useAgendaStore } from './agendaStore';
import { useListsStore } from '../../../stores/listsStore';
import { useTimerStore } from '../../../stores/timerStore';
import { syncCalendarProposals } from '../../../services/calendar';
import { getCurrentDate } from '../../../utils/time';
import { buildToday, capacityOf, todayCount, flatRows, type TodayGroup, type TodayRow, type Capacity } from './todayLogic';

/**
 * What Today reads besides the Agenda cards: today's meetings (calendar proposals, read as Review reads them) and the
 * focus minutes already done today. Only reads (the calendar sync is the same one Review runs); nothing of the plan,
 * the log or the timer is changed here.
 */
interface DayState {
  date: string;
  proposals: CalendarProposal[];
  focusMinutes: number;
  /** The lists and plan items were read at least once (Later and Overview choose their first row only then). */
  planLoaded: boolean;
  load: () => Promise<void>;
}

const REFRESH_MS = 60_000;
let inflight: Promise<void> | null = null;

export const useDayStore = create<DayState>(set => ({
  date: '',
  proposals: [],
  focusMinutes: 0,
  planLoaded: false,
  load: () => {
    if (inflight) return inflight;
    inflight = (async () => {
      const date = getCurrentDate();
      try { await syncCalendarProposals(date); } catch (e) { console.error('[Today] Calendar sync failed:', e); }
      try {
        const [proposals, sessions] = await Promise.all([window.logAPI.getCalendarProposals(date), window.logAPI.getSessions(date)]);
        const focusMinutes = sessions.filter(s => s.source === 'pomodoro').reduce((n, s) => n + (s.duration_minutes || 0), 0);
        set({ date, proposals: proposals ?? [], focusMinutes });
      } catch (e) {
        console.error('[Today] Could not read the day:', e);
        set({ date }); // nothing to show, but Today is no longer "loading"
      }
    })().finally(() => { inflight = null; });
    return inflight;
  },
}));

/** One loader for the whole window (the sidebar mounts it): lists, plan items and the day, kept fresh. */
export function useTodayLoader(): void {
  const status = useTimerStore(s => s.status);
  const now = useAgendaStore(s => s.now);
  // a card that Later put in the plan changes the plan items on the server's side: read them again when that changes
  const planSignature = useMemo(() => (now ? [...now.cards, ...now.info, ...now.to_log] : []).filter(c => c.plan).map(c => `${c.id}:${c.plan?.item_id}:${c.plan?.column}`).join('|'), [now]);
  useEffect(() => {
    const lists = useListsStore.getState();
    const listsRead = lists.lists.length === 0 ? lists.loadLists() : Promise.resolve();
    void Promise.all([listsRead, lists.loadItems()]).then(() => useDayStore.setState({ planLoaded: true }));
  }, [planSignature]);
  useEffect(() => {
    void useDayStore.getState().load();
    const id = setInterval(() => { void useDayStore.getState().load(); void useListsStore.getState().loadItems(); }, REFRESH_MS);
    return () => clearInterval(id);
  }, [status]);
}

export interface TodayData {
  groups: TodayGroup[];
  rows: TodayRow[];
  count: number;
  capacity: Capacity;
  today: string;
  /** The day's meetings were read (the first row is only chosen then, so the top row is the first meeting). */
  loaded: boolean;
}

/** The Today list for the current data (pure subscription; `useTodayLoader` keeps the data fresh). */
export function useToday(): TodayData {
  const now = useAgendaStore(s => s.now);
  const items = useListsStore(s => s.items);
  const lists = useListsStore(s => s.lists);
  const proposals = useDayStore(s => s.proposals);
  const focusMinutes = useDayStore(s => s.focusMinutes);
  const loaded = useDayStore(s => s.date !== '');
  const offline = useAgendaStore(s => s.now === null && s.error !== null);
  const status = useTimerStore(s => s.status);
  const taskId = useTimerStore(s => s.currentTaskId);
  const note = useTimerStore(s => s.intention);
  const running = status === 'focus';
  // the running session's minutes so far (the selector gives whole minutes, so this renders once a minute, not every second)
  const runningMinutes = useTimerStore(s => (s.status === 'focus' ? Math.max(0, Math.floor((s.totalDuration - s.remainingSeconds) / 60)) : 0));
  const today = getCurrentDate();
  return useMemo(() => {
    const groups = buildToday({ now, items, lists, proposals, today, focus: running ? { taskId: taskId ? String(taskId) : null, note } : null });
    return { groups, rows: flatRows(groups), count: todayCount(groups), capacity: capacityOf(proposals, focusMinutes, runningMinutes), today, loaded: loaded && (now !== null || offline) };
  }, [now, items, lists, proposals, focusMinutes, runningMinutes, today, loaded, offline, running, taskId, note]);
}
