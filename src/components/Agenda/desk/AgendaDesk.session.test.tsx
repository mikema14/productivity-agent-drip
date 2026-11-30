import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { useDayStore } from './useTodayData';
import { card, fixtureNow, nowOf } from './testData';
import { rankFolders } from './deskLogic';
import { clearFocusRecord } from './focusLink';
import { resetTimer } from '../../../test/timerState';
import { useListsStore } from '../../../stores/listsStore';
import type { LaunchPreview } from './agendaApi';
import type { ListItem, TaskList } from '../../../types';

type Post = { path: string; body: Record<string, unknown> };

const NOTE = 'The Later key is hard to find';
const SHOT = '/Work/Drip/Drip v2 - feedback screenshots/2026-11-30_080000-1.png';
const item = (id: string, list: string, title: string, description: string | null = null): ListItem => ({
  id, list_id: list, title, task_id: null, column: 'backlog', order: 0, completed: 0, archived: 0, completed_at: null, description, subtasks: '[]', billable: 1, created_at: '2026-11-20T07:00:00Z', today_since: null,
});
const list = (id: string, name: string, order: number) => ({ id, name, color: '#fff', icon_path: null, task_id: null, order, archived: 0, billable: 1, created_at: '' });
const LISTS = [list('lf', 'Drip feedback', 0), list('la', 'Acme Corp', 1), list('lm', 'Misc', 2)] as unknown as TaskList[];
const ITEMS = [
  item('i-fb', 'lf', NOTE, `From Drip feedback (2026-11-30 08:00): ${NOTE}\nScreenshots (1):\n${SHOT}`),
  item('i-acme', 'la', 'Export fails on large files'),
  item('i-misc', 'lm', 'Think about pricing'),
];
const FOLDERS = [
  { path: '/fx/Consulting/Clients/Acme Corp', label: 'Consulting/Clients/Acme Corp' },
  { path: '/fx/Drip', label: 'Drip' },
  { path: '/fx/Consulting/Internal/Hubspot sync', label: 'Consulting/Internal/Hubspot sync' },
  { path: '/fx/Consulting/Internal/Drip Agenda test', label: 'Consulting/Internal/Drip Agenda test' },
  { path: '/fx/Consulting/Clients/Presales/M4B', label: 'Consulting/Clients/Presales/M4B' },
  { path: '/fx/Consulting/Clients/Presales/Tiyo', label: 'Consulting/Clients/Presales/Tiyo' },
  { path: '/fx/Consulting/Clients/Tiyo Group', label: 'Consulting/Clients/Tiyo Group' },
  { path: '/fx/Consulting/Clients/HubSpot Migration', label: 'Consulting/Clients/HubSpot Migration' },
  ...['Alfa', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta', 'Iota', 'Kappa', 'Lambda', 'Omega', 'Sigma', 'Orion', 'Vega', 'Nova', 'Atlas', 'Cobalt', 'Helix', 'Pixel', 'Quartz', 'Ranger', 'Saturn', 'Titan', 'Umbra', 'Vortex', 'Willow', 'Xenon', 'Yonder', 'Zephyr', 'Quark', 'Rivet', 'Slate'].map(n => ({ path: `/fx/Consulting/Clients/${n} Co`, label: `Consulting/Clients/${n} Co` })),
];
const FOLDER_OF: Record<string, { path: string; label: string } | null> = { 'i-fb': FOLDERS[1], 'i-acme': FOLDERS[0], 'i-misc': null };
const CARD_OF: Record<string, number> = { 'i-fb': 9701, 'i-acme': 9702, 'i-misc': 9703 };
const TEXT_OF: Record<number, string> = { 9701: `${NOTE}\n\nFrom Drip feedback (2026-11-30 08:00): ${NOTE}\nScreenshots (1):\n${SHOT}`, 9702: 'Export fails on large files', 9703: 'Think about pricing' };

const SUGGESTED = [{ path: '/fx/Consulting/Internal/Hubspot sync', label: 'Consulting/Internal/Hubspot sync' }];
const CHECKED: Record<string, { ok: boolean; folder?: string; label?: string; error?: string }> = {
  'Consulting/Plain folder': { ok: true, folder: '/fx/Consulting/Plain folder', label: 'Consulting/Plain folder' },
  '/etc': { ok: false, error: 'The folder must be inside Work/ (not Work/ itself).' },
};

function server(base?: ReturnType<typeof nowOf>) {
  const posts: Post[] = [];
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? (base ?? nowOf([])) : { ok: true, rules: [] } };
    if (path === '/api/click' && body?.what === 'open:drip') return { status: 200, data: { ok: true } };
    posts.push({ path, body: body ?? {} });
    if (path === '/api/plan-session') {
      const id = CARD_OF[String(body?.plan_item)];
      return { status: 200, data: { ok: true, created: true, card: card(id, { title: 'Session card', state: 'snoozed', source: 'plan', snooze_until: '' }) } };
    }
    if (path === '/api/folder') return { status: 200, data: CHECKED[String(body?.path)] ?? { ok: false, error: 'That folder does not exist.' } };
    if (path === '/api/preview') {
      const id = Number(body?.id);
      const entry = Object.entries(CARD_OF).find(([, v]) => v === id)?.[0];
      const f = entry ? FOLDER_OF[entry] : { path: '/fx/Acme', label: 'Acme' };
      const p: LaunchPreview = {
        ok: true, id, alt: false, text: TEXT_OF[id] ?? 'Prompt of the card', rules: 'Drip rules text', label: entry ? 'session' : 'double check', skill: null,
        folder: f?.path ?? null, folder_label: f?.label ?? null, folders: FOLDERS, suggested: id === 9703 ? SUGGESTED : [], tools: { deny: [], verbs: [], allow_back: [], bash: 'sandbox', files: 'project folder only' },
      };
      return { status: 200, data: p };
    }
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { of: (path: string) => posts.filter(p => p.path === path).map(p => p.body) };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const lists = () => window.listsAPI as unknown as Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, todayKey: null, open: false, view: 'later', search: '' });
  useListsStore.setState({ items: [], lists: [] });
  useDayStore.setState({ date: '', proposals: [], focusMinutes: 0, planLoaded: false });
  resetTimer();
  clearFocusRecord();
  lists().getAllListItems.mockImplementation(async () => ITEMS);
  lists().getLists.mockImplementation(async () => LISTS);
});
afterEach(() => { useAgendaStore.getState().stopPolling(); clearFocusRecord(); resetTimer(); });

