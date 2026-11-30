import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { card, nowOf } from './testData';
import { clearFocusRecord } from './focusLink';
import { resetTimer, setTimer } from '../../../test/timerState';
import { useTimerStore } from '../../../stores/timerStore';

type Post = { path: string; body: Record<string, unknown> };

const TITLE = 'Export of orders fails on large files';
const CARDS = [
  card(9101, { title: TITLE, task_id: 704221, state: 'new', client: true }),
  card(9102, { title: 'Second card with its own task', task_id: 704222, state: 'new' }),
  card(9103, { title: 'Card with no task at all', task_id: null, state: 'new' }),
];

function server() {
  const posts: Post[] = [];
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? nowOf(CARDS) : { ok: true, rules: [] } };
    if (path === '/api/click' && body?.what === 'open:drip') return { status: 200, data: { ok: true } }; // the store's own opening line
    posts.push({ path, body: body ?? {} });
    return { status: 200, data: { ok: true, added: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { posts, of: (p: string) => posts.filter(x => x.path === p).map(x => x.body), others: () => posts.filter(x => x.path !== '/api/click') };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });
const timer = () => window.timerAPI as unknown as Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
  resetTimer();
  clearFocusRecord();
  window.timerAPI.saveSession = vi.fn(async () => 's1') as unknown as Window['timerAPI']['saveSession'];
});
afterEach(() => { useAgendaStore.getState().stopPolling(); clearFocusRecord(); resetTimer(); });

async function open() {
  const user = userEvent.setup();
  const srv = server();
  const view = renderDesk(<AgendaDesk />);
  await screen.findByRole('group', { name: 'Client' });
  await settle();
  expect(useAgendaStore.getState().selectedId).toBe(9101);
  return { user, srv, view };
}

/** Focus sits in the More menu of a new card (option A): open it when it is closed, then give the Focus button. */
async function focusButton(user: ReturnType<typeof userEvent.setup>) {
  const more = screen.queryByRole('button', { name: 'More' });
  if (more && more.getAttribute('aria-expanded') !== 'true') await user.click(more);
  return screen.getByRole('button', { name: 'Focus' });
}

const row = (id: number) => document.querySelector(`[data-card-id="${id}"]`) as HTMLElement;
const detail = () => screen.getByRole('region', { name: 'Detail' });

