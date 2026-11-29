import { describe, expect, it } from 'vitest';
import { arrangeOverview, buildOverview, dayText, describeRow, groupMinutes, overviewCount, overviewRows, waitingRows } from './overviewLogic';
import { buildLater, laterCount } from './laterLogic';
import { card, nowOf } from './testData';
import type { ListItem, TaskList } from '../../../types';

const item = (id: string, column: ListItem['column'], order: number, extra: Partial<ListItem> = {}): ListItem => ({
  id, list_id: 'l1', title: `Item ${id}`, task_id: null, column, order, completed: 0, archived: 0, completed_at: null, description: null, subtasks: '[]', billable: 1, created_at: '2026-11-10T07:00:00Z', today_since: null, ...extra,
});
const LISTS = [
  { id: 'l1', name: 'Acme Corp', task_id: null }, { id: 'l2', name: 'Internal', task_id: null }, { id: 'l3', name: 'Bound', task_id: '555' },
] as TaskList[];
const plan = (itemId: string, column: 'today' | 'this_week' | 'backlog') => ({ item_id: itemId, column, title: 'x', task_id: null });

describe('overviewLogic', () => {
  it('every open thing is in it once: plan items, waiting and running cards without an item, cards put off', () => {
    const now = nowOf([card(1), card(2, { state: 'running' })], {
      later: [card(3, { state: 'snoozed', snooze_until: '2026-12-01' }), card(4, { state: 'snoozed', snooze_until: '', plan: plan('b', 'backlog') })],
    });
    const items = [item('a', 'today', 0), item('b', 'backlog', 0, { list_id: 'l2' }), item('c', 'this_week', 0, { completed: 1 }), item('d', 'backlog', 1, { archived: 1 })];
    const groups = buildOverview({ now, items, lists: LISTS });
    const keys = groups.flatMap(g => g.rows.map(r => r.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(['card:1', 'card:2', 'card:3', 'plan:a', 'plan:b']);
    expect(overviewCount(groups)).toBe(5);
  });

  it('a plan item joined to a waiting card shows once, as the card; a deferred card shows as its item', () => {
    const now = nowOf([card(1, { plan: plan('a', 'this_week') })], { later: [card(2, { state: 'snoozed', snooze_until: '', plan: plan('b', 'backlog') })] });
    const groups = buildOverview({ now, items: [item('a', 'this_week', 0), item('b', 'backlog', 0)], lists: LISTS });
    const rows = groups.flatMap(g => g.rows);
    expect(rows.map(r => r.key).sort()).toEqual(['card:1', 'plan:b']);
    expect(rows.find(r => r.key === 'plan:b')).toMatchObject({ kind: 'plan', card: { id: 2 } });
  });

  it('the number = open plan items + cards without an item in Waiting on you, Running and Later', () => {
    const now = nowOf([card(1), card(2, { state: 'running' }), card(3, { plan: plan('a', 'today') })], {
      later: [card(4, { state: 'snoozed', snooze_until: '2026-12-01' }), card(5, { state: 'snoozed', snooze_until: '', plan: plan('b', 'backlog') })],
    });
    const items = [item('a', 'today', 0), item('b', 'backlog', 0), item('c', 'this_week', 0)];
    // 3 open items; cards without an item: 1, 2 (waiting, running), 4 (sleeping); card 3 and 5 stand for items a and b
    expect(overviewCount(buildOverview({ now, items, lists: LISTS }))).toBe(3 + 3);
  });

  it('groups by list in the order of the lists, cards without a list last; a card finds its list by task or folder', () => {
    const now = nowOf([card(1, { task_id: 555 }), card(2, { folder_label: 'Internal' }), card(3, { folder_label: 'Elsewhere' })]);
    const groups = buildOverview({ now, items: [item('a', 'today', 0)], lists: LISTS });
    expect(groups.map(g => [g.label, g.rows.map(r => r.key)])).toEqual([
      ['Acme Corp', ['plan:a']], ['Internal', ['card:2']], ['Bound', ['card:1']], ['Not in the plan', ['card:3']],
    ]);
  });

  it('inside a group: waiting cards, running ones, then Today, This week, Backlog, then what sleeps', () => {
    const now = nowOf([card(1, { folder_label: 'Acme Corp' }), card(2, { state: 'running', folder_label: 'Acme Corp' })], { later: [card(3, { state: 'snoozed', snooze_until: '2026-12-01', folder_label: 'Acme Corp' })] });
    const items = [item('b', 'backlog', 0), item('t', 'today', 0), item('w', 'this_week', 0)];
    const rows = buildOverview({ now, items, lists: LISTS })[0].rows.map(r => r.key);
    expect(rows).toEqual(['card:1', 'card:2', 'plan:t', 'plan:w', 'plan:b', 'card:3']);
  });

  it('folded groups leave the J / K rows but not the number', () => {
    const groups = buildOverview({ now: nowOf([]), items: [item('a', 'today', 0), item('b', 'today', 1, { list_id: 'l2' })], lists: LISTS });
    expect(overviewRows(groups, ['list:l1']).map(r => r.key)).toEqual(['plan:b']);
    expect(overviewCount(groups)).toBe(2);
  });

  it('counts the waiting cards', () => {
    const groups = buildOverview({ now: nowOf([card(1), card(2, { state: 'running' }), card(3, { state: 'waiting' })]), items: [], lists: LISTS });
    expect(waitingRows(groups)).toBe(2);
  });

  it('describes a row: task number, where it is, last move; the list task wins over the item task', () => {
    const lists = LISTS;
    const nowMs = Date.parse('2026-11-27T12:00:00Z');
    const p = buildOverview({ now: nowOf([]), items: [item('a', 'this_week', 0, { task_id: '704221', created_at: '2026-11-10T12:00:00Z' })], lists })[0].rows[0];
    expect(describeRow(p, lists, '2026-11-27', nowMs)).toEqual({ taskId: '704221', where: 'This week', lastMove: 'added 10 Nov' });
    const bound = buildOverview({ now: nowOf([]), items: [item('b', 'today', 0, { list_id: 'l3', task_id: '1', today_since: '2026-11-27' })], lists })[0].rows[0];
    expect(describeRow(bound, lists, '2026-11-27', nowMs)).toMatchObject({ taskId: '555', where: 'Today', lastMove: 'today' });
    const c = buildOverview({ now: nowOf([card(1, { task_id: 704230, draft: { text: 'x', hash: 'h', assignee_id: null, assignee_name: null, status_id: null, status_name: null }, state: 'waiting', created_at: '2026-11-27T10:00:00Z', state_since: '2026-11-27T11:00:00Z' })]), items: [], lists })[0].rows[0];
    expect(describeRow(c, lists, '2026-11-27', nowMs)).toEqual({ taskId: '704230', where: 'Waiting on you · draft', lastMove: '1 h ago' });
    const s = buildOverview({ now: nowOf([], { later: [card(2, { state: 'snoozed', snooze_until: '2026-11-30', created_at: '2026-11-26T10:00:00Z' })] }), items: [], lists })[0].rows[0];
    expect(describeRow(s, lists, '2026-11-27', nowMs).where).toBe('Sleeping · wakes Mon');
  });

  it('day words: today, a weekday within a week, else the date', () => {
    expect(dayText('2026-11-27', '2026-11-27')).toBe('today');
    expect(dayText('2026-11-25', '2026-11-27')).toBe('Wed');
    expect(dayText('2026-11-10', '2026-11-27')).toBe('10 Nov');
    expect(dayText(null, '2026-11-27')).toBe('');
  });

  it('a group counts the minutes of each task once', () => {
    const groups = buildOverview({ now: nowOf([]), items: [item('a', 'today', 0, { task_id: '1' }), item('b', 'backlog', 0, { task_id: '1' }), item('c', 'backlog', 1, { task_id: '2' })], lists: LISTS });
    expect(groupMinutes(groups[0].rows, LISTS, '2026-11-27', { '1': 30, '2': 15, '9': 99 })).toBe(45);
  });

  it('Later is a part of Overview: its rows are in the Overview by the same keys', () => {
    const now = nowOf([], { later: [card(1, { state: 'snoozed', snooze_until: '2026-12-01' })] });
    const items = [item('a', 'this_week', 0), item('b', 'backlog', 0)];
    const later = buildLater({ now, items, lists: LISTS }).flatMap(g => g.rows.map(r => r.key));
    const all = new Set(buildOverview({ now, items, lists: LISTS }).flatMap(g => g.rows.map(r => r.key)));
    expect(laterCount(buildLater({ now, items, lists: LISTS }))).toBe(3);
    later.forEach(k => expect(all.has(k)).toBe(true));
  });

  it('Only with task id keeps the rows with a task number; Group by list off is one flat list, the latest move first', () => {
    const now = nowOf([card(1, { task_id: 704230, state_since: '2026-11-25T10:00:00Z' }), card(2, { state_since: '2026-11-27T23:00:00Z' })]);
    const items = [
      item('a', 'today', 0, { task_id: '1', today_since: '2026-11-27' }), item('b', 'backlog', 0, { list_id: 'l2', task_id: '2', created_at: '2026-11-01T07:00:00Z' }),
      item('c', 'backlog', 1, { list_id: 'l2', created_at: '2026-11-20T07:00:00Z' }),
    ];
    const all = buildOverview({ now, items, lists: LISTS });
    const keys = (g: ReturnType<typeof arrangeOverview>) => g.flatMap(x => x.rows.map(r => r.key));
    expect(arrangeOverview(all, LISTS, '2026-11-27', { groupByList: true, onlyWithTask: false })).toEqual(all);
    const withTask = arrangeOverview(all, LISTS, '2026-11-27', { groupByList: true, onlyWithTask: true });
    expect(keys(withTask).sort()).toEqual(['card:1', 'plan:a', 'plan:b']);
    expect(withTask.map(g => g.label)).toEqual(['Acme Corp', 'Internal', 'Not in the plan'].filter(l => withTask.some(g => g.label === l)));
    const flat = arrangeOverview(all, LISTS, '2026-11-27', { groupByList: false, onlyWithTask: false });
    expect(flat).toHaveLength(1);
    expect(keys(flat)).toEqual(['card:2', 'plan:a', 'card:1', 'plan:c', 'plan:b']); // 27 Nov late, 27 Nov (local day), 25 Nov, 20 Nov, 1 Nov
    expect(arrangeOverview([], LISTS, '2026-11-27', { groupByList: false, onlyWithTask: true })).toEqual([]);
  });
});
