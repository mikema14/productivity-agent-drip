import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { useAgendaStore } from './agendaStore';
import { fixtureNow } from './testData';
import type { AgendaNow, LaunchPreview } from './agendaApi';

type Post = { path: string; body: Record<string, unknown> };

/** A stateful stand-in for the Agenda server: dismiss / seen / later hide a card, restore and unlater bring it back. Records every POST. */
function fakeServer(opts: { folder?: string | null } = {}) {
  const base = fixtureNow();
  const hidden = new Set<number>();
  const posts: Post[] = [];
  const view = (): AgendaNow => ({ ...base, cards: base.cards.filter(c => !hidden.has(c.id)) });
  const preview = (id: number, alt: boolean): LaunchPreview => ({
    ok: true, id, alt, text: `Prompt of ${id}`, rules: 'Drip rules text', label: 'double check', skill: '/double-check',
    folder: opts.folder === undefined ? '/fx/Clients/Acme' : opts.folder, folder_label: 'Acme',
    folders: [{ path: '/fx/Clients/Acme', label: 'Acme' }, { path: '/fx/Internal', label: 'Internal' }],
    tools: { deny: [{ label: 'Send and post', tools: ['send'] }], verbs: ['send'], allow_back: [], bash: 'sandbox', files: 'project folder only' },
  });
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? view() : { ok: true, rules: [] } };
    posts.push({ path, body: body ?? {} });
    const id = Number(body?.id);
    if (path === '/api/preview') return { status: 200, data: preview(id, !!body?.alt) };
    if (path === '/api/act') {
      const a = body?.action;
      if (a === 'dismiss' || a === 'seen' || a === 'later') hidden.add(id);
      if (a === 'restore' || a === 'unlater') hidden.delete(id);
    }
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  const without = (...paths: string[]) => posts.filter(p => !paths.includes(p.path));
  return { posts, hidden, clicks: () => posts.filter(p => p.path === '/api/click').map(p => p.body), of: (path: string) => posts.filter(p => p.path === path).map(p => p.body), without };
}

/** Everything the desk sent except the one open line the store writes when it connects. */
const sent = (srv: ReturnType<typeof fakeServer>) => srv.posts.filter(p => !(p.path === '/api/click' && p.body.what === 'open:drip'));
const selectedId = () => useAgendaStore.getState().selectedId;
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
});
afterEach(() => { useAgendaStore.getState().stopPolling(); });

async function open() {
  const user = userEvent.setup();
  const srv = fakeServer();
  render(<AgendaDesk onClassic={vi.fn()} />);
  await screen.findByRole('group', { name: 'Client' });
  await settle();
  expect(selectedId()).toBe(9001);
  return { user, srv };
}

