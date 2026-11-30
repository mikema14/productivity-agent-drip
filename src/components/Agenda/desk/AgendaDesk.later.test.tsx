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
import type { AgendaCard, LaunchPreview } from './agendaApi';
import type { ListItem, TaskList } from '../../../types';

type Post = { path: string; body: Record<string, unknown> };

const item = (id: string, title: string, task: string | null, column: ListItem['column'], order: number, extra: Partial<ListItem> = {}): ListItem => ({
  id, list_id: 'l1', title, task_id: task, column, order, completed: 0, archived: 0, completed_at: null, description: null, subtasks: '[]', billable: 1, created_at: '2026-11-20T07:00:00Z', today_since: null, ...extra,
});
const LISTS = [{ id: 'l1', name: 'Acme Corp', color: '#fff', icon_path: null, task_id: null, order: 0, archived: 0, billable: 1, created_at: '' }] as unknown as TaskList[];
const ITEMS = [
  item('i1', 'Pricing update', '990010', 'this_week', 0),
  item('i2', 'Weekly summary', null, 'this_week', 1),
  item('i3', 'Backlog thing', null, 'backlog', 0),
  item('i4', 'Today thing', null, 'today', 0),
  item('i5', 'Finished backlog thing', null, 'backlog', 1, { completed: 1 }),
];
const DEFERRED = card(9303, { title: 'Pricing update (deferred)', state: 'snoozed', task_id: 990010, snooze_until: '', plan: { item_id: 'i1', column: 'this_week', title: 'Pricing update', task_id: 990010 } });
const SLEEPING = card(9304, { title: 'Check the invoice export', state: 'snoozed', task_id: 990005, snooze_until: '2026-12-01', folder_label: 'Acme Corp' });
const WAITING = card(9301, { title: 'Plain question from Petr' });

function server() {
  const posts: Post[] = [];
  const hidden = new Set<number>();
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') {
      if (path !== '/api/now') return { status: 200, data: { ok: true, rules: [] } };
      const later = [DEFERRED, SLEEPING].filter(c => !hidden.has(c.id)) as AgendaCard[];
      return { status: 200, data: nowOf([WAITING], { later }) };
    }
    if (path === '/api/click' && body?.what === 'open:drip') return { status: 200, data: { ok: true } };
    posts.push({ path, body: body ?? {} });
    if (path === '/api/preview') {
      const p: LaunchPreview = { ok: true, id: Number(body?.id), alt: false, text: 'Prompt of the card', rules: 'Drip rules text', label: 'double check', skill: '/double-check', folder: '/fx/Acme', folder_label: 'Acme', folders: [{ path: '/fx/Acme', label: 'Acme' }], tools: { deny: [], verbs: [], allow_back: [], bash: 'sandbox', files: 'project folder only' } };
      return { status: 200, data: p };
    }
    if (path === '/api/act' && body?.action === 'dismiss') hidden.add(Number(body.id));
    if (path === '/api/act' && body?.action === 'restore') hidden.delete(Number(body.id));
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { posts, clicks: () => posts.filter(p => p.path === '/api/click').map(p => p.body), others: () => posts.filter(p => p.path !== '/api/click') };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const lists = () => window.listsAPI as unknown as Record<string, ReturnType<typeof vi.fn>>;
const nav = () => within(screen.getByRole('navigation', { name: 'Primary' }));
const detail = () => screen.getByRole('region', { name: 'Detail' });
const rowsOf = (group: string) => within(screen.getByRole('group', { name: group })).getAllByRole('option');
const buttonNames = () => within(detail()).getAllByRole('button').map(b => b.textContent?.trim()).filter(t => !/^(↑|↓|‹)/.test(t ?? ''));

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, todayKey: null, open: false, view: 'later', search: '' });
  useListsStore.setState({ items: [], lists: [] });
  useDayStore.setState({ date: '', proposals: [], focusMinutes: 0, planLoaded: false });
  resetTimer();
  clearFocusRecord();
  lists().getAllListItems.mockImplementation(async () => ITEMS);
  lists().getLists.mockImplementation(async () => LISTS);
  lists().updateListItem.mockClear();
});
afterEach(() => { useAgendaStore.getState().stopPolling(); clearFocusRecord(); resetTimer(); });

async function open() {
  const user = userEvent.setup();
  const srv = server();
  renderDesk(<AgendaDesk />);
  await screen.findByRole('group', { name: 'This week' });
  await settle();
  return { user, srv };
}

