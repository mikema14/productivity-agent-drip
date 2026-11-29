import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { card, nowOf } from './testData';

/** The four small things of the parity table's debt D12, paid in C12: the detail's properties column and its Test mark. */

const CARDS = [
  card(9501, { title: 'Export fails on large files', task_id: 704221, last_time: '1 h 30 min, naposledy 24. 11.', url: 'https://es.easy8.test/issues/704221', is_test: true }),
  card(9502, { title: 'A card with nothing extra', task_id: null }),
  card(9503, { title: 'Session is working on it', state: 'running', session_id: null, state_since: new Date(Date.now() - 90_000).toISOString() } as never),
];

function server() {
  const request = vi.fn(async (method: string, path: string) => (
    method === 'GET' ? { status: 200, data: path === '/api/now' ? nowOf(CARDS) : { ok: true, rules: [] } } : { status: 200, data: { ok: true } }
  ));
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
}
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 25)); });
const detail = () => screen.getByRole('region', { name: 'Detail' });

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
});
afterEach(() => { useAgendaStore.getState().stopPolling(); });

async function open(id: number) {
  server();
  renderDesk(<AgendaDesk />);
  await screen.findByRole('group', { name: /Client|Other/ });
  await settle();
  await act(async () => { useAgendaStore.getState().select(id); });
  await settle();
}

describe('AgendaDesk detail (D12)', () => {
  it('"Last time on this task" shows the time in English, and is absent when the card has none', async () => {
    await open(9501);
    expect(within(detail()).getByText('Last time on this task')).toBeInTheDocument();
    expect(within(detail()).getByText('1 h 30 min, last on 24. 11.')).toBeInTheDocument();
    await act(async () => { useAgendaStore.getState().select(9502); });
    expect(within(detail()).queryByText('Last time on this task')).toBeNull();
  });

  it('"Open the source" is a link to the card URL that opens outside the window safely', async () => {
    await open(9501);
    const link = within(detail()).getByRole('link', { name: 'Open the source' });
    expect(link).toHaveAttribute('href', 'https://es.easy8.test/issues/704221');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    await act(async () => { useAgendaStore.getState().select(9502); });
    expect(within(detail()).queryByRole('link', { name: 'Open the source' })).toBeNull();
  });

  it('a test card carries the Test mark in the list row and in the detail heading; a normal one does not', async () => {
    await open(9501);
    const row = document.querySelector('[data-card-id="9501"]') as HTMLElement;
    expect(within(row).getByText('Test')).toBeInTheDocument();
    expect(within(detail()).getByRole('heading', { level: 3 })).toHaveTextContent('Test');
    expect(within(document.querySelector('[data-card-id="9502"]') as HTMLElement).queryByText('Test')).toBeNull();
  });

  it('"Open chat" on a running card is off and says why, until the session hands over its result', async () => {
    await open(9503);
    const chat = within(detail()).getByRole('button', { name: 'Open chat' });
    expect(chat).toBeDisabled();
    expect(chat).toHaveAttribute('title', 'The chat can be opened once the session hands over the result');
  });
});
