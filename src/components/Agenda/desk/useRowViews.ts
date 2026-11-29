import { useEffect, useMemo, useState } from 'react';
import { useAgendaStore } from './agendaStore';
import { useListsStore } from '../../../stores/listsStore';
import { getCurrentDate } from '../../../utils/time';
import { weekRange } from '../../Plan/boardLogic';
import { buildLater, laterCount, laterRows, type LaterGroup } from './laterLogic';
import { buildOverview, overviewCount, overviewRows, waitingRows, type OverviewGroup } from './overviewLogic';
import type { TodayRow } from './todayLogic';

/** Later and Overview read the same data as Today (cards, plan items, lists); `useTodayLoader` keeps it fresh. */
export interface LaterData { groups: LaterGroup[]; rows: TodayRow[]; count: number }

export function useLater(): LaterData {
  const now = useAgendaStore(s => s.now);
  const items = useListsStore(s => s.items);
  const lists = useListsStore(s => s.lists);
  return useMemo(() => {
    const groups = buildLater({ now, items, lists });
    return { groups, rows: laterRows(groups), count: laterCount(groups) };
  }, [now, items, lists]);
}

export interface OverviewData {
  groups: OverviewGroup[];
  /** The rows on screen: the folded groups' rows are not in it (J / K skip them). */
  rows: TodayRow[];
  /** Every open thing once, folded or not. */
  count: number;
  waiting: number;
}

export function useOverview(): OverviewData {
  const now = useAgendaStore(s => s.now);
  const items = useListsStore(s => s.items);
  const lists = useListsStore(s => s.lists);
  const collapsed = useAgendaStore(s => s.overviewCollapsed);
  return useMemo(() => {
    const groups = buildOverview({ now, items, lists });
    return { groups, rows: overviewRows(groups, collapsed), count: overviewCount(groups), waiting: waitingRows(groups) };
  }, [now, items, lists, collapsed]);
}

const WEEK_REFRESH_MS = 60_000;

/** Minutes tracked this week per Easy8 task (the number Plan's board shows), read while the Overview is on screen. */
export function useWeekMinutes(): Record<string, number> {
  const [week, setWeek] = useState<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const byRange = window.logAPI?.getTaskMinutesByRange;
      if (!byRange) return;
      const { from, to } = weekRange(new Date());
      try {
        const m = await byRange(from, to);
        if (alive && m) setWeek(m);
      } catch (e) { console.error('[Overview] Could not read the week:', e); }
    };
    void read();
    const id = setInterval(() => { void read(); }, WEEK_REFRESH_MS);
    return () => { alive = false; clearInterval(id); };
  }, []);
  return week;
}

export const todayDate = (): string => getCurrentDate();
