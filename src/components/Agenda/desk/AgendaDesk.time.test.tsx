import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import Sidebar from '../../Layout/Sidebar';
import AgendaView from '../AgendaView';
import { useAgendaStore } from './agendaStore';
import { useLogStore } from '../../../stores/logStore';
import { todayString } from '../../DailyLog/reviewLogic';
import { fixtureNow } from './testData';
import type { AgendaNow } from './agendaApi';

type Post = { path: string; body: Record<string, unknown> };

/** A stand-in for the Agenda server: /api/time moves a to-log card to Logged, notime removes it. Records every POST. */
function fakeServer(opts: { timeReply?: Record<string, unknown>; connectionTask?: string } = {}) {
  const base = fixtureNow();
  if (opts.connectionTask) base.to_log = base.to_log.map(c => (c.id === 9021 ? { ...c, connection_task: opts.connectionTask } : c));
  const timed = new Map<number, { minutes: number; task: unknown }>();
  const gone = new Set<number>();
  const posts: Post[] = [];
  const view = (): AgendaNow => {
    const toLog = base.to_log.filter(c => !timed.has(c.id) && !gone.has(c.id));
    const logged = [...base.logged, ...[...timed].map(([id, t]) => ({ id, title: base.to_log.find(c => c.id === id)!.title, source: 'easy8', at: new Date().toISOString(), minutes: t.minutes, task: t.task as string | number | null }))];
    return { ...base, to_log: toLog, logged };
  };
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? view() : { ok: true, rules: [] } };
    posts.push({ path, body: body ?? {} });
    const id = Number(body?.id);
    if (path === '/api/time') {
      if (opts.timeReply) return { status: 200, data: opts.timeReply };
      timed.set(id, { minutes: Number(body?.minutes), task: body?.task ?? null });
    }
    if (path === '/api/act' && body?.action === 'notime') gone.add(id);
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  const of = (path: string) => posts.filter(p => p.path === path).map(p => p.body);
  return { posts, of, clicks: () => of('/api/click'), writes: () => posts.filter(p => p.path !== '/api/click') };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });
const TASKS = [
  { task_id: '704233', title: 'Training 2026', project_id: 1, project_name: 'Client Beta', last_seen_at: '2026-11-27' },
  { task_id: '704212', title: 'Data import', project_id: 2, project_name: 'Client Gamma', last_seen_at: '2026-11-26' },
];

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
  window.logAPI = { ...window.logAPI!, getRankedRecentTasks: vi.fn(async () => TASKS), searchTasks: vi.fn(async () => []) } as unknown as Window['logAPI'];
});
afterEach(() => { useAgendaStore.getState().stopPolling(); });

async function openLog(opts: Parameters<typeof fakeServer>[0] = {}, onReview?: () => void) {
  const user = userEvent.setup();
  const srv = fakeServer(opts);
  renderDesk(<AgendaDesk onReview={onReview} />);
  await screen.findByRole('group', { name: 'Client' });
  await settle();
  await user.click(screen.getByRole('button', { name: /^Log time/ }));
  await screen.findByRole('group', { name: 'Time' });
  srv.posts.length = 0; // the open:drip line of the screen itself is not part of what these tests count
  return { user, srv };
}
const pressed = () => screen.getAllByRole('button').filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent);

