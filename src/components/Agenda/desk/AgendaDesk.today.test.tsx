import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { useDayStore } from './useTodayData';
import { card, nowOf } from './testData';
import { clearFocusRecord } from './focusLink';
import { resetTimer, setTimer } from '../../../test/timerState';
import { useTimerStore } from '../../../stores/timerStore';
import { useListsStore } from '../../../stores/listsStore';
import { getCurrentDate } from '../../../utils/time';
import type { CalendarProposal, ListItem, TaskList } from '../../../types';

type Post = { path: string; body: Record<string, unknown> };

const TODAY = getCurrentDate();
const at = (h: number, m: number) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };
const meeting = (id: string, title: string, h: number, extra: Partial<CalendarProposal> = {}): CalendarProposal => ({
  id, event_uid: id, title, start_at: at(h, 0), end_at: at(h, 30), duration_minutes: 30, date: TODAY, accepted: 0, dismissed: 0, task_id: null, comment: null, logged: 0, ...extra,
});
const item = (id: string, title: string, task: string | null, column: ListItem['column'], order: number): ListItem => ({
  id, list_id: 'l1', title, task_id: task, column, order, completed: 0, archived: 0, completed_at: null, description: null, subtasks: '[]', billable: 1, created_at: at(7, 0), today_since: TODAY,
});

const LISTS = [{ id: 'l1', name: 'Acme Corp', color: '#fff', icon_path: null, task_id: null, order: 0, archived: 0, billable: 1, created_at: at(7, 0) }] as unknown as TaskList[];
// the server lists the plain card first: Today must still show the client card first
const CARDS = [
  card(9301, { title: 'Plain question from Petr', task_id: 704222 }),
  card(9302, { title: 'Client export question', client: true, task_id: 704221 }),
  card(9303, { title: 'Pricing update (deferred)', state: 'snoozed', task_id: 990010, plan: { item_id: 'i1', column: 'today', title: 'Pricing update', task_id: 990010 } }),
];
const ITEMS = [
  item('i1', 'Pricing update', '990010', 'today', 0),
  item('i2', 'Weekly summary', null, 'today', 1),
  item('i3', 'Later thing', null, 'this_week', 0),
  item('i4', 'Backlog thing', null, 'backlog', 0),
];
const MEETINGS = [meeting('m1', 'Daily huddle', 9), meeting('m2', 'EON sync', 14)];

function server() {
  const posts: Post[] = [];
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? nowOf(CARDS) : { ok: true, rules: [] } };
    if (path === '/api/click' && body?.what === 'open:drip') return { status: 200, data: { ok: true } };
    posts.push({ path, body: body ?? {} });
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { posts, clicks: () => posts.filter(p => p.path === '/api/click').map(p => p.body), others: () => posts.filter(p => p.path !== '/api/click') };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const lists = () => window.listsAPI as unknown as Record<string, ReturnType<typeof vi.fn>>;
const timer = () => window.timerAPI as unknown as Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, todayKey: null, open: false, view: 'today', search: '' });
  useListsStore.setState({ items: [], lists: [] });
  useDayStore.setState({ date: '', proposals: [], focusMinutes: 0 });
  resetTimer();
  clearFocusRecord();
  lists().getAllListItems.mockImplementation(async () => ITEMS);
  lists().getLists.mockImplementation(async () => LISTS);
  (window.logAPI as unknown as Record<string, ReturnType<typeof vi.fn>>).getCalendarProposals.mockImplementation(async () => MEETINGS);
  (window.logAPI as unknown as Record<string, ReturnType<typeof vi.fn>>).getSessions.mockImplementation(async () => [
    { id: 's1', start_at: at(8, 0), duration_minutes: 25, source: 'pomodoro' }, { id: 's2', start_at: at(8, 40), duration_minutes: 25, source: 'pomodoro' }, { id: 's3', start_at: at(9, 10), duration_minutes: 5, source: 'break' },
  ]);
});
afterEach(() => { useAgendaStore.getState().stopPolling(); clearFocusRecord(); resetTimer(); });

async function open(onReview?: () => void) {
  const user = userEvent.setup();
  const srv = server();
  renderDesk(<AgendaDesk onReview={onReview} />);
  await screen.findByRole('group', { name: 'Meetings' });
  await settle();
  return { user, srv };
}

const rowsOf = (group: string) => within(screen.getByRole('group', { name: group })).getAllByRole('option');
const selected = () => document.querySelector('[role="option"][aria-selected="true"]') as HTMLElement | null;
const detail = () => screen.getByRole('region', { name: 'Detail' });

