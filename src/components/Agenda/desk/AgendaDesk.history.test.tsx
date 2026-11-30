import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { nowOf } from './testData';
import { useListsStore } from '../../../stores/listsStore';
import type { AgendaHistory } from './agendaApi';

const THIS_WEEK = '2026-11-23';
const SPLIT: Array<[number, number, number]> = [[60, 35, 0], [70, 30, 20], [80, 60, 10], [40, 20, 0], [80, 30, 30], [0, 0, 0], [0, 0, 0]];

function weekData(monday: string, filled: boolean): AgendaHistory {
  const d = new Date(`${monday}T12:00:00`);
  const at = (n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const days = SPLIT.map(([f, m, k], i) => ({ date: iso(at(i)), minutes: filled ? f + m + k : 0, focus: filled ? f : 0, manual: filled ? m : 0, meetings: filled ? k : 0 }));
  return {
    ok: true, week: monday, prev: iso(at(-7)), next: monday >= THIS_WEEK ? null : iso(at(7)),
    totals: { logged_minutes: filled ? 565 : 0, cards_closed: filled ? 3 : 0, steps_run_unchanged: filled ? { good: 6, total: 8 } : { good: 0, total: 0 }, waited_over_day: filled ? 1 : 0 },
    days, sources: filled ? { focus: 330, manual: 175, meetings: 60 } : { focus: 0, manual: 0, meetings: 0 },
    closed: filled ? [
      { id: 1, title: 'EON: reply to the export question', source: 'easy8', task_id: 702632, state: 'approved', outcome: 'Approved, posted to Easy8', minutes: 45, closed_at: new Date(2026, 10, 26, 14).toISOString(), waited: true },
      { id: 2, title: 'Automate the documentation', source: 'easy8', task_id: 702448, state: 'done', outcome: 'Focus, 3 sessions', minutes: 75, closed_at: new Date(2026, 10, 25, 14).toISOString() },
      { id: 3, title: 'Newsletter: n8n community digest', source: 'mail', task_id: null, state: 'dismissed', outcome: 'Not for me', minutes: 0, closed_at: new Date(2026, 10, 24, 14).toISOString() },
    ] : [],
  };
}

const asked: string[] = [];
const acts: Array<Record<string, unknown>> = [];
const compute = vi.fn(async () => undefined);
function server(opts: { fail?: boolean } = {}) {
  asked.length = 0;
  acts.length = 0;
  compute.mockClear();
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    asked.push(`${method} ${path}`);
    if (method === 'POST' && path === '/api/act') acts.push(body ?? {});
    if (method !== 'GET') return { status: 200, data: { ok: true } };
    if (path.startsWith('/api/history')) {
      if (opts.fail) return { status: 0, data: { ok: false, error: 'The Agenda server does not answer.' } };
      const week = path.includes('week=') ? path.split('week=')[1] : THIS_WEEK;
      return { status: 200, data: weekData(week, week === THIS_WEEK) };
    }
    return { status: 200, data: path === '/api/now' ? nowOf([]) : { ok: true, rules: [] } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return request;
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const nav = () => within(screen.getByRole('navigation', { name: 'Primary' }));

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, todayKey: null, open: false, view: 'history', search: '', historyWeek: null, history: null, historyError: null });
  useListsStore.setState({ items: [], lists: [] });
  window.dashboardAPI = { ...window.dashboardAPI, computeWeeklySummary: compute } as unknown as Window['dashboardAPI'];
});
afterEach(() => { useAgendaStore.getState().stopPolling(); });

async function open(opts: { fail?: boolean } = {}) {
  const user = userEvent.setup();
  server(opts);
  renderDesk(<AgendaDesk />);
  await screen.findByRole('region', { name: 'History' });
  await settle();
  return user;
}

