import type { AgendaCard, AgendaNow } from './agendaApi';
import { isWaiting } from './deskLogic';
import { allCards, keyOf, type CardRow, type TodayRow } from './todayLogic';
import { openItems, planRow, sleepingCards } from './laterLogic';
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

export const overviewCount = (groups: OverviewGroup[]): number => groups.reduce((n, g) => n + g.rows.length, 0);

/** Cards in the rows that wait on Marek. */
export const waitingRows = (groups: OverviewGroup[]): number => groups.flatMap(g => g.rows).filter(r => r.kind === 'card' && r.card.state !== 'snoozed' && isWaiting(r.card)).length;