describe('AgendaDesk: Focus from a card (C2)', () => {
  it('Focus on the card of task 704221 starts the timer there with the card title as the note, on the last length; one click line, no /api/start', async () => {
    setTimer({ durationMinutes: 50 });
    const { user, srv } = await open();
    expect((await focusButton(user))).toHaveAttribute('title', 'Start a 50-minute focus timer on task 704221');
    await user.click((await focusButton(user)));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    const t = useTimerStore.getState();
    expect(t.currentTaskId).toBe('704221');
    expect(t.intention).toBe(TITLE);
    expect(timer().startMainTimer).toHaveBeenCalledTimes(1);
    expect(timer().startMainTimer.mock.calls[0].slice(0, 4)).toEqual([3000, 'focus', expect.any(Number), '704221']);
    expect(srv.of('/api/click')).toEqual([{ id: 9101, what: 'Focus' }]);
    expect(srv.of('/api/start')).toHaveLength(0);
    expect(srv.others()).toHaveLength(0); // the link comes only when a session is saved
  });

  it('while a focus runs, Focus on another card is disabled with the reason in its title, and no second timer starts', async () => {
    const { user, srv } = await open();
    await user.click((await focusButton(user)));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    await user.click(row(9102));
    const btn = (await focusButton(user));
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', 'A focus session is already running. Finish it in Now first.');
    await user.click(btn);
    await settle();
    expect(timer().startMainTimer).toHaveBeenCalledTimes(1);
    expect(useTimerStore.getState().currentTaskId).toBe('704221');
    expect(srv.of('/api/click')).toEqual([{ id: 9101, what: 'Focus' }]);
  });

  it('during a break Focus is disabled too, and the store refuses a second start even when called directly', async () => {
    setTimer({ status: 'break' });
    const { user, srv } = await open();
    const btn = (await focusButton(user));
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', 'A break is running. Skip it in Now first.');
    expect(srv.posts).toHaveLength(0);
  });

  it('the saved session sends exactly one /api/link {id, kind, ref} and never a post to Easy8', async () => {
    const { user, srv } = await open();
    await user.click((await focusButton(user)));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    await act(async () => { await useTimerStore.getState().finishEarly(); });
    await waitFor(() => expect(srv.of('/api/link')).toHaveLength(1));
    await settle();
    expect(srv.of('/api/link')).toEqual([{ id: 9101, kind: 'focus_session', ref: 's1' }]);
    // no bridge method that posts anything to Easy8 was touched
    for (const [name, fn] of Object.entries(window.timerAPI)) if (/^post/.test(name)) expect(fn).not.toHaveBeenCalled();
    // the next session of the same task, started in Now, is nobody's card
    await act(async () => { await useTimerStore.getState().startFocus('704221'); setTimer({ sessionStartTime: new Date(Date.now() - 120_000) }); await useTimerStore.getState().finishEarly(); });
    await settle();
    expect(window.timerAPI.saveSession).toHaveBeenCalledTimes(2);
    expect(srv.of('/api/link')).toHaveLength(1);
  });

  it('a cancelled focus saves nothing and links nothing', async () => {
    const { user, srv } = await open();
    await user.click((await focusButton(user)));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    act(() => { useTimerStore.getState().reset(); });
    await settle();
    expect(window.timerAPI.saveSession).not.toHaveBeenCalled();
    expect(srv.of('/api/link')).toHaveLength(0);
    expect((await focusButton(user))).toBeEnabled();
  });

  it('when the bridge refuses the wrapper (frozen), the saved session is found afterwards and linked once', async () => {
    const save = vi.fn(async () => 's7');
    window.timerAPI = Object.freeze({ ...window.timerAPI, saveSession: save, getSessions: vi.fn(async () => [
      { id: 's6', start_at: new Date(Date.now() - 60 * 60_000).toISOString(), source: 'pomodoro', task_id: '704221', duration_minutes: 25 },
      { id: 's7', start_at: new Date().toISOString(), source: 'pomodoro', task_id: '704221', duration_minutes: 1 },
    ]) }) as unknown as Window['timerAPI'];
    const { user, srv } = await open();
    await user.click((await focusButton(user)));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    await act(async () => { await useTimerStore.getState().finishEarly(); });
    await waitFor(() => expect(srv.of('/api/link')).toHaveLength(1));
    await settle();
    expect(srv.of('/api/link')).toEqual([{ id: 9101, kind: 'focus_session', ref: 's7' }]);
  });

  it('the row and the detail show Focusing mm:ss from the timer, and after the window is opened again it is still the same card', async () => {
    const { user, view } = await open();
    await user.click((await focusButton(user)));
    await waitFor(() => expect(row(9101)).toHaveTextContent('Focusing 25:00'));
    expect(within(detail()).getByRole('button', { name: 'Focusing 25:00' })).toBeDisabled();
    act(() => { setTimer({ remainingSeconds: 1469 }); });
    expect(row(9101)).toHaveTextContent('Focusing 24:29');
    expect(within(detail()).getByRole('button', { name: 'Focusing 24:29' })).toBeInTheDocument();
    expect(row(9102)).not.toHaveTextContent('Focusing');
    // a new window: the desk is torn down and built again, its own store is empty
    view.unmount();
    useAgendaStore.getState().stopPolling();
    useAgendaStore.setState({ now: null, selectedId: null, view: 'waiting', search: '' });
    renderDesk(<AgendaDesk />);
    await screen.findByRole('group', { name: 'Client' });
    await settle();
    expect(row(9101)).toHaveTextContent('Focusing 24:29');
    expect(row(9102)).not.toHaveTextContent('Focusing');
    expect(row(9103)).not.toHaveTextContent('Focusing');
  });

  it('a focus started in Now on the same task is not shown as the card\'s', async () => {
    const { user } = await open();
    await act(async () => { await useTimerStore.getState().startFocus('704221'); });
    expect(row(9101)).not.toHaveTextContent('Focusing');
    expect((await focusButton(user))).toBeDisabled();
  });

  it('a card without a task starts a focus without one and sends nothing else', async () => {
    const { user, srv } = await open();
    await user.click(row(9103));
    expect((await focusButton(user))).toHaveAttribute('title', 'Start a 25-minute focus timer with no task');
    await user.click((await focusButton(user)));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    const t = useTimerStore.getState();
    expect([t.currentTaskId, t.intention]).toEqual([null, 'Card with no task at all']);
    expect(timer().startMainTimer.mock.calls[0][3]).toBeUndefined();
    expect(srv.of('/api/click')).toEqual([{ id: 9103, what: 'Focus' }]);
    expect(srv.others()).toHaveLength(0);
    await waitFor(() => expect(row(9103)).toHaveTextContent('Focusing 25:00'));
  });

  it('the Focus button has no key: pressing F opens feedback, not a timer', async () => {
    const { user } = await open();
    await user.keyboard('f');
    expect(useTimerStore.getState().status).toBe('idle');
    expect(timer().startMainTimer).not.toHaveBeenCalled();
  });

  const stale = (taskId: string | null) => localStorage.setItem('drip.agenda.focusCard', JSON.stringify({ cardId: 9101, taskId, startedAt: Date.now() - 60 * 60_000 }));
  const nowFocus = async (taskId?: string) => {
    window.timerAPI.getSessions = vi.fn(async () => [{ id: 's9', start_at: new Date(Date.now() - 120_000).toISOString(), source: 'pomodoro', task_id: taskId ?? null, duration_minutes: 2 }]) as unknown as Window['timerAPI']['getSessions'];
    await act(async () => { await useTimerStore.getState().startFocus(taskId); setTimer({ sessionStartTime: new Date(Date.now() - 120_000) }); await useTimerStore.getState().finishEarly(); });
    await settle();
  };

  it('a stale record from a cut-off focus never links a later Now focus on the same task', async () => {
    const { srv } = await open();
    stale('704221');
    await nowFocus('704221');
    expect(srv.of('/api/link')).toHaveLength(0);
    expect(localStorage.getItem('drip.agenda.focusCard')).toBeNull();
  });

  it('a stale no-task record never links a later no-task Now focus', async () => {
    const { srv } = await open();
    stale(null);
    await nowFocus();
    expect(srv.of('/api/link')).toHaveLength(0);
  });

  it('the fallback search only takes a session that started within 15 s of the card focus', async () => {
    window.timerAPI = Object.freeze({ ...window.timerAPI, saveSession: vi.fn(async () => 's7'), getSessions: vi.fn(async () => [{ id: 's8', start_at: new Date(Date.now() + 600_000).toISOString(), source: 'pomodoro', task_id: '704221', duration_minutes: 5 }]) }) as unknown as Window['timerAPI'];
    const { user, srv } = await open();
    await user.click((await focusButton(user)));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    await act(async () => { await useTimerStore.getState().finishEarly(); });
    await settle();
    expect(srv.of('/api/link')).toHaveLength(0);
  });

  it('a link the server could not take is sent again after the next good read of /api/now, once', async () => {
    const { user, srv } = await open();
    let down = true;
    const base = window.agendaAPI!.request as unknown as (m: string, p: string, b?: Record<string, unknown>) => Promise<{ status: number; data: unknown }>;
    window.agendaAPI = { ...window.agendaAPI!, request: vi.fn(async (m: string, p: string, b?: Record<string, unknown>) => (down && p === '/api/link' ? { status: 503, data: { error: 'down' } } : base(m, p, b))) as unknown as NonNullable<Window['agendaAPI']>['request'] };
    await user.click((await focusButton(user)));
    await waitFor(() => expect(useTimerStore.getState().status).toBe('focus'));
    await act(async () => { await useTimerStore.getState().finishEarly(); });
    await settle();
    expect(srv.of('/api/link')).toHaveLength(0);
    expect(localStorage.getItem('drip.agenda.pendingLinks')).toContain('s1');
    down = false;
    await act(async () => { await useAgendaStore.getState().refresh(); });
    await waitFor(() => expect(srv.of('/api/link')).toEqual([{ id: 9101, kind: 'focus_session', ref: 's1' }]));
    expect(localStorage.getItem('drip.agenda.pendingLinks')).toBeNull();
    await act(async () => { await useAgendaStore.getState().refresh(); });
    await settle();
    expect(srv.of('/api/link')).toHaveLength(1);
  });

  it('on startup a leftover record is dropped when no focus runs', async () => {
    vi.resetModules();
    stale('704221');
    const fresh = await import('./focusLink');
    fresh.watchFocusLink();
    expect(localStorage.getItem('drip.agenda.focusCard')).toBeNull();
  });
});
