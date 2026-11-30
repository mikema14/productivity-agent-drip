import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { card, fixtureNow, nowOf } from './testData';
import type { AgendaNow, LaunchPreview } from './agendaApi';

type Post = { path: string; body: Record<string, unknown> };

/** A stand-in for the Agenda server that answers the new feedback calls: a -1 score on Other step / Seen, nothing. Records every POST. */
function fakeServer(base: AgendaNow = fixtureNow()) {
  const posts: Post[] = [];
  const preview = (id: number, alt: boolean): LaunchPreview => ({
    ok: true, id, alt, text: `Prompt of ${id}`, rules: 'Drip rules text', label: 'double check', skill: '/double-check',
    folder: '/fx/Clients/Acme', folder_label: 'Acme', folders: [{ path: '/fx/Clients/Acme', label: 'Acme' }],
    tools: { deny: [{ label: 'Send and post', tools: ['send'] }], verbs: ['send'], allow_back: [], bash: 'sandbox', files: 'project folder only' },
  });
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? base : { ok: true, rules: [] } };
    posts.push({ path, body: body ?? {} });
    if (path === '/api/preview') return { status: 200, data: preview(Number(body?.id), !!body?.alt) };
    if (path === '/api/start') return { status: 200, data: { ok: true, session: 's1', score: { score: body?.alt ? -1 : 1 } } };
    if (path === '/api/act' && body?.action === 'seen') return { status: 200, data: { ok: true, score: { score: -1 } } };
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { of: (path: string) => posts.filter(p => p.path === path).map(p => p.body) };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
const png = (name = 'a.png', type = 'image/png', size = 20) => new File([new Uint8Array(size)], name, { type });

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
});
afterEach(() => { useAgendaStore.getState().stopPolling(); });

async function open(base?: AgendaNow) {
  const user = userEvent.setup();
  const srv = fakeServer(base);
  renderDesk(<AgendaDesk />);
  if (base) await screen.findAllByText('Lessons for the agent', {}, { timeout: 3000 });
  else await screen.findByRole('group', { name: 'Client' });
  await settle();
  return { user, srv };
}

describe('Sidebar feedback with screenshots', () => {
  it('paste and drop attach thumbnails with a counter, the cross removes one, Enter sends the text and the images through /api/feedback', async () => {
    const { user, srv } = await open();
    await user.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name: 'Feedback' }));
    const box = await screen.findByLabelText('Feedback on Drip v2');
    fireEvent.paste(box, { clipboardData: { files: [png('p.png')] } });
    expect(await screen.findByAltText('Screenshot 1')).toBeInTheDocument();
    expect(screen.getByText('1 of 5')).toBeInTheDocument();
    fireEvent.drop(box.parentElement!, { dataTransfer: { files: [png('d.jpg', 'image/jpeg'), png('e.png')] } });
    await screen.findByAltText('Screenshot 3');
    expect(screen.getByText('3 of 5')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove screenshot 2' }));
    expect(screen.queryByAltText('Screenshot 3')).toBeNull();
    expect(screen.getByText('2 of 5')).toBeInTheDocument();
    await user.type(box, 'The Later key is hidden{Enter}');
    await waitFor(() => expect(srv.of('/api/feedback')).toHaveLength(1));
    const body = srv.of('/api/feedback')[0] as { text: string; images: string[]; id?: number };
    expect(body.text).toBe('The Later key is hidden');
    expect(body.id).toBeUndefined();
    expect(body.images).toHaveLength(2);
    expect(body.images[0]).toMatch(/^data:image\/png;base64,/);
    expect(await screen.findByText('Feedback saved.')).toBeInTheDocument();
  });

  it('a sixth image, a gif and a file over 10 MB are refused with a plain note; a screenshot alone can be saved; Esc closes', async () => {
    const { user, srv } = await open();
    await user.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name: 'Feedback' }));
    const box = await screen.findByLabelText('Feedback on Drip v2');
    fireEvent.paste(box, { clipboardData: { files: Array.from({ length: 6 }, (_, i) => png(`${i}.png`)) } });
    await screen.findByText('5 of 5');
    expect(screen.getByRole('alert')).toHaveTextContent('At most 5 images.');
    fireEvent.paste(box, { clipboardData: { files: [png('g.gif', 'image/gif')] } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Only png or jpg'));
    fireEvent.paste(box, { clipboardData: { files: [png('big.png', 'image/png', 10 * 1024 * 1024 + 1)] } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('over 10 MB'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(srv.of('/api/feedback')).toHaveLength(1));
    expect((srv.of('/api/feedback')[0] as { images: string[] }).images).toHaveLength(5);
    await user.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name: 'Feedback' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByLabelText('Feedback on Drip v2')).toBeNull();
  });
});

