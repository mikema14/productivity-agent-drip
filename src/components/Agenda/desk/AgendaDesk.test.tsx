import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import AgendaDesk from './AgendaDesk';
import { useAgendaStore } from './agendaStore';
import { buildGroups, flatItems } from './deskLogic';
import { card, fixtureNow, nowOf } from './testData';
import type { AgendaNow } from './agendaApi';

function fakeServer(initial: AgendaNow) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  let data = initial;
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    calls.push({ method, path, body });
    if (path === '/api/now') return { status: 200, data };
    if (path === '/api/rules') return { status: 200, data: { ok: true, rules: [] } };
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { calls, set: (d: AgendaNow) => { data = d; } };
}

const selectedTitle = () => document.querySelector('.ad-row[aria-selected="true"] .t')?.textContent ?? null;
const selectedId = () => useAgendaStore.getState().selectedId;

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
});
afterEach(() => { useAgendaStore.getState().stopPolling(); });

describe('AgendaDesk (read-only)', () => {
  it('shows the views with counts, the three groups and the first card in the detail', async () => {
    fakeServer(fixtureNow());
    render(<AgendaDesk onClassic={vi.fn()} />);
    expect(await screen.findByRole('group', { name: 'Client' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Other' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Running' })).toBeInTheDocument();
    const nav = screen.getByLabelText('Agenda views');
    expect(within(nav).getByRole('button', { name: /Waiting on you/ })).toHaveTextContent('11');
    expect(within(nav).getByRole('button', { name: /Running/ })).toHaveTextContent('3');
    expect(within(nav).getByRole('button', { name: /Log time/ })).toHaveTextContent('2');
    expect(within(nav).getByRole('button', { name: /For info/ })).toHaveTextContent('3');
    expect(within(nav).getByText('Suggestions this week: 6 of 8')).toBeInTheDocument();
    // client first: the first row is the Acme export card, its detail is open
    expect(selectedTitle()).toBe('Fixture: Acme export fails on large files');
    expect(screen.getByRole('heading', { level: 3, name: /Acme export fails/ })).toBeInTheDocument();
    expect(screen.getByText('Suggested step')).toBeInTheDocument();
  });

  it('J / K step through every row in the order of the server, within Client, Other, Running; the ends hold', async () => {
    const user = userEvent.setup();
    const data = fixtureNow();
    fakeServer(data);
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    const order = flatItems(buildGroups(data, 'waiting')).map(i => i.id);
    expect(order.length).toBe(data.cards.length);
    const seen = [selectedId()];
    for (let i = 1; i < order.length; i++) { await user.keyboard('j'); seen.push(selectedId()); }
    expect(seen).toEqual(order);
    await user.keyboard('j');
    expect(selectedId()).toBe(order[order.length - 1]);
    for (let i = 1; i < order.length; i++) await user.keyboard('k');
    expect(selectedId()).toBe(order[0]);
    await user.keyboard('{ArrowDown}');
    expect(selectedId()).toBe(order[1]);
    await user.keyboard('{ArrowUp}');
    expect(selectedId()).toBe(order[0]);
    // the DOM shows the same order
    const rowIds = [...document.querySelectorAll('.ad-row[data-card-id]')].map(r => Number(r.getAttribute('data-card-id')));
    expect(rowIds).toEqual(order);
  });

  it('the selection survives two data refreshes (also when the order changes and a neighbour disappears)', async () => {
    const user = userEvent.setup();
    const data = fixtureNow();
    const srv = fakeServer(data);
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    await user.keyboard('jjj');
    const id = selectedId();
    const title = selectedTitle();
    await act(async () => { await useAgendaStore.getState().refresh(); });
    expect(selectedId()).toBe(id);
    srv.set({ ...data, cards: [...data.cards].filter(c => c.id !== data.cards[0].id), server: { collecting: true } });
    await act(async () => { await useAgendaStore.getState().refresh(); });
    expect(selectedId()).toBe(id);
    expect(selectedTitle()).toBe(title);
  });

  it('typing in the search does not move the selection; a task number leaves exactly the cards with it; clearing brings the list back', async () => {
    const user = userEvent.setup();
    const data = nowOf([
      card(1, { client: true, task_id: 704221, title: 'Estimate: export' }),
      card(2, { client: true, task_id: 704212, title: 'Import status' }),
      card(3, { task_id: 704240, title: 'Payroll estimate', state: 'waiting', reason: 'CSV only?' }),
      card(4, { task_id: 704221, title: 'Second card on the same task', state: 'running' }),
    ]);
    fakeServer(data);
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    await user.keyboard('jj');
    expect(selectedId()).toBe(3);
    const box = screen.getByRole('searchbox', { name: 'Search' });
    await user.click(box);
    await user.keyboard('704221');
    expect(selectedId()).toBe(3);
    const rows = [...document.querySelectorAll('.ad-row[data-card-id]')].map(r => Number(r.getAttribute('data-card-id')));
    expect(rows).toEqual([1, 4]);
    // J / K are text while the field has the focus: nothing moves
    await user.keyboard('jk');
    expect(selectedId()).toBe(3);
    expect(box).toHaveValue('704221jk');
    await user.clear(box);
    await user.keyboard('{Escape}');
    expect(box).not.toHaveFocus();
    expect(document.querySelectorAll('.ad-row[data-card-id]')).toHaveLength(4);
  });

  it('shows "no card matches" for a search without hits', async () => {
    const user = userEvent.setup();
    fakeServer(nowOf([card(1)]));
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Other' });
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'zzz');
    expect(screen.getByText(/No card matches/)).toBeInTheDocument();
  });

  it('⌘K focuses the search; J / K do nothing while a dialog is open', async () => {
    const user = userEvent.setup();
    fakeServer(nowOf([card(1), card(2)]));
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Other' });
    await user.keyboard('{Meta>}k{/Meta}');
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    const dlg = document.createElement('div');
    dlg.setAttribute('role', 'dialog');
    document.body.appendChild(dlg);
    await user.keyboard('j');
    expect(selectedId()).toBe(1);
    dlg.remove();
    await user.keyboard('j');
    expect(selectedId()).toBe(2);
  });

  it('other views: Log time, For info and Running show their own rows; the selection stays on a card of the new view', async () => {
    const user = userEvent.setup();
    fakeServer(fixtureNow());
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    await user.click(screen.getByRole('button', { name: /Log time/ }));
    expect(screen.getByRole('group', { name: 'Log time' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Logged' })).toBeInTheDocument();
    expect(screen.getAllByText(/How much time did it take\? It goes to Review in Drip, nothing to Easy8\./).length).toBeGreaterThan(0);
    await user.keyboard('jjj');
    expect(screen.getByText(/Logged 30 min to Review in Drip/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /For info/ }));
    expect(document.querySelectorAll('.ad-row')).toHaveLength(3);
    await act(async () => { await useAgendaStore.getState().refresh(); });
    expect(document.querySelectorAll('.ad-row[aria-selected="true"]')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: /^Running/ }));
    expect(document.querySelectorAll('.ad-row')).toHaveLength(3);
  });

  it('narrow: a row opens the detail, Back (button or Esc) returns to the list', async () => {
    const user = userEvent.setup();
    fakeServer(fixtureNow());
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    const app = document.querySelector('.ad-app')!;
    expect(app).toHaveAttribute('data-pane', 'list');
    await user.click(screen.getAllByRole('option')[2]);
    expect(app).toHaveAttribute('data-pane', 'detail');
    await user.click(screen.getByRole('button', { name: /‹ Waiting on you/ }));
    expect(app).toHaveAttribute('data-pane', 'list');
    await user.click(screen.getAllByRole('option')[1]);
    expect(app).toHaveAttribute('data-pane', 'detail');
    await user.keyboard('{Escape}');
    expect(app).toHaveAttribute('data-pane', 'list');
  });

  it('writes nothing but the one open:drip line, and the Classic button calls back', async () => {
    const user = userEvent.setup();
    const onClassic = vi.fn();
    const srv = fakeServer(fixtureNow());
    render(<AgendaDesk onClassic={onClassic} />);
    await screen.findByRole('group', { name: 'Client' });
    await user.keyboard('jjkj');
    await user.click(screen.getByRole('button', { name: /Log time/ }));
    await user.click(screen.getByRole('searchbox', { name: 'Search' }));
    await user.keyboard('abc');
    await user.click(screen.getByRole('button', { name: 'Classic' }));
    expect(onClassic).toHaveBeenCalledTimes(1);
    const posts = srv.calls.filter(c => c.method === 'POST');
    expect(posts).toEqual([{ method: 'POST', path: '/api/click', body: { id: null, what: 'open:drip' } }]);
  });

  it('every card state of the fixture has a detail (no crash, a status line each)', async () => {
    const user = userEvent.setup();
    const data = fixtureNow();
    fakeServer(data);
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    for (let i = 0; i < data.cards.length; i++) {
      expect(document.querySelector('.ad-status')).not.toBeNull();
      expect(screen.getByLabelText('Properties')).toBeInTheDocument();
      await user.keyboard('j');
    }
  });

  it('the desk code has no Czech diacritics and no real network call', () => {
    const dir = __dirname;
    for (const f of readdirSync(dir).filter(n => /\.(tsx?|css)$/.test(n))) {
      expect(readFileSync(resolve(dir, f), 'utf8'), f).not.toMatch(/[\u00c0-\u017f]/);
      expect(readFileSync(resolve(dir, f), 'utf8'), f).not.toMatch(/\bfetch\(/);
    }
  });
});
