import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { fixtureNow } from './testData';
import type { AgendaNow } from './agendaApi';

type Post = { path: string; body: Record<string, unknown> };

/** Stand-in for the Agenda server: stateful drafts (hash follows the text), an optional refusal of Approve, records every POST. */
function fakeServer(opts: { reflectEdit?: boolean; approveAnswer?: Record<string, unknown> } = {}) {
  const base = fixtureNow();
  for (const c of base.cards) if (c.draft) c.draft.hash = `hash-${c.id}-v1`;
  const edits = new Map<number, { text: string; hash: string }>();
  const hidden = new Set<number>();
  const posts: Post[] = [];
  const view = (): AgendaNow => ({
    ...base,
    cards: base.cards.filter(c => !hidden.has(c.id)).map(c => {
      const e = edits.get(c.id);
      return e && opts.reflectEdit !== false && c.draft ? { ...c, draft: { ...c.draft, text: e.text, hash: e.hash } } : c;
    }),
  });
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? view() : { ok: true, rules: [] } };
    posts.push({ path, body: body ?? {} });
    const id = Number(body?.id);
    if (path === '/api/draft') {
      const hash = `hash-${id}-v2`;
      edits.set(id, { text: String(body?.text), hash });
      return { status: 200, data: { ok: true, hash } };
    }
    if (path === '/api/approve') return { status: 200, data: opts.approveAnswer ?? { ok: true, item: id, state: 'approved', reason: null } };
    if (path === '/api/act' && body?.action === 'dismiss') hidden.add(id);
    if (path === '/api/preview') {
      return { status: 200, data: { ok: true, id, alt: false, text: `Prompt ${id}`, rules: 'rules', label: 'research', skill: null, folder: '/fx/A', folder_label: 'A', folders: [{ path: '/fx/A', label: 'A' }], tools: {} } };
    }
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  const of = (path: string) => posts.filter(p => p.path === path).map(p => p.body);
  return { posts, of, clicks: () => of('/api/click'), base };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 25)); });
const select = async (id: number) => { await act(async () => { useAgendaStore.getState().select(id); }); await settle(); };
const cmdEnter = '{Meta>}{Enter}{/Meta}';

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
});
afterEach(() => { useAgendaStore.getState().stopPolling(); cleanup(); });

async function open(opts: Parameters<typeof fakeServer>[0] = {}) {
  const user = userEvent.setup();
  const srv = fakeServer(opts);
  renderDesk(<AgendaDesk />);
  await screen.findByRole('group', { name: 'Client' });
  await settle();
  return { user, srv };
}