describe('Why? after a step that was not the suggestion', () => {
  it('Other step shows the optional Why line in the panel; Enter runs and sends the reason after the start; Esc skips it', async () => {
    const { user, srv } = await open();
    await user.keyboard('s');
    const dlg = await screen.findByRole('dialog');
    const why = within(dlg).getByLabelText(/Why\?/);
    await user.type(why, 'Acme wants the mail thread first');
    await user.keyboard('{Escape}'); // skips: the line is cleared, the panel stays
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(why).toHaveValue('');
    await user.type(why, 'Acme wants the mail thread first{Enter}');
    await waitFor(() => expect(srv.of('/api/start')).toHaveLength(1));
    await waitFor(() => expect(srv.of('/api/reason')).toEqual([{ id: 9001, text: 'Acme wants the mail thread first' }]));
  });

  it('with no reason typed the run is not held back and no reason is sent; the plain suggested step shows no Why line', async () => {
    const { user, srv } = await open();
    await user.keyboard('s');
    const dlg0 = await screen.findByRole('dialog');
    await user.click(within(dlg0).getByRole('button', { name: /^Run/ }));
    await waitFor(() => expect(srv.of('/api/start')).toHaveLength(1));
    await settle();
    expect(srv.of('/api/reason')).toHaveLength(0);
    await user.keyboard('{Enter}');
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).queryByLabelText(/Why\?/)).toBeNull();
  });

  it('Nothing to do against the suggestion offers the Why line; Enter saves the reason, Esc skips', async () => {
    const { user, srv } = await open();
    await user.keyboard('e');
    await user.keyboard('1');
    const group = await screen.findByRole('group', { name: 'Why' });
    await user.type(within(group).getByLabelText('Why'), 'It was only a thank you{Enter}');
    await waitFor(() => expect(srv.of('/api/reason')).toEqual([{ id: 9001, text: 'It was only a thank you' }]));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Why' })).toBeNull());
  });
});

describe('The daily Lessons card', () => {
  const lesson = () => card(9500, {
    source: 'lesson', state: 'waiting', title: 'Lessons for the agent', who: 'Drip', step_source: 'rules',
    draft: { text: '- Client mail about an export goes to /inbox first.\n- A thank you is Seen, nothing.', hash: 'a'.repeat(64), assignee_id: null, assignee_name: null, status_id: null, status_name: null },
    lesson_cards: [{ id: 9001, title: 'Export fails' }, { id: 9002, title: 'Thanks' }],
  });

  it('lists the rules and the cards they came from; ⌘↵ approves all, Not for me drops all', async () => {
    const { user, srv } = await open(nowOf([lesson()]));
    expect(await screen.findByText(/goes to \/inbox first/)).toBeInTheDocument();
    expect(screen.getByText(/9001 Export fails/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Not for me/ })).toBeInTheDocument();
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => expect(srv.of('/api/approve')).toEqual([{ id: 9500, hash: 'a'.repeat(64) }]));
    await user.click(screen.getByRole('button', { name: /^Not for me/ }));
    await waitFor(() => expect(srv.of('/api/act')).toEqual([{ id: 9500, action: 'dismiss' }]));
  });
});
