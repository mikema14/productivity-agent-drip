import { describe, expect, it } from 'vitest';
import { buildToday, capacityOf, capacityText, ensureToday, flatRows, hoursText, stepToday, todayCount, openTodayItems } from './todayLogic';
import { buildGroups, flatItems } from './deskLogic';
import { buildLater, laterRows } from './laterLogic';
import { card, fixtureNow, nowOf } from './testData';
import { DAY_TARGET_MINUTES } from '../../Timer/TimerDayTimeline';
import type { CalendarProposal, ListItem, TaskList } from '../../../types';

const TODAY = '2026-11-27';
const at = (h: number, m: number) => new Date(2026, 10, 27, h, m).toISOString();
const meeting = (id: string, title: string, h: number, min: number, extra: Partial<CalendarProposal> = {}): CalendarProposal => ({
  id, event_uid: id, title, start_at: at(h, min), end_at: at(h, min + 30), duration_minutes: 30, date: TODAY, accepted: 0, dismissed: 0, task_id: null, comment: null, logged: 0, ...extra,
});
const item = (id: string, title: string, column: ListItem['column'], order: number, extra: Partial<ListItem> = {}): ListItem => ({
  id, list_id: 'l1', title, task_id: null, column, order, completed: 0, archived: 0, completed_at: null, description: null, subtasks: '[]', billable: 1, created_at: at(7, 0), today_since: null, ...extra,
});
const LISTS = [{ id: 'l1', name: 'Acme Corp' }] as TaskList[];