describe('AgendaDesk: Today (C9)', () => {
  it('shows Meetings, Waiting on you, Planned for today in that order; the group numbers, the header and the sidebar number are the row counts', async () => {
    await open();
    const groups = screen.getAllByRole('group').map(g => g.getAttribute('aria-label'));
    expect(groups.filter(g => ['Meetings', 'Waiting on you', 'Planned for today'].includes(g ?? ''))).toEqual(['Meetings', 'Waiting on you', 'Planned for today']);
    expect([rowsOf('Meetings').length, rowsOf('Waiting on you').length, rowsOf('Planned for today').length]).toEqual([2, 2, 2]);
    const headers = [...document.querySelectorAll('.ad-gh .c')].map(e => e.textContent);
    expect(headers).toEqual(['2', '2', '2']);
    expect(screen.getByTestId('today-count')).toHaveTextContent('6');
    expect(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name: /^Today/ })).toHaveTextContent('2 waiting'); // the sidebar says how many cards wait on you
  });

  it('puts the client card before the plain one in Waiting on you, whatever order the server listed them', async () => {
    await open();
    const titles = rowsOf('Waiting on you').map(r => r.querySelector('.t')?.textContent);
    expect(titles).toEqual(['Client export question', 'Plain question from Petr']);
  });

  it('a card deferred to Today is in the list once (as its plan item, tagged from card)', async () => {
    await open();
    expect(within(screen.getByRole('listbox', { name: 'Today rows' })).getAllByText('Pricing update')).toHaveLength(1);
    expect(within(screen.getByRole('listbox', { name: 'Today rows' })).queryByText('Pricing update (deferred)')).toBeNull();
    expect(within(rowsOf('Planned for today')[0]).getByText('from card')).toBeInTheDocument();
  });

  it('the day room is the target minus meetings and focus done, printed as "free of 6 h"', async () => {
    await open();
    // 2 meetings of 30 min and 50 min of focus: 6 h - 110 min
    expect(screen.getByTestId('today-capacity')).toHaveTextContent('4 h 10 m free of 6 h');
  });

  it('J and K walk every row across the three groups and stop at both ends', async () => {
    const { user } = await open();
    const all = [...document.querySelectorAll('[role="option"]')];
    expect(all).toHaveLength(6);
    expect(selected()).toBe(all[0]);
    for (let i = 1; i < 6; i++) { await user.keyboard('j'); expect(selected()).toBe(all[i]); }
    await user.keyboard('j');
    expect(selected()).toBe(all[5]);
    await user.keyboard('k');
    expect(selected()).toBe(all[4]);
    for (let i = 0; i < 6; i++) await user.keyboard('k');
    expect(selected()).toBe(all[0]);
  });

  it('a meeting is read only: its detail has Open Review and nothing that writes, and Open Review sends one click line and opens Review', async () => {
    const onReview = vi.fn();
    const { user, srv } = await open(onReview);
    expect(selected()?.textContent).toContain('Daily huddle');
    const buttons = within(detail()).getAllByRole('button').map(b => b.getAttribute('aria-label') ?? b.textContent?.trim());
    expect(buttons.filter(b => !/^(Previous row|Next row|‹ Today)$/.test(b ?? ''))).toEqual(['Open Review']);
    await user.click(within(detail()).getByRole('button', { name: 'Open Review' }));
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(srv.clicks()).toEqual([{ id: null, what: 'Open Review' }]);
    expect(srv.others()).toHaveLength(0);
  });

  it('a plan item offers Focus, Move to This week, Move to Backlog and Done; the moves and Done call listsStore like Plan does, one click line each', async () => {
    const { user, srv } = await open();
    await user.click(within(screen.getByRole('group', { name: 'Planned for today' })).getByText('Weekly summary'));
    const d = within(detail());
    expect(d.getAllByRole('button').map(b => b.textContent?.trim()).filter(t => !/^(↑|↓|‹)/.test(t ?? ''))).toEqual(['Focus', 'Session', 'Done', 'Move to This week', 'Move to Backlog']);

    await user.click(d.getByRole('button', { name: 'Move to This week' }));
    await waitFor(() => expect(lists().updateListItem).toHaveBeenCalledWith('i2', { column: 'this_week', order: 1 }));
    await settle();
    expect(within(screen.getByRole('group', { name: 'Planned for today' })).queryByText('Weekly summary')).toBeNull(); // it left Today

    await user.click(within(screen.getByRole('group', { name: 'Planned for today' })).getByText('Pricing update'));
    await user.click(within(detail()).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(lists().updateListItem).toHaveBeenCalledWith('i1', { completed: 1 }));
    expect(srv.clicks()).toEqual([{ id: null, what: 'Move to This week' }, { id: 9303, what: 'Done' }]);
    expect(srv.others()).toHaveLength(0);
  });

  it('Focus on a plan item starts the timer on its task with the title as note; on a joined card it goes through the card (one click line, card id)', async () => {
    const { user, srv } = await open();
    await user.click(screen.getByText('Weekly summary')); // no card, no task
    await user.click(within(detail()).getByRole('button', { name: 'Focus' }));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    expect(useTimerStore.getState().intention).toBe('Weekly summary');
    expect(timer().startMainTimer).toHaveBeenCalledTimes(1);
    expect(srv.clicks()).toEqual([{ id: null, what: 'Focus' }]);
  });

  it('Focus on a plan item that a card is joined to goes through the card: one click line with the card id, the timer on its task', async () => {
    const { user, srv } = await open();
    await user.click(within(screen.getByRole('group', { name: 'Planned for today' })).getByText('Pricing update'));
    await user.click(within(detail()).getByRole('button', { name: 'Focus' }));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    expect(useTimerStore.getState().currentTaskId).toBe('990010');
    expect(srv.clicks()).toEqual([{ id: 9303, what: 'Focus' }]);
  });

  it('Focus is disabled with the reason while a break runs', async () => {
    setTimer({ status: 'break' });
    const { user } = await open();
    await user.click(screen.getByText('Weekly summary'));
    const btn = within(detail()).getByRole('button', { name: 'Focus' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', 'A break is running. Skip it in Now first.');
  });

  it('a focus on a task outside today is a row at the top of Planned for today: counted, reached by J, with the clock', async () => {
    setTimer({ status: 'focus', currentTaskId: '777', intention: 'Unplanned work', remainingSeconds: 600 });
    const { user } = await open();
    const rows = rowsOf('Planned for today');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Unplanned work');
    expect(within(rows[0]).getByTestId('focus-tag')).toHaveTextContent('Focusing 10:00');
    expect(screen.getByTestId('today-count')).toHaveTextContent('7');
    for (let i = 0; i < 4; i++) await user.keyboard('j');
    expect(selected()).toBe(rows[0]);
    expect(within(detail()).getByRole('heading', { name: 'Unplanned work' })).toBeInTheDocument();
  });

  it('a running session already takes its minutes off the free time (10 of 25 min done = 10 min less)', async () => {
    setTimer({ status: 'focus', currentTaskId: '990010', totalDuration: 1500, remainingSeconds: 900 });
    await open();
    expect(screen.getByTestId('today-capacity')).toHaveTextContent('4 h free of 6 h'); // 4 h 10 m - 10 m
  });

  it('a focus on an unplanned task with no note is named after the task, not "Focus session"', async () => {
    (window.logAPI as unknown as Record<string, ReturnType<typeof vi.fn>>).getCachedTask.mockImplementation(async (id: string) => (id === '777' ? { task_id: '777', title: 'Export of orders', project_id: 1, project_name: 'Acme', last_seen_at: '' } : null));
    setTimer({ status: 'focus', currentTaskId: '777', intention: '', remainingSeconds: 600 });
    await open();
    await waitFor(() => expect(rowsOf('Planned for today')[0]).toHaveTextContent('Export of orders'));
    expect(rowsOf('Planned for today')[0]).not.toHaveTextContent('Focus session');
  });

  it('a paused focus on a card task tags that card row and adds no row', async () => {
    setTimer({ status: 'focus', isPaused: true, currentTaskId: '704221', remainingSeconds: 300 });
    await open();
    expect(rowsOf('Planned for today')).toHaveLength(2);
    expect(within(rowsOf('Waiting on you')[0]).getByTestId('focus-tag')).toHaveTextContent('Paused 05:00');
    expect(screen.getByTestId('today-count')).toHaveTextContent('6');
  });

  it('the plan row of the task the timer focuses on shows the running clock', async () => {
    setTimer({ status: 'focus', currentTaskId: '990010', remainingSeconds: 1471 });
    await open();
    expect(within(rowsOf('Planned for today')[0]).getByTestId('focus-tag')).toHaveTextContent('Focusing 24:31');
  });
});
