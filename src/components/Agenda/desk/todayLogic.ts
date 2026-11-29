import type { AgendaCard, AgendaNow } from './agendaApi';
import { buildGroups, flatItems } from './deskLogic';
import type { CalendarProposal, ListItem, ListItemColumn, TaskList } from '../../../types';
import { DAY_TARGET_MINUTES } from '../../Timer/TimerDayTimeline';
import { carriedDays } from '../../DailyLog/reviewLogic';

/**
 * Pure logic of the Today view (C9): one list for the day, in three groups. Meetings (read only, from the calendar
 * proposals of today), Waiting on you (the same cards in the same order as that view: client first, P23) and Planned
 * for today (open plan items of the Today column). A plan item that a waiting card is joined to shows once, as the card.
 */

export interface MeetingRow { kind: 'meeting'; key: string; proposal: CalendarProposal }
export interface CardRow { kind: 'card'; key: string; id: number; card: AgendaCard; /** The timer is focusing on this card's task. */ focusing: boolean }
/** The running focus when no other row carries its task (a task outside today's plan, or no task at all). `title` is the session note, '' when there is none (the row then shows the task's name). */
export interface FocusRow { kind: 'focus'; key: string; taskId: string | null; title: string }
export interface PlanRow {
  kind: 'plan';
  key: string;
  item: ListItem;
  listName: string | null;
  /** The card this item came from (Later), when the Agenda still holds it. */
  card: AgendaCard | null;
  /** Workdays it has sat in Today (0 = entered today). */
  carried: number;
}
export type TodayRow = MeetingRow | CardRow | PlanRow | FocusRow;

/** What the timer is doing: set only while a focus runs or is paused. */
export interface RunningFocus { taskId: string | null; note: string }

export interface TodayGroup {
  key: 'meetings' | 'waiting' | 'plan';
  label: string;
  rows: TodayRow[];
}

export interface TodayInput {
  now: AgendaNow | null;
  items: ListItem[];
  lists: TaskList[];
  proposals: CalendarProposal[];
  /** Local date `YYYY-MM-DD`. */
  today: string;
  focus?: RunningFocus | null;
}

export const GROUP_LABEL: Record<TodayGroup['key'], string> = { meetings: 'Meetings', waiting: 'Waiting on you', plan: 'Planned for today' };

export const keyOf = { card: (id: number) => `card:${id}`, plan: (id: string) => `plan:${id}`, meeting: (id: string) => `meeting:${id}` };

/** Every card the Agenda holds, whatever its list (a deferred card is snoozed, so it is outside Waiting on you: it comes in `later`). */
export function allCards(now: AgendaNow | null): AgendaCard[] {
  return now ? [...now.cards, ...now.info, ...now.to_log, ...(now.later ?? [])] : [];
}

/** The open items of the Today column, in plan order (the order Plan's column shows). */
export function openTodayItems(items: ListItem[]): ListItem[] {
  return items.filter(i => i.column === 'today' && !i.archived && !i.completed).sort((a, b) => a.order - b.order);
}

export function buildToday({ now, items, lists, proposals, today, focus = null }: TodayInput): TodayGroup[] {
  const meetings = proposals
    .filter(p => p.dismissed === 0)
    .sort((a, b) => a.start_at.localeCompare(b.start_at))
    .map((p): MeetingRow => ({ kind: 'meeting', key: keyOf.meeting(p.id), proposal: p }));

  // the very order of the Waiting on you view: Client, then Other (Running stays out)
  const waitingCards = buildGroups(now, 'waiting').filter(g => g.key === 'client' || g.key === 'other').flatMap(g => flatItems([g]));
  const waiting = waitingCards.flatMap((i): CardRow[] => (i.kind === 'card' ? [{ kind: 'card', key: keyOf.card(i.id), id: i.id, card: i.card, focusing: false }] : []));
  const joined = new Set(waiting.map(r => r.card.plan?.item_id).filter((x): x is string => !!x));

  const cards = allCards(now);
  const listName = new Map(lists.map(l => [l.id, l.name] as const));
  const plan: Array<PlanRow | FocusRow> = openTodayItems(items)
    .filter(i => !joined.has(i.id)) // the card row stands for the item
    .map((i): PlanRow => ({
      kind: 'plan',
      key: keyOf.plan(i.id),
      item: i,
      listName: listName.get(i.list_id) ?? null,
      card: cards.find(c => c.plan?.item_id === i.id) ?? null,
      carried: carriedDays(i.today_since, today),
    }));

  // The running focus: tag the row that already carries its task (a card, else a plan item); otherwise it is a row of its own, on top of the plan group.
  if (focus) {
    const tid = focus.taskId;
    const cardRow = tid ? waiting.find(r => String(r.card.task_id ?? '') === tid || String(r.card.plan?.task_id ?? '') === tid) : undefined;
    const planHit = tid ? plan.some(r => r.kind === 'plan' && r.item.task_id === tid) : false;
    if (cardRow) cardRow.focusing = true;
    else if (!planHit) plan.unshift({ kind: 'focus', key: 'focus:running', taskId: tid, title: focus.note.trim() });
  }

  const groups: TodayGroup[] = [
    { key: 'meetings', label: GROUP_LABEL.meetings, rows: meetings },
    { key: 'waiting', label: GROUP_LABEL.waiting, rows: waiting },
    { key: 'plan', label: GROUP_LABEL.plan, rows: plan },
  ];
  return groups.filter(g => g.rows.length > 0);
}

