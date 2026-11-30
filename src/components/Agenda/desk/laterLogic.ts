import type { AgendaCard, AgendaNow } from './agendaApi';
import { allCards, keyOf, type CardRow, type PlanRow, type TodayRow } from './todayLogic';
import { isWaiting } from './deskLogic';
import type { ListItem, ListItemColumn, TaskList } from '../../../types';

/**
 * Pure logic of the Later view (C10): what you put off, in three groups. This week and Backlog (the open plan items of
 * those columns, the same ones Plan's board shows) and Sleeping (cards that sleep until a day). A deferred card is its
 * plan item (tagged `from card`), so it shows once. The number in the sidebar and the header is the row count.
 */

export type LaterGroupKey = 'this_week' | 'backlog' | 'sleeping';
export interface LaterGroup { key: LaterGroupKey; label: string; rows: TodayRow[] }

export const LATER_LABEL: Record<LaterGroupKey, string> = { this_week: 'This week', backlog: 'Backlog', sleeping: 'Sleeping' };

export interface LaterInput { now: AgendaNow | null; items: ListItem[]; lists: TaskList[] }

/** Cards that sleep, wherever the server listed them (the real server: `later`), each once. */
export function sleepingCards(now: AgendaNow | null): AgendaCard[] {
  if (!now) return [];
  const seen = new Set<number>();
  return [...(now.later ?? []), ...now.cards].filter(c => c.state === 'snoozed' && !seen.has(c.id) && !!seen.add(c.id));
}

/** The day a card sleeps until (`YYYY-MM-DD`), null for a card that sleeps in the plan (no date). */
export const wakeDate = (c: AgendaCard): string | null => (c.snooze_until ?? '').trim() || null;

/** `Tue`, or `12 Nov` when it is a week or more away (the date is a local day, never parsed as UTC). */
export function wakesText(date: string, today: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  if (Number.isNaN(day.getTime())) return date;
  const diff = Math.round((day.getTime() - new Date(ty, tm - 1, td).getTime()) / 86_400_000);
  if (diff === 1) return 'tomorrow';
  return diff > 1 && diff < 7 ? day.toLocaleDateString('en-GB', { weekday: 'short' }) : day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** The open items of the lists Plan shows, in plan order. */
export function openItems(items: ListItem[], lists: TaskList[]): ListItem[] {
  const known = new Set(lists.map(l => l.id));
  return items.filter(i => !i.archived && !i.completed && known.has(i.list_id)).sort((a, b) => a.order - b.order);
}

/** One plan row; `carried` is Today's business, 0 here. */
export function planRow(item: ListItem, lists: TaskList[], cards: AgendaCard[]): PlanRow {
  return { kind: 'plan', key: keyOf.plan(item.id), item, listName: lists.find(l => l.id === item.list_id)?.name ?? null, card: cards.find(c => c.plan?.item_id === item.id) ?? null, carried: 0 };
}

export function buildLater({ now, items, lists }: LaterInput): LaterGroup[] {
  const cards = allCards(now);
  const open = openItems(items, lists);
  // a card that waits on you is a row of Today; its plan item is not listed here again (batch 1: no card in both Today and Later)
  const column = (col: ListItemColumn): TodayRow[] => open.filter(i => i.column === col).map(i => planRow(i, lists, cards)).filter(r => !(r.card && r.card.state !== 'snoozed' && isWaiting(r.card)));
  const sleeping = sleepingCards(now)
    .filter(c => !c.plan)
    .sort((a, b) => (wakeDate(a) ?? '').localeCompare(wakeDate(b) ?? '') || a.id - b.id)
    .map((c): CardRow => ({ kind: 'card', key: keyOf.card(c.id), id: c.id, card: c, focusing: false }));
  const groups: LaterGroup[] = [
    { key: 'this_week', label: LATER_LABEL.this_week, rows: column('this_week') },
    { key: 'backlog', label: LATER_LABEL.backlog, rows: column('backlog') },
    { key: 'sleeping', label: LATER_LABEL.sleeping, rows: sleeping },
  ];
  return groups.filter(g => g.rows.length > 0);
}

export const laterRows = (groups: LaterGroup[]): TodayRow[] => groups.flatMap(g => g.rows);

/** Open items of This week and Backlog plus the cards that sleep until a day. */
export const laterCount = (groups: LaterGroup[]): number => laterRows(groups).length;