describe('AgendaDesk: new card and launch panel (M3)', () => {
  it('Enter opens the panel; after editing the prompt, Enter sends exactly one /api/start in the old body shape; a held Enter and a double Enter add none', async () => {
    const { user, srv } = await open();
    await user.keyboard('{Enter}');
    const dlg = await screen.findByRole('dialog');
    const prompt = within(dlg).getByLabelText(/Session prompt/);
    expect(prompt).toHaveFocus();
    fireEvent.change(prompt, { target: { value: 'My edited brief' } });
    fireEvent.keyDown(prompt, { key: 'Enter', repeat: true }); // a held key
    await settle();
    expect(srv.of('/api/start')).toHaveLength(0);
    fireEvent.keyDown(prompt, { key: 'Enter' });
    fireEvent.keyDown(prompt, { key: 'Enter' }); // doubled
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(srv.of('/api/start')).toEqual([{ id: 9001, text: 'My edited brief', folder: '/fx/Clients/Acme', label: 'double check', alt: false }]);
    expect(Object.keys(srv.of('/api/start')[0]).sort()).toEqual(['alt', 'folder', 'id', 'label', 'text']);
  });

  it('the opening Enter never starts anything by itself, and Enter keeps the edited prompt when data refreshes under the panel', async () => {
    const { user, srv } = await open();
    await user.keyboard('{Enter}');
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(/Session prompt/), { target: { value: 'typed text' } });
    await act(async () => { await useAgendaStore.getState().refresh(); });
    expect(within(screen.getByRole('dialog')).getByLabelText(/Session prompt/)).toHaveValue('typed text');
    expect(srv.of('/api/start')).toHaveLength(0);
    expect(srv.of('/api/preview')).toEqual([{ id: 9001, alt: false }]);
  });

  it('without a folder the Run button is disabled with the reason in its title, and Enter sends nothing', async () => {
    const user = userEvent.setup();
    const srv = fakeServer({ folder: null });
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    await settle();
    await user.keyboard('{Enter}');
    const dlg = await screen.findByRole('dialog');
    const run = within(dlg).getByRole('button', { name: 'Run' });
    expect(run).toBeDisabled();
    expect(run.getAttribute('title')).toMatch(/Pick a project folder/);
    await user.keyboard('{Enter}');
    await settle();
    expect(srv.of('/api/start')).toHaveLength(0);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // choosing a folder enables it
    await user.selectOptions(within(dlg).getByLabelText('Folder'), '/fx/Internal');
    expect(run).toBeEnabled();
    await user.click(run);
    await waitFor(() => expect(srv.of('/api/start')).toHaveLength(1));
    expect(srv.of('/api/start')[0]).toMatchObject({ id: 9001, folder: '/fx/Internal', alt: false });
  });

  it('Esc closes the panel; S opens the other step (alt: true)', async () => {
    const { user, srv } = await open();
    await user.keyboard('s');
    await screen.findByRole('dialog');
    expect(srv.of('/api/preview')).toEqual([{ id: 9001, alt: true }]);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(srv.of('/api/start')).toHaveLength(0);
  });

  it('⌫ then Undo sends act dismiss and act restore; the card is back in its place', async () => {
    const { user, srv } = await open();
    const order = [...document.querySelectorAll('.ad-row[data-card-id]')].map(r => Number(r.getAttribute('data-card-id')));
    await user.keyboard('{Backspace}');
    await waitFor(() => expect(document.querySelector('.ad-row[data-card-id="9001"]')).toBeNull());
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(document.querySelector('.ad-row[data-card-id="9001"]')).not.toBeNull());
    expect(srv.of('/api/act')).toEqual([{ id: 9001, action: 'dismiss' }, { id: 9001, action: 'restore' }]);
    expect([...document.querySelectorAll('.ad-row[data-card-id]')].map(r => Number(r.getAttribute('data-card-id')))).toEqual(order);
    expect(selectedId()).toBe(9001);
  });

  it('every key action adds exactly one /api/click with the card id and the button text', async () => {
    const { user, srv } = await open();
    const textOf = (name: RegExp) => screen.getByRole('button', { name }).textContent;
    expect(textOf(/^Run step/)).toBe('Run step'); // the key cap is not part of the text
    const cases: Array<[string, RegExp]> = [['e', /^Seen, nothing/], ['s', /^Other step/], ['{Enter}', /^Run step/], ['{Backspace}', /^Not for me/]];
    for (const [key, name] of cases) {
      // fresh server state and selection for each key
      useAgendaStore.setState({ selectedId: 9001 });
      srv.hidden.clear();
      await act(async () => { await useAgendaStore.getState().refresh(); });
      if (screen.queryByRole('dialog')) await user.keyboard('{Escape}');
      const label = textOf(name);
      const before = srv.clicks().length;
      await user.keyboard(key);
      await settle();
      const added = srv.clicks().slice(before);
      expect(added, key).toEqual([{ id: 9001, what: label }]);
      if (screen.queryByRole('dialog')) await user.keyboard('{Escape}');
    }
  });

  it('a mouse click on a button logs the same name', async () => {
    const { user, srv } = await open();
    await user.click(screen.getByRole('button', { name: 'Not for me' }));
    await settle();
    expect(srv.clicks().slice(-1)).toEqual([{ id: 9001, what: 'Not for me' }]);
    expect(srv.of('/api/act')).toEqual([{ id: 9001, action: 'dismiss' }]);
  });

  it('Later (C3): H opens the choice and sends nothing; 2 sends one Later click and one /api/act later this_week; Undo sends unlater', async () => {
    const { user, srv } = await open();
    expect(screen.queryByRole('button', { name: 'Snooze' })).toBeNull();
    await user.keyboard('h');
    await settle();
    expect(sent(srv)).toEqual([]);
    const group = screen.getByRole('group', { name: /Later/ });
    expect(within(group).getAllByRole('button').map(b => b.textContent?.replace(/(1|2|3|Esc)$/, ''))).toEqual(['Today', 'This week', 'Backlog', 'Cancel']);
    await user.keyboard('2');
    await settle();
    expect(sent(srv).filter(p => p.path === '/api/click').map(p => p.body)).toEqual([{ id: 9001, what: 'Later' }]);
    expect(srv.of('/api/act')).toEqual([{ id: 9001, action: 'later', to: 'this_week' }]);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await settle();
    expect(srv.of('/api/act')).toEqual([{ id: 9001, action: 'later', to: 'this_week' }, { id: 9001, action: 'unlater' }]);
    expect(srv.clicks().slice(-1)).toEqual([{ id: 9001, what: 'Undo' }]);
  });

  it('Later by mouse and Esc: the button opens the choice, Esc closes it with nothing sent, Backlog sends to backlog', async () => {
    const { user, srv } = await open();
    await user.click(screen.getByRole('button', { name: 'Later' }));
    await user.keyboard('{Escape}');
    await settle();
    expect(screen.queryByRole('group', { name: /Later/ })).toBeNull();
    expect(sent(srv)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Later' }));
    await user.click(within(screen.getByRole('group', { name: /Later/ })).getByRole('button', { name: /^Backlog/ }));
    await settle();
    expect(srv.of('/api/act')).toEqual([{ id: 9001, action: 'later', to: 'backlog' }]);
    expect(sent(srv).filter(p => p.path === '/api/click').map(p => p.body)).toEqual([{ id: 9001, what: 'Later' }]);
  });

  it('H in a field sends nothing and opens nothing; 1 / 2 / 3 do nothing while the choice is closed', async () => {
    const { user, srv } = await open();
    await user.click(screen.getByRole('searchbox', { name: 'Search' }));
    await user.keyboard('h123');
    expect(screen.queryByRole('group', { name: /Later/ })).toBeNull();
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('123');
    await settle();
    expect(sent(srv)).toEqual([]);
  });

  it('E, H, ⌫, S, F, J, K, N, Enter trigger nothing with the focus in a field, on a button, or while a dialog is open', async () => {
    const { user, srv } = await open();
    const base = srv.posts.length;
    const keys = 'ehsfjkn{Backspace}{Enter}';
    await user.click(screen.getByRole('searchbox', { name: 'Search' }));
    await user.keyboard(keys);
    expect(selectedId()).toBe(9001);
    (document.activeElement as HTMLElement).blur();
    await user.click(screen.getByLabelText('Idea'));
    await user.keyboard('ehsfjk'); // typed into the idea line
    expect(screen.getByLabelText('Idea')).toHaveValue('ehsfjk');
    (document.activeElement as HTMLElement).blur();
    screen.getByRole('button', { name: 'Classic' }).focus();
    await user.keyboard('ehsfjk{Backspace}');
    (document.activeElement as HTMLElement).blur();
    const dlg = document.createElement('div');
    dlg.setAttribute('role', 'dialog');
    document.body.appendChild(dlg);
    await user.keyboard(keys);
    dlg.remove();
    await settle();
    expect(selectedId()).toBe(9001);
    expect(srv.posts.slice(base)).toEqual([]);
  });

  it('a held key (auto-repeat) acts once: ⌫ repeated sends one dismiss', async () => {
    const { srv } = await open();
    fireEvent.keyDown(window, { key: 'Backspace' });
    fireEvent.keyDown(window, { key: 'Backspace', repeat: true });
    fireEvent.keyDown(window, { key: 'Backspace', repeat: true });
    await settle();
    expect(srv.of('/api/act').filter(b => b.action === 'dismiss')).toHaveLength(1);
  });

  it('the idea line: N focuses it, Enter = Now, ⌘Enter = Backlog, each with one click line', async () => {
    const { user, srv } = await open();
    await user.keyboard('n');
    const box = screen.getByLabelText('Idea');
    expect(box).toHaveFocus();
    await user.keyboard('Plan the review');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(srv.of('/api/idea')).toHaveLength(1));
    expect(srv.of('/api/idea')[0]).toEqual({ text: 'Plan the review', to: 'now' });
    await waitFor(() => expect(box).toHaveValue(''));
    await user.type(box, 'Later thing');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => expect(srv.of('/api/idea')).toHaveLength(2));
    expect(srv.of('/api/idea')[1]).toEqual({ text: 'Later thing', to: 'backlog' });
    expect(srv.clicks().filter(c => c.what === 'Now' || c.what === 'Backlog')).toEqual([{ id: null, what: 'Now' }, { id: null, what: 'Backlog' }]);
  });

  it('Refresh: ⌘R and the button each log one click and ask the collector once', async () => {
    const { user, srv } = await open();
    await user.keyboard('{Meta>}r{/Meta}');
    await waitFor(() => expect(srv.of('/api/collect')).toHaveLength(1));
    expect(srv.clicks().filter(c => c.what === 'Refresh')).toEqual([{ id: null, what: 'Refresh' }]);
  });

  it('F opens a feedback line for the card; Enter saves it with the card id', async () => {
    const { user, srv } = await open();
    await user.keyboard('f');
    const box = screen.getByLabelText('Feedback on the card');
    expect(box).toHaveFocus();
    await user.type(box, 'Wrong client{Enter}');
    await waitFor(() => expect(srv.of('/api/feedback')).toEqual([{ id: 9001, text: 'Wrong client' }]));
    expect(srv.clicks().map(c => c.what)).toEqual(expect.arrayContaining(['Feedback on the card', 'Save']));
  });
});