describe('AgendaDesk: the draft (M4)', () => {
  it('⌘↵ on an Easy8 draft sends one /api/approve with the hash from the data; plain Enter sends nothing; a double ⌘↵ sends one', async () => {
    const { user, srv } = await open();
    await select(9006);
    await user.keyboard('{Enter}');
    await settle();
    expect(srv.of('/api/approve')).toHaveLength(0);
    await user.keyboard(cmdEnter);
    await user.keyboard(cmdEnter);
    await settle();
    expect(srv.of('/api/approve')).toEqual([{ id: 9006, hash: 'hash-9006-v1' }]);
    expect(srv.clicks().filter(c => c.what === 'Approve and post')).toEqual([{ id: 9006, what: 'Approve and post' }]);
    // a held key does nothing either
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true, repeat: true });
    await settle();
    expect(srv.of('/api/approve')).toHaveLength(1);
  });

  for (const reflectEdit of [true, false]) {
    it(`after Edit and Save the next approve sends the hash /api/draft answered (data ${reflectEdit ? 'refreshed' : 'not yet refreshed'})`, async () => {
      const { user, srv } = await open({ reflectEdit });
      await select(9006);
      await user.keyboard('e');
      const field = await screen.findByRole('textbox', { name: 'Edit the draft' });
      expect((field as HTMLTextAreaElement).value).toContain('**upload node**'); // the original Markdown, unchanged
      fireEvent.change(field, { target: { value: 'Short new text' } });
      fireEvent.keyDown(field, { key: 'Enter', metaKey: true }); // in a field: nothing
      await settle();
      expect(srv.of('/api/approve')).toHaveLength(0);
      await user.click(screen.getByRole('button', { name: 'Save edit' }));
      await waitFor(() => expect(srv.of('/api/draft')).toEqual([{ id: 9006, text: 'Short new text' }]));
      await settle();
      expect(screen.queryByRole('textbox', { name: 'Edit the draft' })).toBeNull();
      await user.keyboard(cmdEnter);
      await settle();
      expect(srv.of('/api/approve')).toEqual([{ id: 9006, hash: 'hash-9006-v2' }]);
    });
  }

  it('while the card is in Edit, ⌘↵ approves nothing, also after clicking beside the field; after Cancel it works again', async () => {
    const { user, srv } = await open();
    await select(9006);
    await user.keyboard('e');
    const field = await screen.findByRole('textbox', { name: 'Edit the draft' });
    await user.type(field, ' changed');
    await user.click(screen.getByRole('heading', { name: /Comment for the Acme task/ })); // beside the field: focus leaves it
    expect(field).not.toHaveFocus();
    await user.keyboard(cmdEnter);
    await settle();
    expect(srv.of('/api/approve')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.keyboard(cmdEnter);
    await settle();
    expect(srv.of('/api/approve')).toEqual([{ id: 9006, hash: 'hash-9006-v1' }]);
  });

  it('narrow window: ⌘↵ on the list (draft not on screen) approves nothing; with the detail on screen it approves once', async () => {
    const style = document.createElement('style');
    style.textContent = ".ad-app[data-pane='list'] .ad-detail { display: none; }"; // what the container query does below 760 px
    document.head.appendChild(style);
    try {
      const { user, srv } = await open();
      await select(9006);
      await user.keyboard(cmdEnter);
      await settle();
      expect(srv.of('/api/approve')).toHaveLength(0);
      await user.click(document.querySelector('.ad-row[data-card-id="9006"]') as HTMLElement); // opens the detail
      await user.keyboard(cmdEnter);
      await settle();
      expect(srv.of('/api/approve')).toEqual([{ id: 9006, hash: 'hash-9006-v1' }]);
    } finally { style.remove(); }
  });

  it('Teams and idea cards have no Approve and ⌘↵ sends nothing; Copy reply (Copy text on an idea) puts draft.plain on the clipboard', async () => {
    const { user, srv } = await open();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    for (const id of [9008, 9009]) {
      await select(id);
      expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
      await user.keyboard(cmdEnter);
      await settle();
      const plain = srv.base.cards.find(c => c.id === id)!.draft!.plain!;
      await user.click(screen.getByRole('button', { name: id === 9008 ? 'Copy reply' : 'Copy text' }));
      await settle();
      expect(writeText).toHaveBeenLastCalledWith(plain);
    }
    expect(srv.of('/api/approve')).toHaveLength(0);
    expect(srv.clicks().filter(c => c.what === 'Copy reply' || c.what === 'Copy text').map(c => c.what)).toEqual(['Copy reply', 'Copy text']);
    // the idea's table draft is shown formatted; the copy is the plain text
    expect(srv.base.cards.find(c => c.id === 9009)!.draft!.plain).not.toContain('|');
  });

  it('batch 2: a Teams or mail draft never says Sent or Send; it offers Copy reply and Close, and Close closes like the old button', async () => {
    const { user, srv } = await open();
    await select(9008); // Teams draft
    expect(screen.getByRole('button', { name: 'Copy reply' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    for (const bad of [/Sent in Teams/, /Sent by mail/, /^Send/]) expect(screen.queryByRole('button', { name: bad })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await settle();
    expect(srv.of('/api/act')).toEqual([{ id: 9008, action: 'done' }]);  // the same action the old "Sent in Teams" sent
    expect(srv.clicks().slice(-1)).toEqual([{ id: 9008, what: 'Close' }]);
    await select(9007); // mail draft
    expect(screen.getByRole('button', { name: 'Copy reply' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Approve and create draft in Outlook/ })).toBeTruthy();
    for (const bad of [/Sent in Teams/, /Sent by mail/, /^Send/]) expect(screen.queryByRole('button', { name: bad })).toBeNull();
  });

  it('batch 2: a draft card has More with Start a session and Focus; Start a session opens the launch panel for that card', async () => {
    const { user, srv } = await open();
    await select(9008);
    expect(screen.queryByRole('button', { name: 'Start a session' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'More' }));
    const group = screen.getByRole('group', { name: 'More' });
    expect(within(group).getByRole('button', { name: 'Focus' })).toBeTruthy();
    await user.click(within(group).getByRole('button', { name: 'Start a session' }));
    await screen.findByRole('dialog');
    expect(srv.of('/api/preview')).toEqual([{ id: 9008, alt: false }]);
    expect(srv.clicks().slice(-1)).toEqual([{ id: 9008, what: 'Start a session' }]);
    expect(srv.of('/api/start')).toHaveLength(0);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // the labels of batch 2 check 6 are unchanged
    expect(screen.getByRole('button', { name: 'Copy reply' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('a refused Approve ({ok: false, reason}) shows the reason in full at the button and the card stays', async () => {
    const reason = 'The draft still has notes for you or gaps [?]. Edit it, then approve. ' + 'More detail '.repeat(12).trim();
    const { user, srv } = await open({ approveAnswer: { ok: false, item: 9006, state: 'waiting', reason } });
    await select(9006);
    await user.click(screen.getByRole('button', { name: 'Approve and post' }));
    const alert = await screen.findByText(`Not approved: ${reason}`);
    expect(alert).toHaveAttribute('role', 'alert');
    expect(srv.of('/api/approve')).toHaveLength(1);
    expect(document.querySelector('.ad-row[data-card-id="9006"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Approve and post' })).toBeEnabled();
  });

  it('a draft with **bold**, a list and a table shows no ** and no |---; Edit still has the original text', async () => {
    const { user } = await open();
    await select(9006);
    const doc = document.querySelector('.ad-doc .db') as HTMLElement;
    expect(doc.textContent).not.toContain('**');
    expect(doc.textContent).not.toContain('|---');
    expect(doc.textContent).not.toContain('|');
    expect(doc.querySelector('strong')?.textContent).toBe('upload node');
    expect(doc.querySelectorAll('li').length).toBe(3);
    expect(doc.querySelectorAll('table tr').length).toBe(3);
    await user.keyboard('e');
    expect(await screen.findByRole('textbox', { name: 'Edit the draft' })).toHaveValue(useAgendaStore.getState().now!.cards.find(c => c.id === 9006)!.draft!.text);
  });

  it('Reply sends /api/start with the exact text of today\'s page; the question answers the same way; Enter sends once', async () => {
    const { user, srv } = await open();
    await select(9006);
    await user.keyboard('r');
    const field = await screen.findByRole('textbox', { name: 'What should the session change' });
    await user.type(field, 'add the Excel variant');
    await user.keyboard('{Enter}{Enter}');
    await settle();
    const d9006 = srv.base.cards.find(c => c.id === 9006)!;
    expect(srv.of('/api/start')).toEqual([{ id: 9006, reply: true, instruction: 'add the Excel variant', prompt: `\n\nMarek's instruction: add the Excel variant\n\nPrevious draft:\n${d9006.draft!.text}` }]);
    expect(srv.clicks().filter(c => c.what === 'Redo')).toHaveLength(1);

    await select(9010);
    const answer = screen.getByRole('textbox', { name: 'Your answer' });
    expect(answer).not.toHaveFocus(); // selecting a card never grabs the keyboard
    await user.type(answer, 'staging');
    await user.keyboard('{Enter}');
    await settle();
    const q = srv.base.cards.find(c => c.id === 9010)!;
    expect(srv.of('/api/start')[1]).toEqual({ id: 9010, reply: true, instruction: 'staging', prompt: `\n\nMarek's instruction: staging\n\nYour question was: ${q.reason}` });
  });

  it('R, E and C do nothing in a field; C opens the chat of a draft, a question and a stuck card', async () => {
    const { user, srv } = await open();
    await select(9006);
    await user.keyboard('r');
    const field = await screen.findByRole('textbox', { name: 'What should the session change' });
    await user.type(field, 'ec re');
    expect(field).toHaveValue('ec re');
    expect(screen.queryByRole('textbox', { name: 'Edit the draft' })).toBeNull();
    expect(srv.of('/api/open')).toHaveLength(0);
    await user.keyboard('{Escape}');
    for (const id of [9006, 9010, 9011]) {
      await select(id);
      if (document.activeElement && document.activeElement !== document.body) (document.activeElement as HTMLElement).blur();
      await user.keyboard('c');
      await settle();
    }
    expect(srv.of('/api/open')).toEqual([{ id: 9006 }, { id: 9010 }, { id: 9011 }]);
    expect(srv.clicks().filter(c => c.what === 'Open chat')).toHaveLength(3);
  });

  it('a stuck card has Try again (through the launch panel) and Ignore; Cancel and Esc in the panel send one "Cancel" click each', async () => {
    const { user, srv } = await open();
    await select(9011);
    await user.keyboard('{Enter}');
    await screen.findByRole('dialog');
    expect(srv.of('/api/preview')).toEqual([{ id: 9011, alt: false }]);
    expect(srv.clicks().slice(-1)).toEqual([{ id: 9011, what: 'Try again' }]);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(srv.clicks().filter(c => c.what === 'Cancel')).toEqual([{ id: 9011, what: 'Cancel' }]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    const dlg2 = await screen.findByRole('dialog');
    await user.click(within(dlg2).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(srv.clicks().filter(c => c.what === 'Cancel')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Ignore' }));
    await settle();
    expect(srv.of('/api/act')).toEqual([{ id: 9011, action: 'dismiss' }]);
    expect(srv.clicks().slice(-1)).toEqual([{ id: 9011, what: 'Ignore' }]);
    expect(srv.of('/api/start')).toHaveLength(0);
  });

  it('a running card shows the live time; a posting card shows its state without buttons', async () => {
    await open();
    await select(9005);
    expect(screen.getByTestId('elapsed').textContent).toMatch(/^\d+ (s|min)/);
    expect(within(screen.getByRole('region', { name: 'Detail' })).getByText(/^Running/)).toBeInTheDocument();
    await select(9013);
    expect(within(screen.getByRole('region', { name: 'Detail' })).getAllByText(/Posting to Easy8/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
  });
});
