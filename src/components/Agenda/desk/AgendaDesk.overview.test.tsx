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
const rows = () => within(screen.getByRole('listbox', { name: 'Overview rows' })).getAllByRole('option');
const rowOf = (text: string) => rows().find(r => r.textContent?.includes(text)) as HTMLElement;

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, todayKey: null, open: false, view: 'overview', search: '', overviewMode: 'list', overviewCollapsed: [], overviewGroupByList: true, overviewOnlyWithTask: false });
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
  await screen.findByRole('group', { name: 'Acme Corp' });
  await settle();
  return { user };
}

describe('AgendaDesk: Overview (C10)', () => {
  it('every open thing is in it once; the sidebar number, the header and the rows are the same count', async () => {
    await open();
    // 3 open plan items + a plain waiting card + a card asleep until a day = 5; the joined cards stand for their items
    expect(rows()).toHaveLength(5);
    expect(screen.getByTestId('overview-count')).toHaveTextContent('5');
    expect(nav().getByRole('button', { name: /^Overview/ })).toHaveTextContent('5');
    const text = within(screen.getByRole('listbox', { name: 'Overview rows' }));
    expect(text.getAllByText('Pricing update')).toHaveLength(1);
    expect(text.queryByText('Pricing update (deferred)')).toBeNull();
    expect(text.getAllByText(/Client export question|Export question/)).toHaveLength(1); // the waiting card stands for its item
    expect(text.queryByText('Finished thing')).toBeNull();
    expect(screen.getByTestId('overview-stats')).toHaveTextContent('2 waiting on you · 2 lists');
  });

  it('groups by list with the open count and the time this week; the row has the task number, where it is, the time and the last move', async () => {
    await open();
    expect([...document.querySelectorAll('.ad-ovgh')].map(b => b.textContent)).toEqual([
      'Acme Corp3 open · 1 h 45 m this week', 'Internal2 open',
    ]);
    const pricing = rowOf('Pricing update');
    expect(within(pricing).getByText('990010')).toHaveAttribute('data-task-id', '990010');
    expect(pricing).toHaveTextContent('This week · from card');
    expect(pricing).toHaveTextContent('1 h 15 m');
    expect(pricing).toHaveTextContent('20 Nov');
    const waiting = rowOf('Client export question');
    expect(waiting).toHaveTextContent('704221');
    expect(waiting).toHaveTextContent('Waiting on you');
    expect(rowOf('Check the invoice export')).toHaveTextContent(/Sleeping · wakes /);
    expect(within(rowOf('Update the catalogue')).getByLabelText('No task')).toBeInTheDocument();
  });

  it('a click opens the detail with the same actions as elsewhere: a waiting card has its card buttons, a plan item its plan buttons, a put-off card Run a step and Drop', async () => {
    const { user } = await open();
    await user.click(rowOf('Question from Petr'));
    expect(within(detail()).getByRole('button', { name: 'More' })).toBeInTheDocument();
    expect(within(detail()).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(within(detail()).queryByRole('button', { name: 'Not for me' })).toBeNull();
    await user.click(rowOf('Update the catalogue'));
    expect(within(detail()).getAllByRole('button').map(b => b.textContent?.trim()).filter(t => !/^(↑|↓|‹)/.test(t ?? ''))).toEqual(['Focus', 'Session', 'Done', 'Move to Today', 'Move to This week']);
    await user.click(rowOf('Pricing update'));
    const names = within(detail()).getAllByRole('button').map(b => b.textContent?.trim());
    expect(names).toEqual(expect.arrayContaining(['Focus', 'Run a step', 'Move to Today', 'Drop']));
  });

  it('groups fold and unfold, the number stays, and the folded state survives switching to another view and back', async () => {
    const { user } = await open();
    const head = () => screen.getByRole('button', { name: /^Acme Corp/ });
    expect(head()).toHaveAttribute('aria-expanded', 'true');
    await user.click(head());
    expect(head()).toHaveAttribute('aria-expanded', 'false');
    expect(rows()).toHaveLength(2); // only Internal's rows are left on screen
    expect(screen.getByTestId('overview-count')).toHaveTextContent('5'); // everything is still counted
    await user.click(nav().getByRole('button', { name: /^Later/ }));
    await screen.findByRole('listbox', { name: 'Later rows' });
    await user.click(nav().getByRole('button', { name: /^Overview/ }));
    await screen.findByRole('listbox', { name: 'Overview rows' });
    expect(screen.getByRole('button', { name: /^Acme Corp/ })).toHaveAttribute('aria-expanded', 'false');
    expect(rows()).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: /^Acme Corp/ }));
    expect(rows()).toHaveLength(5);
  });

  it('J and K walk the rows that are on screen and skip a folded group', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: /^Acme Corp/ }));
    const on = rows();
    expect(on).toHaveLength(2);
    await user.keyboard('j');
    expect(document.querySelector('[role="option"][aria-selected="true"]')).toBe(on[1]);
  });

  it('Board shows today\'s Plan board with its lists; List brings the list back; Plan\'s Start on and Add a task stay on the board', async () => {
    const onNavigate = vi.fn();
    const { user } = await open({ onNavigate });
    await user.click(screen.getByRole('button', { name: 'Board' }));
    expect(screen.getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByTestId('plan-subheader')).toBeInTheDocument();
    for (const name of ['Today', 'This week', 'Backlog']) expect(screen.getByRole('region', { name })).toBeInTheDocument();
    expect(screen.getByText('Lists')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Add a task' }).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('plan-header')).toBeNull(); // the Overview's header stands for Plan's

    // Start on <id> only preselects the task in Now and goes there
    await user.click(screen.getByRole('button', { name: 'Start on 704221' }));
    expect(useTimerStore.getState().pendingSelection).toMatchObject({ taskId: '704221' });
    expect(onNavigate).toHaveBeenCalledWith('timer');

    await user.click(screen.getByRole('button', { name: 'List' }));
    expect(await screen.findByRole('listbox', { name: 'Overview rows' })).toBeInTheDocument();
  });

  it('the board\'s lists panel switches to one list and back, and its "+" opens the new-list window of the app', async () => {
    const onCreateList = vi.fn();
    const { user } = await open({ onCreateList });
    await user.click(screen.getByRole('button', { name: 'Board' }));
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
    await user.click(await screen.findByRole('button', { name: 'Board' }));
    const cardEl = (await screen.findByText('Update the catalogue')).closest('[data-testid="plan-card"]') as HTMLElement;
    await user.click(within(cardEl).getByRole('button', { name: 'Move to Today' }));
    await waitFor(() => expect(lists().updateListItem).toHaveBeenCalledTimes(1));
    expect(lists().updateListItem.mock.calls[0]).toEqual(fromLater);
    expect(fromLater).toEqual(['i3', { column: 'today', order: 1 }]);
  });

  it('the stats row has Logged this week (the week\'s minutes of all tasks) and the column says This week; an item known only by its creation date says added', async () => {
    await open();
    expect(screen.getByTestId('overview-logged')).toHaveTextContent('1 h 45 m');
    expect(screen.getByTestId('overview-stats')).toHaveTextContent('tracked this week');
    expect(screen.getByRole('listbox', { name: 'Overview rows' })).toHaveTextContent('This week');
    expect(screen.queryByText('Time so far')).toBeNull();
    expect(rowOf('Pricing update')).toHaveTextContent('added 20 Nov');
    expect(rowOf('Client export question')).not.toHaveTextContent('added');
  });

  it('Only with task id keeps the rows with a task number, the numbers stay, and it survives switching views', async () => {
    const { user } = await open();
    const btn = () => screen.getByRole('button', { name: 'Only with task id' });
    expect(btn()).toHaveAttribute('aria-pressed', 'false');
    await user.click(btn());
    expect(btn()).toHaveAttribute('aria-pressed', 'true');
    expect(rows().every(r => !r.querySelector('[aria-label="No task"]'))).toBe(true);
    expect(rows()).toHaveLength(3); // Pricing update, the joined export card, the invoice export card
    expect(screen.getByTestId('overview-count')).toHaveTextContent('5');
    await user.click(nav().getByRole('button', { name: /^Later/ }));
    await screen.findByRole('listbox', { name: 'Later rows' });
    await user.click(nav().getByRole('button', { name: /^Overview/ }));
    await screen.findByRole('listbox', { name: 'Overview rows' });
    expect(btn()).toHaveAttribute('aria-pressed', 'true');
    expect(rows()).toHaveLength(3);
    await user.click(btn());
    expect(rows()).toHaveLength(5);
  });

  it('Group by list is on by default; off gives one flat list with no group headers, latest move first, and it survives switching views', async () => {
    const { user } = await open();
    const btn = () => screen.getByRole('button', { name: 'Group by list' });
    expect(btn()).toHaveAttribute('aria-pressed', 'true');
    await user.click(btn());
    expect(btn()).toHaveAttribute('aria-pressed', 'false');
    expect(document.querySelectorAll('.ad-ovgh')).toHaveLength(0);
    expect(rows()).toHaveLength(5);
    // the cards moved today or an hour ago come before the items added on 20 Nov
    const order = rows().map(r => r.querySelector('.t')?.textContent);
    expect(order.indexOf('Pricing update')).toBeGreaterThan(order.indexOf('Question from Petr'));
    await user.click(nav().getByRole('button', { name: /^Later/ }));
    await screen.findByRole('listbox', { name: 'Later rows' });
    await user.click(nav().getByRole('button', { name: /^Overview/ }));
    await screen.findByRole('listbox', { name: 'Overview rows' });
    expect(btn()).toHaveAttribute('aria-pressed', 'false');
    expect(rows()).toHaveLength(5);
  });
});
