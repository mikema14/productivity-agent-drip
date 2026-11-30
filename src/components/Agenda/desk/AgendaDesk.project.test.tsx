import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { card, nowOf } from './testData';
import type { AgendaCard, AgendaNow } from './agendaApi';

/** Batch 1: "Which project?" (decision 12), the Close rule suggestion (decision 16), and Waiting on you opening Today (decision 8). */

type Post = { path: string; body: Record<string, unknown> };
const FOLDERS = [
  { path: '/fx/Consulting/Clients/Delcap', label: 'Consulting/Clients/Delcap' },
  { path: '/fx/Consulting/Clients/Acme Corp', label: 'Consulting/Clients/Acme Corp' },
  { path: '/fx/Consulting/Internal/Hubspot sync', label: 'Consulting/Internal/Hubspot sync' },
  { path: '/fx/Drip', label: 'Drip' },
];
const ASKS = card(801, { title: 'Teams: Elen Dess', source: 'teams', state: 'new', step_source: 'needs_folder', suggested_step: null, alt_step: null, folder: null, who: 'Elen Dess', snippet: 'Ahoj, toho je moc' });
const SURE = card(802, { title: '#704300 Export fails', state: 'new', step_source: 'agent', folder: '/fx/Consulting/Clients/Delcap', folder_label: 'Delcap', client: true,
  suggested_step: { label: 'research', prompt: 'Look into it.', rule: 'agent', why: 'r' }, alt_step: { label: 'other prompt', prompt: 'x' } });

function fake(now: AgendaNow) {
  const posts: Post[] = [];
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? now : { ok: true, rules: [] } };
    posts.push({ path, body: body ?? {} });
    if (path === '/api/folders') return { status: 200, data: { ok: true, suggested: [FOLDERS[3]], folders: FOLDERS } };
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { of: (p: string) => posts.filter(x => x.path === p).map(x => x.body), posts };
}
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
});
afterEach(() => { useAgendaStore.getState().stopPolling(); cleanup(); });

async function open(cards: AgendaCard[], extra: Partial<AgendaNow> = {}, select?: number) {
  const user = userEvent.setup();
  const srv = fake(nowOf(cards, extra));
  renderDesk(<AgendaDesk />);
  await settle();
  if (select) { await act(async () => { useAgendaStore.getState().select(select); }); await settle(); }
  return { user, srv };
}
const detail = () => screen.getByRole('region', { name: 'Detail' });