describe('AgendaDesk: Log time (M5)', () => {
  it('opens with no length chosen; key 2 only chooses (nothing is sent); Enter then sends exactly one /api/time {id, minutes: 45}, even held or doubled', async () => {
    const { user, srv } = await openLog({ connectionTask: '704999' });
    await user.keyboard('j'); // the idea card Marek finished himself (an approved card has the duration field instead)
    expect(pressed()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Log' })).toBeDisabled();
    await user.keyboard('{Enter}');
    await user.keyboard('2');
    await settle();
    expect(pressed()).toEqual(['45 min']);
    expect(srv.posts).toEqual([]);
    fireEvent.keyDown(window, { key: 'Enter', repeat: true });
    await settle();
    expect(srv.of('/api/time')).toHaveLength(0);
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.keyDown(window, { key: 'Enter' });
    await settle();
    expect(srv.of('/api/time')).toEqual([{ id: 9021, minutes: 45, task: '704999' }]);
    expect(srv.clicks()).toEqual([{ id: 9021, what: 'Log' }]);
    expect(await screen.findByRole('status')).toHaveTextContent(/Logged 45 min .* in Review\. Nothing went to Easy8\./);
  });

  it('the Logged row stays in the view after logging; keys 1 and 3 and the custom field give 30, 60 and a typed number; custom rejects letters and 0 and 601', async () => {
    const { user, srv } = await openLog({ connectionTask: '704999' });
    await user.keyboard('j'); // the idea card Marek finished himself (an approved card has the duration field instead)
    await user.keyboard('1');
    expect(pressed()).toEqual(['30 min']);
    await user.keyboard('3');
    expect(pressed()).toEqual(['1 h']);
    await user.keyboard('4');
    const custom = screen.getByLabelText('Custom minutes');
    await waitFor(() => expect(custom).toHaveFocus());
    expect(pressed()).toEqual(['Custom']);
    await user.keyboard('a7b0');
    expect(custom).toHaveValue('70');
    await user.clear(custom);
    await user.type(custom, '0');
    expect(screen.getByRole('button', { name: 'Log' })).toBeDisabled();
    await user.clear(custom);
    await user.type(custom, '601');
    expect(screen.getByRole('button', { name: 'Log' })).toBeDisabled();
    await user.clear(custom);
    await user.type(custom, '25{Enter}');
    await settle();
    expect(srv.of('/api/time')).toEqual([{ id: 9021, minutes: 25, task: '704999' }]);
    expect(screen.getAllByText('Logged 25 min').length).toBeGreaterThan(0);
  });

  it('a card without a task: Log stays disabled until the field holds a task number; a name is a search, not a task; the body carries task; no task field on a card that has one', async () => {
    const { user, srv } = await openLog();
    expect(screen.queryByLabelText('Easy8 task')).toBeNull();
    await user.keyboard('j'); // next card: the idea card without a task
    const field = await screen.findByLabelText('Easy8 task');
    await user.keyboard('2');
    expect(screen.getByRole('button', { name: 'Log 45 min' })).toBeDisabled();
    await user.keyboard('{Enter}');
    await settle();
    expect(srv.of('/api/time')).toHaveLength(0);
    await user.type(field, 'ab7x042');
    expect(field).toHaveValue('ab7x042');
    expect(screen.getByRole('button', { name: 'Log 45 min' })).toBeDisabled();
    await user.clear(field);
    await user.type(field, '704233');
    const log = screen.getByRole('button', { name: 'Log 45 min to 704233' });
    expect(log).toBeEnabled();
    await user.click(log);
    await settle();
    expect(srv.of('/api/time')).toEqual([{ id: 9021, minutes: 45, task: '704233' }]);
  });

  it('the suggestions are Drip task memory (logAPI), a click fills the field and enables Log', async () => {
    const { user } = await openLog();
    await user.keyboard('j');
    const field = await screen.findByLabelText('Easy8 task');
    await user.click(field);
    const opts = await screen.findAllByRole('option', { name: /Training 2026|Data import/ });
    expect(opts.map(o => o.textContent)).toEqual(['704233Training 2026 · Client Beta', '704212Data import · Client Gamma']);
    expect(window.logAPI!.getRankedRecentTasks).toHaveBeenCalled();
    fireEvent.mouseDown(opts[1]);
    expect(field).toHaveValue('704212 Data import');
    await user.click(screen.getByRole('button', { name: '45 min' }));
    expect(screen.getByRole('button', { name: 'Log 45 min to 704212' })).toBeEnabled();
  });

  it('typing the name of a task finds it (searchTasks); picking it fills the number and enables Log', async () => {
    window.logAPI = { ...window.logAPI!, searchTasks: vi.fn(async (q: string) => (/train/i.test(q) ? [TASKS[0]] : [])) } as unknown as Window['logAPI'];
    const { user, srv } = await openLog();
    await user.keyboard('j');
    const field = await screen.findByLabelText('Easy8 task');
    await user.type(field, 'training');
    const opt = await screen.findByRole('option', { name: /Training 2026/ });
    expect(window.logAPI!.searchTasks).toHaveBeenCalledWith('training', expect.any(Number));
    fireEvent.mouseDown(opt);
    await user.click(screen.getByRole('button', { name: '30 min' }));
    await user.click(screen.getByRole('button', { name: 'Log 30 min to 704233' }));
    await settle();
    expect(srv.of('/api/time')).toEqual([{ id: 9021, minutes: 30, task: '704233' }]);
  });

  it("the task fills itself from the project folder's Connections block and can be changed", async () => {
    const { user, srv } = await openLog({ connectionTask: '704999' });
    await user.keyboard('j');
    const field = await screen.findByLabelText('Easy8 task');
    expect(field).toHaveValue('704999');
    expect(screen.getByText(/from this project folder/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '45 min' }));
    expect(screen.getByRole('button', { name: 'Log 45 min to 704999' })).toBeEnabled();
    await user.clear(field);
    expect(field).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Log 45 min' })).toBeDisabled();
    await user.type(field, '704233');
    await user.click(screen.getByRole('button', { name: 'Log 45 min to 704233' }));
    await settle();
    expect(srv.of('/api/time')).toEqual([{ id: 9021, minutes: 45, task: '704233' }]);
  });

  it('Log with the folder task sends it without any typing', async () => {
    const { user, srv } = await openLog({ connectionTask: '704999' });
    await user.keyboard('j');
    await screen.findByLabelText('Easy8 task');
    await user.click(screen.getByRole('button', { name: '1 h' }));
    await user.click(screen.getByRole('button', { name: 'Log 60 min to 704999' }));
    await settle();
    expect(srv.of('/api/time')).toEqual([{ id: 9021, minutes: 60, task: '704999' }]);
  });

  it('0 is No time but needs a second press: the first shows the hint and sends nothing, the second within 2 s sends one /api/act notime; the button stays one click', async () => {
    const { user, srv } = await openLog();
    await user.keyboard('0');
    await settle();
    expect(screen.getByText('Press 0 again for No time')).toBeInTheDocument();
    expect(srv.posts).toEqual([]);
    await user.keyboard('0');
    await settle();
    expect(srv.writes()).toEqual([{ path: '/api/act', body: { id: 9020, action: 'notime' } }]);
    expect(srv.clicks()).toEqual([{ id: 9020, what: 'No time' }]);
    expect(srv.of('/api/time')).toHaveLength(0);
  });

  it('the first 0 expires after 2 s: a later 0 only arms again', async () => {
    const { user, srv } = await openLog();
    await user.keyboard('0');
    await act(async () => { await new Promise(r => setTimeout(r, 2100)); });
    expect(screen.queryByText('Press 0 again for No time')).toBeNull();
    await user.keyboard('0');
    expect(srv.posts).toEqual([]);
    expect(screen.getByText('Press 0 again for No time')).toBeInTheDocument();
  });

  it('the No time button is one click', async () => {
    const { user, srv } = await openLog();
    await user.click(screen.getByRole('button', { name: 'No time' }));
    await settle();
    expect(srv.writes()).toEqual([{ path: '/api/act', body: { id: 9020, action: 'notime' } }]);
  });

  it('narrow window: on the list alone 0 0, 2 and Enter send nothing; with the detail on screen 2 + Enter sends one /api/time', async () => {
    const style = document.createElement('style');
    style.textContent = ".ad-app[data-pane='list'] .ad-detail { display: none; }";
    try {
      const { user, srv } = await openLog({ connectionTask: '704999' });
      document.head.appendChild(style);
      await user.keyboard('00');
      await user.keyboard('2');
      await user.keyboard('{Enter}');
      await settle();
      expect(srv.writes()).toEqual([]);
      await user.click(document.querySelector('.ad-row[data-card-id="9021"]') as HTMLElement);
      await user.keyboard('2');
      await user.keyboard('{Enter}');
      await settle();
      expect(srv.of('/api/time')).toEqual([{ id: 9021, minutes: 45, task: '704999' }]);
    } finally { style.remove(); }
  });

  it('G R on a Logged row opens Review and logs that row\'s id like the button; fresh rows read "just now", never "now ago"', async () => {
    const onReview = vi.fn();
    const { user, srv } = await openLog({}, onReview);
    const row = screen.getByText(/Comment posted on the Acme task/, { selector: '.ad-row *' });
    await user.click(row);
    const loggedId = useAgendaStore.getState().selectedId;
    expect(document.body.textContent).not.toMatch(/now ago/);
    await user.keyboard('gr');
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(srv.clicks().at(-1)).toEqual({ id: loggedId, what: 'Open Review' });
    expect(loggedId).not.toBeNull();
  });

  it('a refused time shows the server reason and keeps the choice; nothing is cleared', async () => {
    const { user, srv } = await openLog({ timeReply: { ok: false, error: 'Easy8 says no.' }, connectionTask: '704999' });
    await user.keyboard('j');
    await user.keyboard('3');
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Easy8 says no.');
    expect(srv.of('/api/time')).toHaveLength(1);
    expect(pressed()).toEqual(['1 h']);
  });

  it('time keys do nothing in a field, outside the Log time view, and G then R calls Open Review once (G alone and R alone do nothing)', async () => {
    const onReview = vi.fn();
    const { user, srv } = await openLog({ connectionTask: '704999' }, onReview);
    await user.keyboard('j');
    await user.keyboard('r');
    await user.keyboard('g');
    await user.keyboard('{Escape}');
    expect(onReview).not.toHaveBeenCalled();
    await user.keyboard('gr');
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(srv.clicks().at(-1)).toEqual({ id: 9021, what: 'Open Review' });
    await user.click(screen.getByLabelText('Custom minutes'));
    await user.keyboard('{Escape}');
    await user.click(screen.getByLabelText('Custom minutes'));
    await user.keyboard('2');
    expect(screen.getByLabelText('Custom minutes')).toHaveValue('2');
    expect(srv.of('/api/time')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: /^Today/ }));
    onReview.mockClear();
    await user.keyboard('0');
    await user.keyboard('gr');
    await settle();
    expect(onReview).not.toHaveBeenCalled();
    expect(srv.of('/api/act')).toHaveLength(0);
  });
});