describe('AgendaDesk: Later (C10)', () => {
  it('lists This week, Backlog and Sleeping; the sidebar number, the header and the rows are the same count: open items of This week and Backlog plus cards asleep until a day', async () => {
    await open();
    expect([rowsOf('This week').length, rowsOf('Backlog').length, rowsOf('Sleeping').length]).toEqual([2, 1, 1]);
    expect(screen.getByTestId('later-count')).toHaveTextContent('4');
    expect(nav().getByRole('button', { name: /^Later/ })).toHaveTextContent('4');
    expect(screen.queryByText('Today thing')).toBeNull(); // Today's own
    expect(screen.queryByText('Finished backlog thing')).toBeNull(); // done
  });

  it('a deferred card is in Later once, as its plan item, tagged from card; a sleeping card says when it wakes', async () => {
    await open();
    const box = screen.getByRole('listbox', { name: 'Later rows' });
    expect(within(box).getAllByText('Pricing update')).toHaveLength(1);
    expect(within(box).queryByText('Pricing update (deferred)')).toBeNull();
    expect(within(rowsOf('This week')[0]).getByText('from card')).toBeInTheDocument();
    expect(within(rowsOf('Sleeping')[0]).getByText(/^wakes /)).toBeInTheDocument();
  });

  it('the detail of a deferred card has Move to Today, Run a step, Focus and Drop (and Done, Move to Backlog)', async () => {
    await open();
    expect(buttonNames()).toEqual(['Focus', 'Run a step', 'Session', 'Done', 'Move to Today', 'Move to Backlog', 'Drop']);
    expect(within(detail()).getByText(/This week · from card/)).toBeInTheDocument();
  });

  it('a plain item has no Run a step and no Drop; its moves are the other two columns', async () => {
    const { user } = await open();
    await user.click(within(screen.getByRole('group', { name: 'Backlog' })).getByText('Backlog thing'));
    expect(buttonNames()).toEqual(['Focus', 'Session', 'Done', 'Move to Today', 'Move to This week']);
  });

  it('Move to Today makes the same listsStore call as Plan\'s board move, with one click line', async () => {
    const { user, srv } = await open();
    await user.click(within(screen.getByRole('group', { name: 'This week' })).getByText('Weekly summary'));
    const spy = vi.spyOn(useListsStore.getState(), 'moveItem');
    await user.click(within(detail()).getByRole('button', { name: 'Move to Today' }));
    await waitFor(() => expect(lists().updateListItem).toHaveBeenCalledWith('i2', { column: 'today', order: 1 }));
    expect(spy).toHaveBeenCalledWith('i2', 'today', 1); // the end of the Today column (one open item there)
    expect(srv.clicks()).toEqual([{ id: null, what: 'Move to Today' }]);
    await settle();
    expect(within(screen.getByRole('listbox', { name: 'Later rows' })).queryByText('Weekly summary')).toBeNull(); // it left Later
  });

  it('Run a step opens the card\'s launch panel (one click line named like Run step, then the preview)', async () => {
    const { user, srv } = await open();
    await user.click(within(detail()).getByRole('button', { name: 'Run a step' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByLabelText(/Session prompt/)).toHaveValue('Prompt of the card');
    expect(srv.clicks()).toEqual([{ id: 9303, what: 'Run step' }]);
    expect(srv.others()).toEqual([{ path: '/api/preview', body: { id: 9303, alt: false } }]);
  });

  it('Focus on a deferred card goes through the card: one click line with its id, the timer on its task', async () => {
    const { user, srv } = await open();
    await user.click(within(detail()).getByRole('button', { name: 'Focus' }));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    expect(useTimerStore.getState().currentTaskId).toBe('990010');
    expect(srv.clicks()).toEqual([{ id: 9303, what: 'Focus' }]);
  });

  it('Drop dismisses the card and takes its item out of the plan; Undo brings both back', async () => {
    const { user, srv } = await open();
    await user.click(within(detail()).getByRole('button', { name: 'Drop' }));
    await waitFor(() => expect(lists().updateListItem).toHaveBeenCalledWith('i1', { archived: 1 }));
    expect(srv.clicks()).toEqual([{ id: 9303, what: 'Drop' }]);
    expect(srv.others()).toEqual([{ path: '/api/act', body: { id: 9303, action: 'dismiss' } }]);
    await settle();
    expect(within(screen.getByRole('listbox', { name: 'Later rows' })).queryByText('Pricing update')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Dropped');

    await user.click(within(screen.getByRole('status')).getByRole('button', { name: /Undo/ }));
    await waitFor(() => expect(lists().updateListItem).toHaveBeenCalledWith('i1', { archived: 0 }));
    expect(srv.others().map(p => p.body)).toEqual([{ id: 9303, action: 'dismiss' }, { id: 9303, action: 'restore' }]);
  });

  it('a card that sleeps until a day has Move to Today (Later to Today), Run a step, Focus and Drop (card only)', async () => {
    const { user, srv } = await open();
    await user.click(within(screen.getByRole('group', { name: 'Sleeping' })).getByText('Check the invoice export'));
    expect(buttonNames()).toEqual(['Focus', 'Move to Today', 'Run a step', 'Drop']);
    expect(within(detail()).getByText(/Sleeping until/)).toBeInTheDocument();
    await user.click(within(detail()).getByRole('button', { name: 'Move to Today' }));
    await waitFor(() => expect(srv.others()).toEqual([{ path: '/api/act', body: { id: 9304, action: 'later', to: 'today' } }]));
    expect(srv.clicks()).toEqual([{ id: 9304, what: 'Later' }]);
    await user.click(within(screen.getByRole('group', { name: 'Sleeping' })).getByText('Check the invoice export'));
    await user.click(within(detail()).getByRole('button', { name: 'Drop' }));
    await waitFor(() => expect(srv.others().map(p => p.body)).toContainEqual({ id: 9304, action: 'dismiss' }));
    expect(lists().updateListItem).not.toHaveBeenCalled(); // no item to take out
  });

  it('J and K walk every row of Later across the groups; the first row is selected at once', async () => {
    const { user } = await open();
    const all = [...document.querySelectorAll('[role="option"]')];
    expect(all).toHaveLength(4);
    expect(all[0]).toHaveAttribute('aria-selected', 'true');
    for (let i = 1; i < 4; i++) { await user.keyboard('j'); expect(all[i]).toHaveAttribute('aria-selected', 'true'); }
    await user.keyboard('j');
    expect(all[3]).toHaveAttribute('aria-selected', 'true');
  });

  it('says what is empty', async () => {
    lists().getAllListItems.mockImplementation(async () => []);
    window.agendaAPI = { ...window.agendaAPI!, request: vi.fn(async (m: string, p: string) => ({ status: 200, data: m === 'GET' && p === '/api/now' ? nowOf([]) : { ok: true, rules: [] } })) as never };
    renderDesk(<AgendaDesk />);
    expect(await screen.findByText('Nothing put off')).toBeInTheDocument();
  });
});
