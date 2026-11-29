import { describe, expect, it } from 'vitest';
import { buildLater, laterCount, laterRows, sleepingCards, wakesText } from './laterLogic';
import { card, nowOf } from './testData';
import type { ListItem, TaskList } from '../../../types';

const item = (id: string, column: ListItem['column'], order: number, extra: Partial<ListItem> = {}): ListItem => ({
  id, list_id: 'l1', title: `Item ${id}`, task_id: null, column, order, completed: 0, archived: 0, completed_at: null, description: null, subtasks: '[]', billable: 1, created_at: '2026-11-20T07:00:00Z', today_since: null, ...extra,
});
const LISTS = [{ id: 'l1', name: 'Acme Corp' }, { id: 'l2', name: 'Internal' }] as TaskList[];
const deferred = (id: number, itemId: string, column: 'today' | 'this_week' | 'backlog') =>
  card(id, { state: 'snoozed', snooze_until: '', plan: { item_id: itemId, column, title: 'x', task_id: null } });

describe('laterLogic', () => {
  it('Later = open items of This week and Backlog plus the cards that sleep until a day; the number is the row count', () => {
    const now = nowOf([], { later: [deferred(1, 'a', 'this_week'), card(2, { state: 'snoozed', snooze_until: '2026-12-01' })] });
    const items = [
      item('a', 'this_week', 1), item('b', 'this_week', 0), item('c', 'backlog', 0), item('d', 'backlog', 1, { completed: 1 }),
      item('e', 'today', 0), item('f', 'backlog', 2, { archived: 1 }), item('g', 'backlog', 3, { list_id: 'gone' }),
    ];
    const groups = buildLater({ now, items, lists: LISTS });
    expect(groups.map(g => [g.label, g.rows.length])).toEqual([['This week', 2], ['Backlog', 1], ['Sleeping', 1]]);
    expect(laterCount(groups)).toBe(4); // 2 + 1 open items and 1 sleeping card
    expect(laterRows(groups).map(r => r.key)).toEqual(['plan:b', 'plan:a', 'plan:c', 'card:2']); // plan order inside a column
  });

  it('a deferred card is in Later once: as its plan item, tagged with the card', () => {
    const now = nowOf([], { later: [deferred(1, 'a', 'this_week')] });
    const groups = buildLater({ now, items: [item('a', 'this_week', 0)], lists: LISTS });
    const keys = laterRows(groups).map(r => r.key);
    expect(keys).toEqual(['plan:a']);
    const row = laterRows(groups)[0];
    expect(row.kind === 'plan' && row.card?.id).toBe(1);
  });

  it('a deferred card whose item is not in the open items adds no second row', () => {
    const now = nowOf([], { later: [deferred(1, 'gone', 'backlog')] });
    expect(laterCount(buildLater({ now, items: [item('a', 'backlog', 0)], lists: LISTS }))).toBe(1);
  });

  it('sleeping cards come from `later` or, in older data, from the cards list; each once, soonest first', () => {
    const asleep = card(3, { state: 'snoozed', snooze_until: '2026-12-03' });
    const now = nowOf([asleep, card(4)], { later: [card(5, { state: 'snoozed', snooze_until: '2026-12-01' }), asleep] });
    expect(sleepingCards(now).map(c => c.id)).toEqual([5, 3]);
    const rows = laterRows(buildLater({ now, items: [], lists: [] }));
    expect(rows.map(r => r.key)).toEqual(['card:5', 'card:3']);
  });

  it('says tomorrow, a weekday, or the date', () => {
    expect(wakesText('2026-11-28', '2026-11-27')).toBe('tomorrow');
    expect(wakesText('2026-12-01', '2026-11-27')).toBe('Tue');
    expect(wakesText('2026-12-20', '2026-11-27')).toBe('20 Dec');
  });

  it('is empty without data', () => {
    expect(buildLater({ now: null, items: [], lists: [] })).toEqual([]);
  });
});
