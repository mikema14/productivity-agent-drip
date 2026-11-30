import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { useDayStore } from './useTodayData';
import { card, nowOf } from './testData';
import { clearFocusRecord } from './focusLink';
import { resetTimer } from '../../../test/timerState';
import { useTimerStore } from '../../../stores/timerStore';
import { useListsStore } from '../../../stores/listsStore';
import { getCurrentDate } from '../../../utils/time';
import type { AgendaCard } from './agendaApi';
import type { ListItem, TaskList } from '../../../types';

const TODAY = getCurrentDate();
const item = (id: string, title: string, task: string | null, column: ListItem['column'], list = 'l1', extra: Partial<ListItem> = {}): ListItem => ({
  id, list_id: list, title, task_id: task, column, order: 0, completed: 0, archived: 0, completed_at: null, description: null, subtasks: '[]', billable: 1, created_at: '2026-11-20T07:00:00Z', today_since: column === 'today' ? TODAY : null, ...extra,
});
const LISTS = [
  { id: 'l1', name: 'Acme Corp', color: '#3b82f6', icon_path: null, task_id: null, order: 0, archived: 0, billable: 1, created_at: '' },
  { id: 'l2', name: 'Internal', color: '#10b981', icon_path: null, task_id: null, order: 1, archived: 0, billable: 0, created_at: '' },
] as unknown as TaskList[];
const ITEMS = [
  item('i1', 'Pricing update', '990010', 'this_week'),     // a deferred card is joined to it
  item('i2', 'Export question', '704221', 'today'),         // a waiting card is joined to it
  item('i3', 'Update the catalogue', null, 'backlog', 'l2'),
  item('i4', 'Finished thing', null, 'this_week', 'l2', { completed: 1 }),
];
const WAITING_PLAIN = card(9301, { title: 'Question from Petr', folder_label: 'Internal' });
const WAITING_JOINED = card(9302, { title: 'Client export question (card)', task_id: 704221, client: true, plan: { item_id: 'i2', column: 'today', title: 'Export question', task_id: 704221 } });
const DEFERRED = card(9303, { title: 'Pricing update (deferred)', state: 'snoozed', task_id: 990010, snooze_until: '', plan: { item_id: 'i1', column: 'this_week', title: 'Pricing update', task_id: 990010 } });
const SLEEPING = card(9304, { title: 'Check the invoice export', state: 'snoozed', task_id: 990005, snooze_until: '2026-12-01', folder_label: 'Acme Corp' });

function server() {
  const request = vi.fn(async (method: string, path: string) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? nowOf([WAITING_PLAIN, WAITING_JOINED], { later: [DEFERRED, SLEEPING] as AgendaCard[] }) : { ok: true, rules: [] } };
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const lists = () => window.listsAPI as unknown as Record<string, ReturnType<typeof vi.fn>>;
const nav = () => within(screen.getByRole('navigation', { name: 'Primary' }));
const detail = () => screen.getByRole('region', { name: 'Detail' });

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, todayKey: null, open: false, view: 'overview', search: '' });
  useListsStore.setState({ items: [], lists: [] });
  useDayStore.setState({ date: '', proposals: [], focusMinutes: 0, planLoaded: false });
  resetTimer();
  clearFocusRecord();
  lists().getAllListItems.mockImplementation(async () => ITEMS);
  lists().getLists.mockImplementation(async () => LISTS);
  lists().updateListItem.mockClear();
  (window.logAPI as unknown as Record<string, ReturnType<typeof vi.fn>>).getTaskMinutesByRange.mockImplementation(async () => ({ 990010: 75, 704221: 30 }));
});
afterEach(() => { useAgendaStore.getState().stopPolling(); clearFocusRecord(); resetTimer(); });

async function open(props: { onNavigate?: () => void; onCreateList?: () => void } = {}) {
  const user = userEvent.setup();
  server();
  renderDesk(<AgendaDesk {...props} />);
  await screen.findByTestId('plan-subheader');
  await settle();
  return { user };
}

describe('AgendaDesk: Overview is the board only (batch 1, decision 8)', () => {
  it('opens straight on today\'s Plan board with its lists and the stats row; there is no List | Board switch; Start on goes to Now', async () => {
    const onNavigate = vi.fn();
    const { user } = await open({ onNavigate });
    expect(screen.queryByRole('button', { name: 'List' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Board' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Overview as' })).toBeNull();
    for (const name of ['Today', 'This week', 'Backlog']) expect(screen.getByRole('region', { name })).toBeInTheDocument();
    expect(screen.getByText('Lists')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Add a task' }).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('plan-header')).toBeNull(); // the Overview's header stands for Plan's
    expect(screen.getByTestId('overview-logged')).toHaveTextContent('1 h 45 m');
    expect(screen.getByTestId('overview-stats')).toHaveTextContent('tracked this week');
    // the sidebar number is the count of everything open, as the header says
    expect(nav().getByRole('button', { name: /^Overview/ })).toHaveTextContent(screen.getByTestId('overview-count').textContent ?? '');
    await user.click(screen.getByRole('button', { name: 'Start on 704221' }));
    expect(useTimerStore.getState().pendingSelection).toMatchObject({ taskId: '704221' });
    expect(onNavigate).toHaveBeenCalledWith('timer');
  });

  it('the board\'s lists panel switches to one list and back, and its "+" opens the new-list window of the app', async () => {
    const onCreateList = vi.fn();
    const { user } = await open({ onCreateList });
    await user.click(within(await screen.findByRole('complementary', { name: 'Lists' })).getByRole('button', { name: 'Acme Corp' }));
    expect(useListsStore.getState().selectedListId).toBe('l1');
    expect(screen.getByRole('button', { name: 'Archive list' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /All tasks/ }));
    expect(screen.queryByRole('button', { name: 'Archive list' })).toBeNull();
    await user.click(screen.getByTitle('Create list'));
    expect(onCreateList).toHaveBeenCalledTimes(1);
  });

  it('moving an item on the board and in Later is the same listsStore call: the end of the target column', async () => {
    const { user } = await open();
    // Later: Move to Today for the backlog item (one open item is in Today already)
    await user.click(nav().getByRole('button', { name: /^Later/ }));
    await user.click(await within(await screen.findByRole('group', { name: 'Backlog' })).findByText('Update the catalogue'));
    await user.click(within(detail()).getByRole('button', { name: 'Move to Today' }));
    await waitFor(() => expect(lists().updateListItem).toHaveBeenCalledTimes(1));
    const fromLater = lists().updateListItem.mock.calls[0];
    // the same item on the board, after it was put back in Backlog
    lists().updateListItem.mockClear();
    useListsStore.setState({ items: ITEMS });
    await user.click(nav().getByRole('button', { name: /^Overview/ }));
    const cardEl = (await screen.findByText('Update the catalogue')).closest('[data-testid="plan-card"]') as HTMLElement;
    await user.click(within(cardEl).getByRole('button', { name: 'Move to Today' }));
    await waitFor(() => expect(lists().updateListItem).toHaveBeenCalledTimes(1));
    expect(lists().updateListItem.mock.calls[0]).toEqual(fromLater);
    expect(fromLater).toEqual(['i3', { column: 'today', order: 1 }]);
  });
});