export const flatRows = (groups: TodayGroup[]): TodayRow[] => groups.flatMap(g => g.rows);

/** The number in the sidebar and the list header: every row, once. */
export const todayCount = (groups: TodayGroup[]): number => flatRows(groups).length;

/** J / K over every row across the groups; a key that is not in the list starts at the first row. */
export function stepToday(rows: Array<{ key: string }>, key: string | null, dir: 1 | -1): string | null {
  if (rows.length === 0) return key;
  const idx = key === null ? -1 : rows.findIndex(r => r.key === key);
  if (idx < 0) return rows[0].key;
  return rows[Math.min(rows.length - 1, Math.max(0, idx + dir))].key;
}

/** The selected key when it is still on screen, else the first row. */
export function ensureToday(rows: Array<{ key: string }>, key: string | null): string | null {
  return key !== null && rows.some(r => r.key === key) ? key : rows[0]?.key ?? null;
}

export interface Capacity {
  meetingMinutes: number;
  focusMinutes: number;
  freeMinutes: number;
}

/** An event this long is an all-day event; like the idle nudge, capacity ignores it. */
export const ALL_DAY_MINUTES = 1440;

/** Minutes the meetings take together: two that overlap in time count once (a start that cannot be read counts its own length). */
export function meetingMinutesOf(proposals: CalendarProposal[]): number {
  const live = proposals.filter(p => p.dismissed === 0 && p.duration_minutes < ALL_DAY_MINUTES);
  const spans: Array<[number, number]> = [];
  let unplaced = 0;
  for (const p of live) {
    const start = new Date(p.start_at).getTime();
    if (Number.isNaN(start)) unplaced += p.duration_minutes;
    else spans.push([start, start + p.duration_minutes * 60_000]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let ms = 0;
  let edge = -Infinity;
  for (const [from, to] of spans) {
    const begin = Math.max(from, edge);
    if (to > begin) ms += to - begin;
    edge = Math.max(edge, to);
  }
  return Math.round(ms / 60_000) + unplaced;
}

/**
 * What is left of the day's focus target after today's meetings (overlapping ones once) and the focus already done, the
 * running session's minutes so far included (never below 0).
 */
export function capacityOf(proposals: CalendarProposal[], focusMinutes: number, runningMinutes = 0): Capacity {
  const meetingMinutes = meetingMinutesOf(proposals);
  const done = focusMinutes + Math.max(0, runningMinutes);
  return { meetingMinutes, focusMinutes: done, freeMinutes: Math.max(0, DAY_TARGET_MINUTES - meetingMinutes - done) };
}

/** `3 h 10 m`, `45 m`, `2 h`. */
export function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h && m ? `${h} h ${m} m` : h ? `${h} h` : `${m} m`;
}

/** `3 h 10 m free of 6 h`. */
export const capacityText = (c: Capacity): string => `${hoursText(c.freeMinutes)} free of ${hoursText(DAY_TARGET_MINUTES)}`;

/** `09:30` from a calendar proposal's ISO start (local time). */
export function clockOf(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Every move of a plan item, named as Plan names its card moves (P22). */
const ALL_MOVES: ReadonlyArray<{ to: ListItemColumn; label: string }> = [
  { to: 'today', label: 'Move to Today' },
  { to: 'this_week', label: 'Move to This week' },
  { to: 'backlog', label: 'Move to Backlog' },
];

/** Where a plan item can go from a column: the two other columns. */
export const moveTargetsFor = (column: ListItemColumn): ReadonlyArray<{ to: ListItemColumn; label: string }> => ALL_MOVES.filter(m => m.to !== column);

/** From Today: This week and Backlog. */
export const MOVE_TARGETS = moveTargetsFor('today');

/** The label of one move, for the click line. */
export const moveLabel = (to: ListItemColumn): string => ALL_MOVES.find(m => m.to === to)?.label ?? 'Move';
