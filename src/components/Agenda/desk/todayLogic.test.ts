import { describe, expect, it } from 'vitest';
import { buildToday, capacityOf, capacityText, ensureToday, flatRows, hoursText, stepToday, todayCount, openTodayItems } from './todayLogic';
import { buildGroups, flatItems } from './deskLogic';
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
    const c = capacityOf([meeting('a', 'A', 9, 0, { duration_minutes: 75 }), meeting('b', 'B', 10, 0, { duration_minutes: 45 }), meeting('c', 'C', 11, 0, { dismissed: 1 })], 50);
    expect(c.freeMinutes).toBe(DAY_TARGET_MINUTES - 75 - 45 - 50);
    expect(capacityText(c)).toBe('3 h 10 m free of 6 h');
    expect(capacityOf([meeting('d', 'D', 9, 0, { duration_minutes: DAY_TARGET_MINUTES + 60 })], 0).freeMinutes).toBe(0);
    expect(hoursText(45)).toBe('45 m');
    expect(hoursText(120)).toBe('2 h');
  });
});
