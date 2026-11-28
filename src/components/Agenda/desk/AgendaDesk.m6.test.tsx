import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { useAgendaStore } from './agendaStore';
import { fixtureNow } from './testData';
import type { AgendaNow, StepRules } from './agendaApi';

type Post = { path: string; body: Record<string, unknown> };

const RULES: StepRules = {
  ok: true, file: 'step-rules.json',
  rules: [
    { id: 'V3', why: 'Task assigned to me', when: ['source Easy8', 'task is mine'], step: { label: 'double check', skill: null, note: 'read-only' }, alt: { label: 'research', skill: null, note: 'no command in the map' } },
    { id: 'V9', why: 'Nothing sure', when: ['source Teams'], step: { label: 'research', skill: '/research' }, alt: null },
  ],
};

function server(extra: Partial<AgendaNow> = {}) {
  const base = fixtureNow();
  const infoCard = { ...base.cards[0], id: 9030, state: 'info' as const, title: 'Fixture: Task closed by the client', suggested_step: null, alt_step: null };
  let now: AgendaNow = { ...base, info: [infoCard], counts: { ...base.counts, info: 1 }, ...extra };
  const posts: Post[] = [];
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? now : RULES };
    posts.push({ path, body: body ?? {} });
    if (path === '/api/act' && body?.action === 'promote') {
      const moved = { ...now.info[0], state: 'new' as const };
      now = { ...now, info: [], cards: [...now.cards, moved] };
    }
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { posts, of: (p: string) => posts.filter(x => x.path === p).map(x => x.body) };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
});
afterEach(() => { useAgendaStore.getState().stopPolling(); });

describe('AgendaDesk M6: step rules, To card, collector errors, key hints', () => {
  it('Step rules opens the read-only list in a dialog, writes one click line, desk keys stand still, Esc closes', async () => {
    const user = userEvent.setup();
    const srv = server();
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    await settle();
    await user.click(screen.getByRole('button', { name: /Step rules · 2/ }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('V3')).toBeInTheDocument();
    expect(within(dlg).getByText(/Other step: research/)).toBeInTheDocument();
    expect(dlg).toHaveTextContent('from the file step-rules.json');
    expect(srv.of('/api/click').filter(c => c.what === 'Step rules')).toEqual([{ id: null, what: 'Step rules' }]);
    const before = useAgendaStore.getState().selectedId;
    fireEvent.keyDown(document.body, { key: 'j' });
    fireEvent.keyDown(document.body, { key: 'Backspace' });
    expect(useAgendaStore.getState().selectedId).toBe(before);
    expect(srv.of('/api/act')).toHaveLength(0);
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(srv.posts.filter(p => p.path !== '/api/click')).toHaveLength(0);
  });

  it('To card sends one click line and one act promote, and the item moves to the cards', async () => {
    const user = userEvent.setup();
    const srv = server();
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    await settle();
    await user.click(screen.getByRole('button', { name: /^For info/ }));
    await user.click(await screen.findByRole('button', { name: 'To card' }));
    await waitFor(() => expect(srv.of('/api/act')).toEqual([{ id: 9030, action: 'promote' }]));
    expect(srv.of('/api/click').filter(c => c.what === 'To card')).toEqual([{ id: 9030, what: 'To card' }]);
    await waitFor(() => expect(useAgendaStore.getState().now?.cards.some(c => c.id === 9030)).toBe(true));
    expect(useAgendaStore.getState().now?.info).toHaveLength(0);
  });

  it('after To card the list and detail follow: Waiting on you, the promoted card selected and shown', async () => {
    const user = userEvent.setup();
    server();
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    await settle();
    await user.click(screen.getByRole('button', { name: /^For info/ }));
    await user.click(await screen.findByRole('button', { name: 'To card' }));
    await waitFor(() => expect(useAgendaStore.getState().view).toBe('waiting'));
    expect(useAgendaStore.getState().selectedId).toBe(9030);
    expect(await screen.findByRole('heading', { name: /Fixture: Task closed by the client/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'To card' })).toBeNull();
  });

  it('the footer shows the weekly suggestions and the collector errors, or the server notice when there are none', async () => {
    server({ scores: { good: 6, total: 8 }, server: { last_errors: ['Mail: Outlook did not answer', 'Teams: timeout'] } });
    const first = render(<AgendaDesk onClassic={vi.fn()} />);
    expect(await screen.findByText('Suggestions this week: 6 of 8')).toBeInTheDocument();
    expect(screen.getByText('Loading: Mail: Outlook did not answer · Teams: timeout')).toBeInTheDocument();
    first.unmount();
    useAgendaStore.setState({ now: null, rules: null });
    server({ server: { last_errors: [], notice: 'Server restarted' } });
    render(<AgendaDesk onClassic={vi.fn()} />);
    expect(await screen.findByText('Server restarted')).toBeInTheDocument();
  });

  it('key hints show only while the window has focus', async () => {
    server();
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    const desk = screen.getByTestId('agenda-desk');
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(desk.className).toContain('ad-nohints');
    act(() => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(desk.className).not.toContain('ad-nohints'));
  });
});