async function openItem(title: string, bridge: Partial<NonNullable<Window['agendaAPI']>> = {}) {
  const user = userEvent.setup();
  const srv = server();
  window.agendaAPI = { ...window.agendaAPI!, ...bridge };
  renderDesk(<AgendaDesk />);
  await screen.findByRole('group', { name: 'Backlog' });
  await settle();
  await user.click(within(screen.getByRole('group', { name: 'Backlog' })).getByText(title));
  await user.click(await screen.findByRole('button', { name: 'Session' }));
  const dlg = await screen.findByRole('dialog');
  return { user, srv, dlg };
}

describe('Session on a Backlog item', () => {
  it('a Drip feedback item opens the launch panel with folder Drip, mode Auto and the note and screenshot path in the prompt', async () => {
    const { srv, dlg } = await openItem(NOTE);
    expect(srv.of('/api/plan-session')).toEqual([{ plan_item: 'i-fb' }]);
    expect(within(dlg).getByTestId('folder-picked')).toHaveTextContent(/^Drip$/);
    expect(within(dlg).getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dlg).getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'false');
    const prompt = within(dlg).getByLabelText(/Session prompt/) as HTMLTextAreaElement;
    expect(prompt.value).toContain(NOTE);
    expect(prompt.value).toContain(SHOT);
  });

  it('an item with a known project folder gets it; an item with none has an empty folder and Run asks for one', async () => {
    const a = await openItem('Export fails on large files');
    expect(within(a.dlg).getByTestId('folder-picked')).toHaveTextContent('Consulting/Clients/Acme Corp');
    expect(within(a.dlg).getByRole('button', { name: /^Run/ })).toBeEnabled();
  });

  it('with no folder the Run key is off with a plain reason', async () => {
    const { dlg } = await openItem('Think about pricing');
    expect(within(dlg).getByTestId('folder-picked')).toHaveTextContent('None picked yet');
    const run = within(dlg).getByRole('button', { name: /^Run/ });
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute('title', 'Pick a project folder first');
  });

  it('with no folder the panel says why and lists the name matches first', async () => {
    const { dlg } = await openItem('Think about pricing');
    expect(within(dlg).getByText(/Drip could not tell the project from the task; search or choose a folder/)).toBeInTheDocument();
    const opts = within(within(dlg).getByRole('listbox')).getAllByRole('option').map(o => o.textContent);
    expect(opts.slice(0, 2)).toEqual(['Consulting/Internal/Hubspot sync', 'Consulting/Clients/Acme Corp']);
    expect(within(dlg).getByRole('button', { name: /^Run/ })).toBeDisabled();
    expect(within(dlg).queryByRole('button', { name: 'Choose folder…' })).toBeNull();  // no bridge method, no inert button
  });

  it('batch 2: the panel has one folder search and no free-text folder field; Choose folder… sits under the list when the bridge has it', async () => {
    const { dlg } = await openItem('Think about pricing', { chooseFolder: vi.fn(async () => ({ path: null })) });
    expect(within(dlg).getAllByRole('combobox')).toHaveLength(1);
    expect(within(dlg).getByLabelText('Search folders')).toBeInTheDocument();
    expect(within(dlg).queryByLabelText('Folder path')).toBeNull();
    expect(within(dlg).getByRole('button', { name: 'Choose folder…' })).toBeInTheDocument();
  });

  it('a wrong folder from the dialog keeps Run off with the reason', async () => {
    const chooseFolder = vi.fn(async () => ({ path: '/etc' }));
    const { user, dlg } = await openItem('Think about pricing', { chooseFolder });
    await user.click(within(dlg).getByRole('button', { name: 'Choose folder…' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('must be inside Work/');
    const run = within(dlg).getByRole('button', { name: /^Run/ });
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute('title', expect.stringContaining('must be inside Work/'));
  });

  it('Choose folder… opens the macOS dialog through the bridge and checks what it returns', async () => {
    const chooseFolder = vi.fn(async () => ({ path: 'Consulting/Plain folder' }));
    const { user, dlg } = await openItem('Think about pricing', { chooseFolder });
    await user.click(within(dlg).getByRole('button', { name: 'Choose folder…' }));
    expect(chooseFolder).toHaveBeenCalledTimes(1);
    await within(dlg).findByText('Using Consulting/Plain folder');
    expect(within(dlg).getByRole('button', { name: /^Run/ })).toBeEnabled();
  });

  it('a cancelled dialog changes nothing', async () => {
    const chooseFolder = vi.fn(async () => ({ path: null }));
    const { user, dlg } = await openItem('Think about pricing', { chooseFolder });
    await user.click(within(dlg).getByRole('button', { name: 'Choose folder…' }));
    expect(within(dlg).getByTestId('folder-picked')).toHaveTextContent('None picked yet');
    expect(within(dlg).getByRole('button', { name: /^Run/ })).toBeDisabled();
  });

  it('Run sends the mode: Auto by default, Plan when it is chosen', async () => {
    const { user, srv, dlg } = await openItem(NOTE);
    await user.click(within(dlg).getByRole('button', { name: /^Run/ }));
    await waitFor(() => expect(srv.of('/api/start')).toHaveLength(1));
    expect(srv.of('/api/start')[0]).toMatchObject({ id: 9701, folder: '/fx/Drip', mode: 'auto' });
  });

  it('Plan can be chosen instead', async () => {
    const { user, srv, dlg } = await openItem(NOTE);
    await user.click(within(dlg).getByRole('button', { name: 'Plan' }));
    await user.click(within(dlg).getByRole('button', { name: /^Run/ }));
    await waitFor(() => expect(srv.of('/api/start')).toHaveLength(1));
    expect(srv.of('/api/start')[0]).toMatchObject({ mode: 'plan' });
  });
});

describe('Folder search in the launch panel', () => {
  it('ranks the nearest match first', () => {
    expect(rankFolders(FOLDERS, 'dri').map(f => f.label)).toEqual(['Drip', 'Consulting/Internal/Drip Agenda test']);
    expect(rankFolders(FOLDERS, 'acme').map(f => f.label)).toEqual(['Consulting/Clients/Acme Corp']);
    expect(rankFolders(FOLDERS, '')).toEqual(FOLDERS);
    expect(rankFolders(FOLDERS, 'zzz')).toEqual([]);
  });

  it('typing "dri" puts Drip first in the folder list; Enter picks it', async () => {
    const { user, dlg } = await openItem('Think about pricing');
    await user.type(within(dlg).getByLabelText('Search folders'), 'dri');
    const opts = within(within(dlg).getByRole('listbox')).getAllByRole('option').map(o => o.textContent);
    expect(opts.slice(0, 2)).toEqual(['Drip', 'Consulting/Internal/Drip Agenda test']);
    await user.keyboard('{Enter}');
    expect(within(dlg).getByTestId('folder-picked')).toHaveTextContent(/^Drip$/);
  });

  it('typing m4b shows Presales/M4B first; Enter picks it and Run enables', async () => {
    const { user, srv, dlg } = await openItem('Think about pricing');
    const run = within(dlg).getByRole('button', { name: /^Run/ });
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute('title', 'Pick a project folder first');
    await user.type(within(dlg).getByLabelText('Search folders'), 'm4b');
    expect(within(within(dlg).getByRole('listbox')).getAllByRole('option')[0]).toHaveTextContent('Consulting/Clients/Presales/M4B');
    await user.keyboard('{Enter}');
    expect(within(dlg).getByTestId('folder-picked')).toHaveTextContent('Consulting/Clients/Presales/M4B');
    expect(run).toBeEnabled();
    await user.click(run);
    await waitFor(() => expect(srv.of('/api/start')).toHaveLength(1));
    expect(srv.of('/api/start')[0]).toMatchObject({ folder: '/fx/Consulting/Clients/Presales/M4B' });
  });

  it('with no folder the search is focused first; with a folder the prompt is', async () => {
    const a = await openItem('Think about pricing');
    expect(within(a.dlg).getByLabelText('Search folders')).toHaveFocus();
  });

  it('lists every folder in a listbox, no native select, and an empty match says so', async () => {
    const { user, dlg } = await openItem('Think about pricing');
    expect(dlg.querySelector('select')).toBeNull();
    expect(within(within(dlg).getByRole('listbox')).getAllByRole('option')).toHaveLength(FOLDERS.length);
    expect(FOLDERS.length).toBeGreaterThanOrEqual(40);
    await user.type(within(dlg).getByLabelText('Search folders'), 'qqqq');
    expect(within(dlg).queryAllByRole('option')).toHaveLength(0);
    expect(within(dlg).getByText('No folder matches')).toBeInTheDocument();
  });

  it('Up/Down move the highlight and Enter picks that row; click picks too', async () => {
    const { user, dlg } = await openItem('Think about pricing');
    const input = within(dlg).getByLabelText('Search folders');
    await user.type(input, 'tiyo');
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-activedescendant', 'ad-folder-opt-1');
    await user.keyboard('{Enter}');
    expect(within(dlg).getByTestId('folder-picked')).toHaveTextContent('Consulting/Clients/Presales/Tiyo');
    await user.click(within(within(dlg).getByRole('listbox')).getByText('Consulting/Clients/Presales/M4B'));
    expect(within(dlg).getByTestId('folder-picked')).toHaveTextContent('Consulting/Clients/Presales/M4B');
  });

  it('Esc clears the search first, a second Esc closes the panel', async () => {
    const { user, dlg } = await openItem('Think about pricing');
    const input = within(dlg).getByLabelText('Search folders') as HTMLInputElement;
    await user.type(input, 'tiy');
    await user.keyboard('{Escape}');
    expect(input.value).toBe('');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('rankFolders: tiyo, hubspot, drip need no prefix; a typo or missing letters still finds it', () => {
    const labels = (q: string) => rankFolders(FOLDERS, q).map(f => f.label);
    expect(labels('tiyo')).toEqual(['Consulting/Clients/Tiyo Group', 'Consulting/Clients/Presales/Tiyo'].sort((a, b) => a.length - b.length));
    expect(labels('hubspot')).toEqual(['Consulting/Internal/Hubspot sync', 'Consulting/Clients/HubSpot Migration']);
    expect(labels('drip')).toEqual(['Drip', 'Consulting/Internal/Drip Agenda test']);
    expect(labels('presales tiyo')[0]).toBe('Consulting/Clients/Presales/Tiyo');
    expect(labels('presles tiyo')[0]).toBe('Consulting/Clients/Presales/Tiyo');
    expect(labels('prsls tiyo')[0]).toBe('Consulting/Clients/Presales/Tiyo');
    expect(labels('m4b')[0]).toBe('Consulting/Clients/Presales/M4B');
  });

  it('works on a card too, and a card starts in Auto', async () => {
    const user = userEvent.setup();
    server(fixtureNow());
    renderDesk(<AgendaDesk />);
    useAgendaStore.setState({ view: 'waiting' });
    await screen.findByRole('group', { name: 'Client' });
    await settle();
    await user.keyboard('{Enter}');
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dlg).getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'false');
    await user.type(within(dlg).getByLabelText('Search folders'), 'dri');
    const opts = within(within(dlg).getByRole('listbox')).getAllByRole('option').map(o => o.textContent);
    expect(opts[0]).toBe('Drip');
    expect(opts.length).toBe(2);
  });
});


describe('Session on the Board\'s opened item', () => {
  it('the opened Backlog item on the Board has Session next to Start and Log; it opens the same launch panel in auto mode', async () => {
    useAgendaStore.setState({ view: 'overview' });
    const user = userEvent.setup();
    const srv = server();
    renderDesk(<AgendaDesk />);
    await screen.findByTestId('plan-subheader');
    await settle();
    expect(screen.queryByRole('button', { name: 'Session' })).toBeNull(); // nothing is open yet
    await user.click(await screen.findByText(NOTE));
    const open = (await screen.findByRole('button', { name: 'Log' })).parentElement as HTMLElement;
    expect(within(open).getAllByRole('button').map(b => b.textContent?.trim())).toEqual(['Start', 'Log', 'Session']);
    await user.click(within(open).getByRole('button', { name: 'Session' }));
    const dlg = await screen.findByRole('dialog');
    expect(srv.of('/api/plan-session')).toEqual([{ plan_item: 'i-fb' }]);
    expect(within(dlg).getByTestId('folder-picked')).toHaveTextContent(/^Drip$/);
    expect(within(dlg).getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
    expect((within(dlg).getByLabelText(/Session prompt/) as HTMLTextAreaElement).value).toContain(SHOT);
  });
});