describe('Which project?', () => {
  it('a card the agent is not sure of shows Which project? with the folder search and no step: no Run step, no Other step', async () => {
    await open([ASKS, SURE], {}, 801);
    const box = await screen.findByTestId('which-project');
    expect(within(box).getByRole('heading', { name: 'Which project?' })).toBeInTheDocument();
    expect(within(box).getByRole('combobox', { name: 'Search project folders' })).toBeInTheDocument();
    expect(within(detail()).queryByRole('button', { name: /^Run step/ })).toBeNull();
    expect(within(detail()).queryByRole('button', { name: /^Other step/ })).toBeNull();
    expect(within(detail()).queryByText(/Suggested step/)).toBeNull();
    // Close and More stay: Marek may drop the card or put it off without choosing a project
    expect(within(detail()).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(within(detail()).getByRole('button', { name: 'More' })).toBeInTheDocument();
    // its row says so too, a sure card shows its step
    expect(document.querySelector('[data-card-id="801"]')).toHaveTextContent('Which project?');
    expect(document.querySelector('[data-card-id="802"]')).toHaveTextContent('research');
  });

  it('the list puts the name matches first and typing filters with the nearest match first', async () => {
    const { user } = await open([ASKS], {}, 801);
    const box = await screen.findByTestId('which-project');
    await within(box).findByRole('option', { name: 'Drip' });
    expect(within(box).getAllByRole('option').map(o => o.textContent)[0]).toBe('Drip'); // the card's name match first
    await user.type(within(box).getByRole('combobox'), 'acme');
    expect(within(box).getAllByRole('option').map(o => o.textContent)).toEqual(['Consulting/Clients/Acme Corp']);
    await user.clear(within(box).getByRole('combobox'));
    await user.type(within(box).getByRole('combobox'), 'zzz');
    expect(within(box).getByText('No folder matches')).toBeInTheDocument();
  });

  it('Enter picks the highlighted folder: one click line and one /api/pick-folder {id, folder}; nothing is started', async () => {
    const { user, srv } = await open([ASKS], {}, 801);
    const box = await screen.findByTestId('which-project');
    await within(box).findByRole('option', { name: 'Drip' });
    await user.type(within(box).getByRole('combobox'), 'hubspot{Enter}');
    await settle();
    expect(srv.of('/api/pick-folder')).toEqual([{ id: 801, folder: '/fx/Consulting/Internal/Hubspot sync' }]);
    expect(srv.of('/api/click').filter(c => c.id === 801)).toEqual([{ id: 801, what: 'Which project?' }]);
    expect(srv.of('/api/start')).toEqual([]);
    expect(srv.of('/api/preview')).toEqual([]);
  });

  it('a click on a folder picks it; once the server has the folder the same card shows the step and Run step', async () => {
    const { user, srv } = await open([ASKS], {}, 801);
    const box = await screen.findByTestId('which-project');
    await user.click(await within(box).findByRole('option', { name: 'Consulting/Clients/Delcap' }));
    await settle();
    expect(srv.of('/api/pick-folder')).toEqual([{ id: 801, folder: '/fx/Consulting/Clients/Delcap' }]);
    // the server answers the next read with the folder and the agent's step
    const solved = { ...ASKS, step_source: 'agent', folder: '/fx/Consulting/Clients/Delcap', suggested_step: SURE.suggested_step, alt_step: SURE.alt_step } as AgendaCard;
    fake(nowOf([solved]));
    await act(async () => { await useAgendaStore.getState().refresh(); });
    expect(screen.queryByTestId('which-project')).toBeNull();
    expect(within(detail()).getByRole('button', { name: /^Run step/ })).toBeInTheDocument();
  });

  it('a card that asks has no Enter key: nothing starts without a folder', async () => {
    const { user, srv } = await open([ASKS], {}, 801);
    await screen.findByTestId('which-project');
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard('{Enter}');
    await settle();
    expect(srv.of('/api/preview')).toEqual([]);
    expect(srv.of('/api/pick-folder')).toEqual([]);
  });
});

describe('Rule suggestion after the third Not mine', () => {
  const NOISE = [{ key: 'sender:easy8:noisy sender', label: 'Stop making cards from noisy sender?', count: 3 }];

  it('shows the question with two answers; Stop making cards sends mute, Keep them sends keep; nothing else', async () => {
    const { user, srv } = await open([SURE], { noise_suggestions: NOISE });
    const ask = await screen.findByRole('group', { name: 'Rule suggestion' });
    expect(ask).toHaveTextContent('Stop making cards from noisy sender?');
    expect(ask).toHaveTextContent('3 times');
    await user.click(within(ask).getByRole('button', { name: 'Stop making cards' }));
    await settle();
    expect(srv.of('/api/noise-rule')).toEqual([{ key: 'sender:easy8:noisy sender', choice: 'mute' }]);
    await user.click(within(ask).getByRole('button', { name: 'Keep them' }));
    await settle();
    expect(srv.of('/api/noise-rule').slice(-1)).toEqual([{ key: 'sender:easy8:noisy sender', choice: 'keep' }]);
  });

  it('without a suggestion there is no such line, and nothing is sent by itself', async () => {
    const { srv } = await open([SURE]);
    expect(screen.queryByRole('group', { name: 'Rule suggestion' })).toBeNull();
    expect(srv.of('/api/noise-rule')).toEqual([]);
  });
});

describe('Waiting on you opens Today', () => {
  it('setView("waiting") opens Today; every other view id stays', () => {
    const st = useAgendaStore.getState();
    st.setView('waiting');
    expect(useAgendaStore.getState().view).toBe('today');
    for (const v of ['running', 'later', 'overview', 'history', 'log', 'info', 'today'] as const) {
      st.setView(v);
      expect(useAgendaStore.getState().view).toBe(v);
    }
  });
});

describe('Follow-ups: one row, whole minutes, finish screen when the session ended', () => {
  it('the card row is one row of four small buttons; More opens its two buttons in the flow below, not over the Close choices', async () => {
    const { user } = await open([SURE], {}, 802);
    const row = detail().querySelector('.ad-acts.one') as HTMLElement;
    expect(row).not.toBeNull();
    expect([...row.querySelectorAll('button')].map(b => b.textContent?.replace(/(↵|S|E)$/, ''))).toEqual(['Run step', 'Other step', 'Close', 'More']);
    expect(row.querySelectorAll('.lg')).toHaveLength(0);
    await user.click(within(row).getByRole('button', { name: 'Close' }));
    await user.click(within(row).getByRole('button', { name: 'More' }));
    expect(detail().querySelector('.ad-moremenu')).toBeNull(); // no floating menu
    // both are plain rows of the flow, side by side with nothing floating over the other
    expect(within(detail()).getByRole('group', { name: /Close/ })).toBeInTheDocument();
    expect(within(detail()).getByRole('group', { name: 'More' })).toBeInTheDocument();
  });

  const ended = (extra: Partial<AgendaCard> = {}) => card(820, { title: 'Export check', state: 'running', session_id: 'bg:s1', task_id: 704233,
    state_since: new Date(Date.now() - 12 * 60000 - 7000).toISOString(),
    session: { id: 's1', state: 'blocked', label: 'waiting in chat', quiet: true, summary: ['The export runs again.', 'Tested on the Delcap sample.'] }, ...extra });

  it('the Running line says whole minutes: Running · 12 min, no seconds and no "waiting in chat"', async () => {
    await open([ended()], {}, 820);
    const line = within(detail()).getAllByText(/^Running/)[0];
    expect(line).toHaveTextContent(/^Running · 12 min$/);
    expect(line).not.toHaveTextContent(/waiting in chat|\d+ s\b/);
  });

  it('a card whose session ended its work shows the finish screen: a short report, a duration field and Finish and log; there is no No time and the session never ran /finish alone', async () => {
    const { user, srv } = await open([ended()], {}, 820);
    const rep = await screen.findByTestId('finish-report');
    expect(rep).toHaveTextContent('The session has finished its work.');
    expect(rep).toHaveTextContent('Tested on the Delcap sample.');
    expect(within(detail()).queryByRole('button', { name: /^No time/ })).toBeNull();
    const finish = screen.getByRole('button', { name: 'Finish and log' });
    expect(finish).toBeDisabled();
    await user.type(screen.getByLabelText('Duration'), '1h30');
    await user.click(finish);
    await settle();
    expect(srv.of('/api/time')).toEqual([{ id: 820, minutes: 90 }]); // the card has its own task
    expect(srv.of('/api/start')).toEqual([]);
  });

  it('while the session is still working there is no finish screen', async () => {
    await open([ended({ session: { id: 's1', state: 'working', label: 'working', quiet: false, summary: [] } })], {}, 820);
    expect(screen.queryByTestId('finish-report')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Finish and log' })).toBeNull();
  });
});