describe('todayLogic', () => {
  it('builds Meetings, Waiting on you, Planned for today in that order; the counts are the rows', () => {
    const now = nowOf([card(1, { client: false }), card(2, { client: true }), card(3, { state: 'snoozed', plan: { item_id: 'i1', column: 'today', title: 'A', task_id: null } })]);
    const groups = buildToday({
      now, lists: LISTS, today: TODAY,
      proposals: [meeting('m2', 'EON sync', 14, 0), meeting('m1', 'Daily huddle', 9, 30), meeting('m3', 'Dismissed', 10, 0, { dismissed: 1 })],
      items: [item('i2', 'Second', 'today', 1), item('i1', 'First', 'today', 0), item('i3', 'Done', 'today', 2, { completed: 1 }), item('i4', 'Later', 'this_week', 0)],
    });
    expect(groups.map(g => g.label)).toEqual(['Meetings', 'Waiting on you', 'Planned for today']);
    expect(groups.map(g => g.rows.length)).toEqual([2, 2, 2]);
    expect(todayCount(groups)).toBe(6);
    expect(groups[0].rows.map(r => r.key)).toEqual(['meeting:m1', 'meeting:m2']); // by start time, the dismissed one is gone
    expect(groups[2].rows.map(r => r.key)).toEqual(['plan:i1', 'plan:i2']); // plan order, open items of the Today column only
  });

  it('Waiting on you: client cards first, in the same order as the Waiting on you view (fixture cards)', () => {
    const now = fixtureNow();
    const expected = buildGroups(now, 'waiting').filter(g => g.key !== 'running').flatMap(g => flatItems([g])).map(i => `card:${i.id}`);
    const waiting = buildToday({ now, items: [], lists: [], proposals: [], today: TODAY }).find(g => g.key === 'waiting')!;
    expect(waiting.rows.map(r => r.key)).toEqual(expected);
    expect(expected.length).toBeGreaterThan(3);
    // every client card comes before every other card
    const flags = waiting.rows.map(r => (r.kind === 'card' ? r.card.client : null));
    expect(flags.lastIndexOf(true)).toBeLessThan(flags.indexOf(false));
  });

  it('a card with the client flag stays first even when the server listed it after the others', () => {
    const now = nowOf([card(1), card(2), card(3, { client: true })]);
    const waiting = buildToday({ now, items: [], lists: [], proposals: [], today: TODAY })[0];
    expect(waiting.rows.map(r => r.key)).toEqual(['card:3', 'card:1', 'card:2']);
  });

  it('a plan item joined to a card is in the list once: a deferred card shows as its item, a waiting card as the card', () => {
    const deferred = card(5, { state: 'snoozed', plan: { item_id: 'i1', column: 'today', title: 'Pricing', task_id: null } });
    const rows1 = flatRows(buildToday({ now: nowOf([deferred]), items: [item('i1', 'Pricing', 'today', 0)], lists: LISTS, proposals: [], today: TODAY }));
    expect(rows1.map(r => r.key)).toEqual(['plan:i1']);
    expect(rows1[0].kind === 'plan' && rows1[0].card?.id).toBe(5);

    const woken = card(6, { state: 'new', plan: { item_id: 'i2', column: 'today', title: 'Woken', task_id: null } });
    const rows2 = flatRows(buildToday({ now: nowOf([woken]), items: [item('i2', 'Woken', 'today', 0)], lists: LISTS, proposals: [], today: TODAY }));
    expect(rows2.map(r => r.key)).toEqual(['card:6']);
  });

  it('carried days come from today_since; the list name from the item list', () => {
    const rows = flatRows(buildToday({ now: nowOf([]), items: [item('i1', 'Old', 'today', 0, { today_since: '2026-11-25' })], lists: LISTS, proposals: [], today: TODAY }));
    expect(rows[0].kind === 'plan' && [rows[0].carried, rows[0].listName]).toEqual([2, 'Acme Corp']);
    expect(openTodayItems([item('a', 'x', 'today', 0, { archived: 1 })])).toHaveLength(0);
  });

  it('J / K step over every row across the groups and stop at both ends', () => {
    const rows = flatRows(buildToday({
      now: nowOf([card(1)]), lists: LISTS, today: TODAY, proposals: [meeting('m1', 'Huddle', 9, 30)], items: [item('i1', 'First', 'today', 0)],
    }));
    const seen: Array<string | null> = [];
    let key: string | null = null;
    for (let i = 0; i < 5; i++) { key = stepToday(rows, key, 1); seen.push(key); }
    expect(seen).toEqual(['meeting:m1', 'card:1', 'plan:i1', 'plan:i1', 'plan:i1']);
    expect(stepToday(rows, 'card:1', -1)).toBe('meeting:m1');
    expect(ensureToday(rows, 'card:gone')).toBe('meeting:m1');
    expect(ensureToday([], null)).toBeNull();
  });

  it('capacity is the focus target minus meetings and focus done, from DAY_TARGET_MINUTES', () => {
    const c = capacityOf([meeting('a', 'A', 9, 0, { duration_minutes: 75 }), meeting('b', 'B', 10, 30, { duration_minutes: 45 }), meeting('c', 'C', 11, 0, { dismissed: 1 })], 50);
    expect(c.freeMinutes).toBe(DAY_TARGET_MINUTES - 75 - 45 - 50);
    expect(capacityText(c)).toBe('3 h 10 m free of 6 h');
    expect(capacityOf([meeting('d', 'D', 9, 0, { duration_minutes: DAY_TARGET_MINUTES + 60 })], 0).freeMinutes).toBe(0);
    expect(hoursText(45)).toBe('45 m');
    expect(hoursText(120)).toBe('2 h');
  });

  describe('the running focus', () => {
    const base = { lists: LISTS, today: TODAY, proposals: [] as CalendarProposal[] };
    const planGroup = (g: ReturnType<typeof buildToday>) => g.find(x => x.key === 'plan')!;

    it('a task that is not in the plan gets one row on top of Planned for today, counted and reachable by J / K', () => {
      const groups = buildToday({ ...base, now: nowOf([]), items: [item('i1', 'First', 'today', 0)], focus: { taskId: '777', note: 'Unplanned work' } });
      expect(planGroup(groups).rows.map(r => r.key)).toEqual(['focus:running', 'plan:i1']);
      const row = planGroup(groups).rows[0];
      expect(row.kind === 'focus' && [row.taskId, row.title]).toEqual(['777', 'Unplanned work']);
      expect(todayCount(groups)).toBe(2);
      expect(stepToday(flatRows(groups), 'focus:running', 1)).toBe('plan:i1');
    });

    it('a focus with no task is a row too, named by the session note', () => {
      const groups = buildToday({ ...base, now: nowOf([]), items: [], focus: { taskId: null, note: 'Thinking about the offer' } });
      const row = flatRows(groups)[0];
      expect(row.kind === 'focus' && [row.taskId, row.title]).toEqual([null, 'Thinking about the offer']);
      expect(todayCount(groups)).toBe(1);
    });

    it('a task that a plan row carries adds no row (no duplicate)', () => {
      const groups = buildToday({ ...base, now: nowOf([]), items: [item('i1', 'First', 'today', 0, { task_id: '990001' })], focus: { taskId: '990001', note: '' } });
      expect(flatRows(groups).map(r => r.key)).toEqual(['plan:i1']);
    });

    it('a task that a card row carries tags that card and adds no row', () => {
      const groups = buildToday({ ...base, now: nowOf([card(1, { task_id: 704221 }), card(2, { task_id: 704222 })]), items: [], focus: { taskId: '704221', note: '' } });
      const rows = flatRows(groups);
      expect(rows.map(r => r.key)).toEqual(['card:1', 'card:2']);
      expect(rows.map(r => r.kind === 'card' && r.focusing)).toEqual([true, false]);
    });
  });

  it('two meetings that overlap in time count once; the running session counts from its first minute', () => {
    // 9:00-10:00 and 9:30-10:30 are 90 minutes together, not 120; a third one after them adds its own
    const c = capacityOf([meeting('a', 'A', 9, 0, { duration_minutes: 60 }), meeting('b', 'B', 9, 30, { duration_minutes: 60 }), meeting('c', 'C', 11, 0, { duration_minutes: 30 })], 20, 15);
    expect(c.meetingMinutes).toBe(120);
    expect(c.focusMinutes).toBe(35);
    expect(c.freeMinutes).toBe(DAY_TARGET_MINUTES - 120 - 35);
    // one meeting inside another
    expect(capacityOf([meeting('a', 'A', 9, 0, { duration_minutes: 120 }), meeting('b', 'B', 9, 30, { duration_minutes: 30 })], 0).meetingMinutes).toBe(120);
  });

  it('capacity skips all-day events (1440 minutes or more) but still counts ordinary meetings', () => {
    const c = capacityOf([meeting('a', 'Holiday', 0, 0, { duration_minutes: 1440 }), meeting('b', 'Sync', 9, 0, { duration_minutes: 60 })], 0);
    expect(c.meetingMinutes).toBe(60);
    expect(c.freeMinutes).toBe(DAY_TARGET_MINUTES - 60);
  });

  it('no card and no plan item is in both Today and Later (batch 1, check 9)', () => {
    const plan = (id: string, column: 'today' | 'this_week' | 'backlog') => ({ item_id: id, column, title: 'x', task_id: null });
    const now = nowOf([
      card(1, { client: true }),                                                 // waits on you, plain
      card(2, { plan: plan('i2', 'this_week') }),                                // waits on you AND has a plan item in This week
      card(3, { state: 'snoozed', snooze_until: '', plan: plan('i3', 'today') }),   // put off into Today
      card(4, { state: 'snoozed', snooze_until: '', plan: plan('i4', 'backlog') }), // put off into Backlog
      card(5, { state: 'snoozed', snooze_until: '2026-12-02' }),                 // asleep until a day
    ]);
    const items = [item('i2', 'Two', 'this_week', 0), item('i3', 'Three', 'today', 0), item('i4', 'Four', 'backlog', 0), item('i5', 'Five', 'today', 1), item('i6', 'Six', 'this_week', 1)];
    const todayRows = flatRows(buildToday({ now, lists: LISTS, today: TODAY, proposals: [], items }));
    const laterRowsAll = laterRows(buildLater({ now, items, lists: LISTS }));
    const ids = (rows: Array<{ kind: string; key: string }>) => rows.map(r => r.key);
    expect(ids(todayRows).filter(k => ids(laterRowsAll).includes(k))).toEqual([]);
    // and by card id, also through the plan item a card stands for
    const cardOf = (r: { kind: string; card?: { id: number } | null }) => (r.kind === 'card' || r.kind === 'plan') ? r.card?.id ?? null : null;
    const todayCards = todayRows.map(cardOf).filter((x): x is number => x !== null);
    const laterCards = laterRowsAll.map(cardOf).filter((x): x is number => x !== null);
    expect(todayCards.filter(x => laterCards.includes(x))).toEqual([]);
    expect(todayCards.sort()).toEqual([1, 2, 3]);
    expect(laterCards.sort()).toEqual([4, 5]);
  });
});
