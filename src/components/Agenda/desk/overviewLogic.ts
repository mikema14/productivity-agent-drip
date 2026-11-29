import type { AgendaCard, AgendaNow } from './agendaApi';
import { ageText, isWaiting } from './deskLogic';
import { allCards, hoursText, keyOf, type CardRow, type PlanRow, type TodayRow } from './todayLogic';
import { openItems, planRow, sleepingCards, wakeDate, wakesText } from './laterLogic';
import { effectiveTaskId } from '../../Plan/boardLogic';
import type { ListItem, ListItemColumn, TaskList } from '../../../types';

/**
 * Pure logic of the Overview view (C10): every open thing once, grouped by list. Open plan items; cards waiting on you
 * or running that no plan item stands for; cards put off (a deferred card is its item). A plan item joined to a card
 * that waits or runs shows as that card (its actions are the card's), like in Today. The number in the sidebar is the
 * row count: open plan items + cards without an item in Waiting on you, Running and Later.
 */

export interface OverviewGroup {
  /** `list:<id>`, or `none` for what is in no list. */
  key: string;
  label: string;
  rows: TodayRow[];
}

export const NO_LIST_KEY = 'none';
export const NO_LIST_LABEL = 'Not in the plan';

export interface OverviewInput { now: AgendaNow | null; items: ListItem[]; lists: TaskList[] }

const COLUMN_RANK: Record<ListItemColumn, number> = { today: 2, this_week: 3, backlog: 4 };

/** Order inside a group: waiting cards, running ones, then the plan by column, then what sleeps. */
function rank(r: TodayRow): number {
  if (r.kind === 'card') return r.card.state === 'snoozed' ? 5 : isWaiting(r.card) ? 0 : 1;
  if (r.kind === 'plan') return COLUMN_RANK[r.item.column];
  return 6;
}

/** The list a card without a plan item is shown under: the list bound to its task, else the list named like its folder. */
function listOfCard(c: AgendaCard, lists: TaskList[]): TaskList | null {
  const task = c.task_id ?? c.plan?.task_id ?? null;
  return (task !== null ? lists.find(l => l.task_id === String(task)) : undefined) ?? lists.find(l => !!c.folder_label && l.name === c.folder_label) ?? null;
}

export function buildOverview({ now, items, lists }: OverviewInput): OverviewGroup[] {
  const all = allCards(now);
  const open = openItems(items, lists);
  const openIds = new Set(open.map(i => i.id));
  const live = (now?.cards ?? []).filter(c => c.state !== 'snoozed');
  // a plan item joined to a card that waits or runs is that card's row
  const standsFor = new Map<string, AgendaCard>();
  for (const c of live) if (c.plan && openIds.has(c.plan.item_id) && !standsFor.has(c.plan.item_id)) standsFor.set(c.plan.item_id, c);

  const byGroup = new Map<string, TodayRow[]>();
  const put = (key: string, row: TodayRow) => byGroup.set(key, [...(byGroup.get(key) ?? []), row]);
  const cardRow = (c: AgendaCard): CardRow => ({ kind: 'card', key: keyOf.card(c.id), id: c.id, card: c, focusing: false });

  for (const i of open) {
    const c = standsFor.get(i.id);
    put(`list:${i.list_id}`, c ? cardRow(c) : planRow(i, lists, all));
  }
  const planned = new Set([...standsFor.values()].map(c => c.id));
  for (const c of live) {
    if (planned.has(c.id)) continue;
    const l = listOfCard(c, lists);
    put(l ? `list:${l.id}` : NO_LIST_KEY, cardRow(c));
  }
  for (const c of sleepingCards(now).filter(x => !x.plan)) {
    const l = listOfCard(c, lists);
    put(l ? `list:${l.id}` : NO_LIST_KEY, cardRow(c));
  }

  const order = [...lists.map(l => `list:${l.id}`), NO_LIST_KEY];
  return order
    .filter(k => (byGroup.get(k) ?? []).length > 0)
    .map(k => ({
      key: k,
      label: k === NO_LIST_KEY ? NO_LIST_LABEL : lists.find(l => `list:${l.id}` === k)?.name ?? '',
      rows: (byGroup.get(k) ?? []).map((r, n) => ({ r, n })).sort((a, b) => rank(a.r) - rank(b.r) || a.n - b.n).map(x => x.r),
    }));
}

export const overviewRows = (groups: OverviewGroup[], collapsed: readonly string[] = []): TodayRow[] =>
  groups.filter(g => !collapsed.includes(g.key)).flatMap(g => g.rows);

/** Open plan items + cards without an item in Waiting on you, Running and Later. */
export const overviewCount = (groups: OverviewGroup[]): number => groups.reduce((n, g) => n + g.rows.length, 0);

/** Cards in the rows that wait on Marek. */
export const waitingRows = (groups: OverviewGroup[]): number => groups.flatMap(g => g.rows).filter(r => r.kind === 'card' && r.card.state !== 'snoozed' && isWaiting(r.card)).length;

