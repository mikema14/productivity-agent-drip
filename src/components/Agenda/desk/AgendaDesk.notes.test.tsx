import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { card, nowOf } from './testData';
import type { AgendaNote, AgendaNow } from './agendaApi';

/** Batch 1, part D: notes are no cards; the Feedback button opens the hidden list with each note's state. A Drip card offers Log time. */

type Post = { path: string; body: Record<string, unknown> };
const NOTES: AgendaNote[] = [
  { id: 3, at: '2026-11-30 14:02', about: 'panel', text: 'The Later key is hard to find', files: [], state: 'new', batch: null },
  { id: 2, at: '2026-11-30 12:14', about: 'item 22 (Drip fix: folder pick)', text: 'Drip tasks do not offer Log time', files: ['a.png'], state: 'batched', batch: 'batch 1' },
  { id: 1, at: '2026-11-30 10:17', about: 'panel', text: 'The folder pick should be searchable', files: [], state: 'installed', batch: 'batch 1' },
];

function fake(now: AgendaNow, notes: AgendaNote[] = NOTES) {
  const posts: Post[] = [];
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET' && path === '/api/notes') {
      const counts = { new: 0, batched: 0, built: 0, installed: 0 } as Record<string, number>;
      notes.forEach(n => { counts[n.state] += 1; });
      return { status: 200, data: { ok: true, notes, counts } };
    }
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? now : { ok: true, rules: [] } };
    posts.push({ path, body: body ?? {} });
    if (path === '/api/feedback') notes.unshift({ id: 9, at: '2026-11-30 15:00', about: 'panel', text: String(body?.text), files: [], state: 'new', batch: null });
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { of: (p: string) => posts.filter(x => x.path === p).map(x => x.body), request };
}
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
});
afterEach(() => { useAgendaStore.getState().stopPolling(); cleanup(); });

describe('The hidden notes list', () => {
  it('the Feedback button opens the note field and the list: each note with its state, newest first', async () => {
    const srv = fake(nowOf([card(1)]));
    const user = userEvent.setup();
    renderDesk(<AgendaDesk />);
    await settle();
    expect(screen.queryByRole('region', { name: 'Feedback notes' })).toBeNull(); // hidden until asked for
    await user.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name: 'Feedback' }));
    const list = await screen.findByRole('region', { name: 'Feedback notes' });
    await settle();
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map(r => r.querySelector('.ad-notestate')?.textContent)).toEqual(['New', 'In a batch', 'Installed']);
    expect(rows[0]).toHaveTextContent('The Later key is hard to find');
    expect(rows[1]).toHaveTextContent('item 22 (Drip fix: folder pick)');
    expect(rows[1]).toHaveTextContent('1 screenshot');
    expect(within(list).getByText(/1 new · 1 in a batch · 1 installed/)).toBeInTheDocument();
    expect(srv.request).toHaveBeenCalledWith('GET', '/api/notes', undefined);
    expect(screen.getByLabelText('Feedback on Drip v2')).toBeInTheDocument();
  });

  it('a saved note shows up in the list as new; the list stays until Close; a note makes no card', async () => {
    const srv = fake(nowOf([card(1)]));
    const user = userEvent.setup();
    renderDesk(<AgendaDesk />);
    await settle();
    await user.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name: 'Feedback' }));
    await screen.findByRole('region', { name: 'Feedback notes' });
    await user.type(screen.getByLabelText('Feedback on Drip v2'), 'Brand new note{Enter}');
    await settle();
    expect(srv.of('/api/feedback')).toEqual([{ text: 'Brand new note' }]);
    expect(screen.queryByLabelText('Feedback on Drip v2')).toBeNull();
    const list = screen.getByRole('region', { name: 'Feedback notes' });
    const first = within(list).getAllByRole('listitem')[0];
    expect(first).toHaveTextContent('Brand new note');
    expect(first.querySelector('.ad-notestate')).toHaveTextContent('New');
    expect(await screen.findByText('Feedback saved.')).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Feedback notes' })).toBeNull();
    expect(srv.of('/api/preview')).toEqual([]);
  });
});

describe('A card about Drip offers Log time', () => {
  it('a finished Drip fix card is in Log time with the length buttons and the task field, filled from the remembered task', async () => {
    const c = card(30, { source: 'drip', title: 'Drip fix: folder pick', state: 'done', folder: '/fx/Drip', folder_label: 'Drip', connection_task: '704111' });
    fake(nowOf([], { to_log: [c], counts: { waiting: 0, cards: 0, info: 0, to_log: 1 } }));
    const user = userEvent.setup();
    useAgendaStore.setState({ view: 'log' });
    renderDesk(<AgendaDesk />);
    await settle();
    await act(async () => { useAgendaStore.getState().select(30); });
    await settle();
    expect(screen.getByRole('group', { name: 'Length' })).toBeInTheDocument();
    expect(screen.getByLabelText('Easy8 task')).toHaveValue('704111');
    await user.click(screen.getByRole('button', { name: '1 h' }));
    expect(screen.getByRole('button', { name: 'Log 60 min to 704111' })).toBeEnabled();
  });
});