describe('History (C11)', () => {
  it('shows the week: four numbers, a bar per working day, and the closed cards with how each ended', async () => {
    await open();
    expect(screen.getByTestId('history-week')).toHaveTextContent('Week 23–27 Nov');
    expect(screen.getByTestId('history-tracked')).toHaveTextContent('9 h 25 m');
    expect(screen.getByText('Tracked')).toBeInTheDocument();
    expect(screen.queryByText('Logged')).toBeNull();
    expect(screen.getByTestId('history-closed')).toHaveTextContent('3');
    expect(screen.getByTestId('history-waited')).toHaveTextContent('1');
    expect(screen.getByTestId('history-steps')).toHaveTextContent('6 of 8');
    const days = screen.getByRole('img', { name: /Time per day/ });
    expect(days).toHaveAccessibleName('Time per day: Mon · 1 h 35 m, Tue · 2 h, Wed · 2 h 30 m, Thu · 1 h, Fri · 2 h 20 m');
    const rows = screen.getAllByTestId('history-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('EON: reply to the export question');
    expect(within(rows[0]).getByText('702632')).toHaveAttribute('data-task-id', '702632');
    expect(rows[0]).toHaveTextContent('Approved, posted to Easy8');
    expect(rows[0]).toHaveTextContent('45 m');
    expect(rows[0]).toHaveTextContent('Thu');
    expect(rows[0]).toHaveTextContent('waited');
    expect(rows[1]).toHaveTextContent('Focus, 3 sessions');
    expect(rows[1]).toHaveTextContent('1 h 15 m');
    expect(rows[2]).toHaveTextContent('Not for me');
    expect(rows[2]).not.toHaveTextContent(/\d+ [hm]/);
    // the legend names the three sources
    for (const s of ['sessions and entries', 'focus timer', 'meetings']) expect(screen.getByText(s)).toBeInTheDocument();
  });

  it('the arrows go back by week, return, and stop at this week (no future)', async () => {
    const user = await open();
    const next = screen.getByRole('button', { name: 'Next week' });
    const prev = screen.getByRole('button', { name: 'Previous week' });
    expect(next).toBeDisabled();
    expect(next).toHaveAttribute('title', 'This is the latest week');
    await user.click(prev);
    await settle();
    expect(screen.getByTestId('history-week')).toHaveTextContent('Week 16–20 Nov');
    expect(asked).toContain('GET /api/history?week=2026-11-16');
    expect(screen.getByRole('button', { name: 'Next week' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Next week' }));
    await settle();
    expect(screen.getByTestId('history-week')).toHaveTextContent('Week 23–27 Nov');
    expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled();
  });

  it('an empty week shows zeros and a plain note, not an error', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Previous week' }));
    await settle();
    expect(screen.getByTestId('history-tracked')).toHaveTextContent('0 m');
    expect(screen.getByTestId('history-closed')).toHaveTextContent('0');
    expect(screen.getByTestId('history-waited')).toHaveTextContent('0');
    expect(screen.getByTestId('history-steps')).toHaveTextContent('0 of 0');
    expect(screen.getByText('Nothing this week')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryAllByTestId('history-row')).toHaveLength(0);
  });

  it('with the server off it says so and Try again reads again', async () => {
    const user = await open({ fail: true });
    expect(screen.getByRole('alert')).toHaveTextContent('The Agenda server does not answer.');
    const before = asked.filter(a => a.includes('/api/history')).length;
    server();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.getByTestId('history-week')).toBeInTheDocument();
    expect(before).toBeGreaterThan(0);
  });

  it('only reads: no POST, and the sidebar has History and no Insights', async () => {
    await open();
    expect(asked.filter(a => a.startsWith('POST') && !a.includes('/api/click'))).toEqual([]);
    expect(nav().getByRole('button', { name: 'History' })).toHaveAttribute('aria-current', 'page');
    expect(nav().queryByRole('button', { name: /Insights/ })).toBeNull();
    expect(asked.filter(a => a.startsWith('GET /api/history'))).toEqual(['GET /api/history']);
  });

  it('the label names Monday to Friday, like the bars, and the whole week once a weekend day has time', async () => {
    const user = await open();
    expect(screen.getByTestId('history-week')).toHaveTextContent('Week 23–27 Nov');
    await user.click(screen.getByRole('button', { name: 'Previous week' }));
    await settle();
    const weekend = weekData('2026-11-16', true);
    weekend.days[6] = { ...weekend.days[6], minutes: 90, meetings: 90 };
    useAgendaStore.setState({ history: weekend });
    await settle();
    expect(screen.getByTestId('history-week')).toHaveTextContent('Week 16–22 Nov');
  });

  it('opening History refreshes the weekly summary Raycast reads, once for each week shown (the same call Insights made)', async () => {
    const user = await open();
    expect(compute.mock.calls).toEqual([[THIS_WEEK]]);
    await user.click(screen.getByRole('button', { name: 'Previous week' }));
    await settle();
    await user.click(screen.getByRole('button', { name: 'Next week' }));
    await settle();
    await user.click(screen.getByRole('button', { name: 'Previous week' }));
    await settle();
    expect(compute.mock.calls).toEqual([[THIS_WEEK], ['2026-11-16']]);
  });

  it('batch 2: every closed card has a Reopen button; one click sends one reopen request for that card and reads Today again', async () => {
    const user = userEvent.setup();
    server();
    renderDesk(<AgendaDesk />);
    await screen.findByTestId('history-week');
    await settle();
    const buttons = screen.getAllByRole('button', { name: 'Reopen' });
    expect(buttons).toHaveLength(3);
    const nowReads = () => asked.filter(a => a === 'GET /api/now').length;
    const before = nowReads();
    await user.click(buttons[1]);
    await settle();
    expect(acts).toEqual([{ id: 2, action: 'reopen' }]);
    expect(nowReads()).toBeGreaterThan(before);
  });
});