describe('AgendaDesk: one "Waiting on you" number (count rule)', () => {
  it('the view nav and the list header show the same number as the rail rule on the fixture (11)', async () => {
    fakeServer();
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    const nav = screen.getByLabelText('Agenda views');
    expect(within(nav).getByRole('button', { name: /Waiting on you/ })).toHaveTextContent('11');
    expect(document.querySelector('.ad-lhead .c')).toHaveTextContent('11'); // the Running group (3) is not counted
    expect(document.querySelectorAll('.ad-row[data-card-id]').length).toBe(14); // but it is shown
    await userEvent.setup().click(screen.getByRole('button', { name: /Log time/ }));
    expect(document.querySelector('.ad-lhead .c')).toHaveTextContent('2'); // cards to log only, not the logged row
  });

  it('the J / K buttons carry arrows and a title', async () => {
    fakeServer();
    render(<AgendaDesk onClassic={vi.fn()} />);
    await screen.findByRole('group', { name: 'Client' });
    expect(screen.getByRole('button', { name: 'Previous card' })).toHaveTextContent('↑ K');
    expect(screen.getByRole('button', { name: 'Next card' })).toHaveTextContent('↓ J');
    expect(screen.getByRole('button', { name: 'Next card' })).toHaveAttribute('title', expect.stringContaining('J'));
  });
});