describe('AgendaView: Open Review', () => {
  beforeEach(() => { localStorage.setItem('drip.agenda.look', 'desk'); });
  it('switches Drip to Review with today\'s date, from the toast after logging', async () => {
    const onNavigate = vi.fn();
    const user = userEvent.setup();
    fakeServer({ connectionTask: '704999' });
    window.agendaAPI = { ...window.agendaAPI!, status: vi.fn(async () => ({ state: 'ready' as const, url: 'http://127.0.0.1:8766/?from=drip' })) };
    useLogStore.getState().setSelectedDate('2020-01-01');
    render(<><Sidebar view="agenda" onNavigate={onNavigate} /><AgendaView onNavigate={onNavigate} /></>);
    await screen.findByRole('group', { name: 'Client' });
    await settle();
    await user.click(screen.getByRole('button', { name: /^Log time/ }));
    await screen.findByRole('group', { name: 'Time' });
    await user.keyboard('j');
    await user.keyboard('2');
    await user.keyboard('{Enter}');
    const toast = await screen.findByRole('status');
    await user.click(within(toast).getByRole('button', { name: 'Open Review' }));
    expect(onNavigate).toHaveBeenCalledWith('daily-log');
    expect(useLogStore.getState().selectedDate).toBe(todayString());
  });
});