export interface RowFacts {
  /** The Easy8 task number, null when there is none. */
  taskId: string | null;
  where: string;
  lastMove: string;
}

const COLUMN_WORD: Record<ListItemColumn, string> = { today: 'Today', this_week: 'This week', backlog: 'Backlog' };

/** `today`, `Wed`, `12 Nov`: a local calendar day (a stamp with a time is read as the local day it falls on). */
export function dayText(stamp: string | null | undefined, todayDate: string): string {
  const s = (stamp ?? '').trim();
  if (!s) return '';
  const day = /^\d{4}-\d\d-\d\d$/.test(s) ? new Date(`${s}T00:00:00`) : new Date(s.includes('T') || s.includes('Z') ? s : s.replace(' ', 'T') + 'Z');
  if (Number.isNaN(day.getTime())) return '';
  const local = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const [ty, tm, td] = todayDate.split('-').map(Number);
  const diff = Math.round((new Date(ty, tm - 1, td).getTime() - local.getTime()) / 86_400_000);
  if (diff <= 0) return 'today';
  return diff < 7 ? local.toLocaleDateString('en-GB', { weekday: 'short' }) : local.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** The columns of one row: Task, Where it is, Last move. */
export function describeRow(row: TodayRow, lists: TaskList[], todayDate: string, nowMs = Date.now()): RowFacts {
  if (row.kind === 'plan') {
    const it = (row as PlanRow).item;
    const list = lists.find(l => l.id === it.list_id);
    return {
      taskId: effectiveTaskId(it, list),
      where: `${COLUMN_WORD[it.column]}${row.card ? ' · from card' : ''}`,
      // an item only knows when it entered Today or when it was added: say which
      lastMove: it.today_since ? dayText(it.today_since, todayDate) : `added ${dayText(it.created_at, todayDate)}`,
    };
  }
  if (row.kind === 'card') {
    const c = row.card;
    const task = c.task_id ?? c.plan?.task_id ?? null;
    const when = c.state_since ?? c.created_at;
    const age = ageText(when, nowMs);
    const last = !age ? '' : age === 'now' ? 'now' : `${age} ago`;
    if (c.state === 'snoozed') {
      const wake = wakeDate(c);
      return { taskId: task === null ? null : String(task), where: wake ? `Sleeping · wakes ${wakesText(wake, todayDate)}` : 'Sleeping', lastMove: last };
    }
    return { taskId: task === null ? null : String(task), where: isWaiting(c) ? `Waiting on you${c.draft ? ' · draft' : ''}` : 'Running', lastMove: last };
  }
  return { taskId: null, where: '', lastMove: '' };
}

/** `1 h 15 m` for the minutes tracked this week on a task, nothing when there are none. */
export const timeText = (minutes: number | undefined): string => (minutes && minutes > 0 ? hoursText(minutes) : '');

/** Minutes this week in a group: each task once. */
export function groupMinutes(rows: TodayRow[], lists: TaskList[], todayDate: string, week: Record<string, number>): number {
  const tasks = new Set(rows.map(r => describeRow(r, lists, todayDate).taskId).filter((t): t is string => !!t));
  return [...tasks].reduce((n, t) => n + (week[t] ?? 0), 0);
}

/** The moment of a row's last move, for the flat list (0 when unknown). */
function lastMoveMs(row: TodayRow): number {
  const stamp = row.kind === 'plan' ? row.item.today_since ?? row.item.created_at : row.kind === 'card' ? row.card.state_since ?? row.card.created_at : null;
  const s = (stamp ?? '').trim();
  if (!s) return 0;
  const t = /^\d{4}-\d\d-\d\d$/.test(s) ? new Date(`${s}T00:00:00`).getTime() : new Date(s.includes('T') || s.includes('Z') ? s : s.replace(' ', 'T') + 'Z').getTime();
  return Number.isNaN(t) ? 0 : t;
}

export const FLAT_KEY = 'flat';

/** The toolbar of the Overview applied to the groups: Only with task id keeps the rows with a task number; Group by list off makes one flat list, the latest move first. */
export function arrangeOverview(groups: OverviewGroup[], lists: TaskList[], todayDate: string, opts: { groupByList: boolean; onlyWithTask: boolean }): OverviewGroup[] {
  const kept = opts.onlyWithTask
    ? groups.map(g => ({ ...g, rows: g.rows.filter(r => !!describeRow(r, lists, todayDate).taskId) })).filter(g => g.rows.length > 0)
    : groups;
  if (opts.groupByList) return kept;
  const rows = kept.flatMap(g => g.rows).map((r, n) => ({ r, n, t: lastMoveMs(r) })).sort((a, b) => b.t - a.t || a.n - b.n).map(x => x.r);
  return rows.length ? [{ key: FLAT_KEY, label: 'All open', rows }] : [];
}
