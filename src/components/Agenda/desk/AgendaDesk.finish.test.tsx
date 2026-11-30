import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { card, nowOf } from './testData';
import { finishReport } from './deskLogic';
import type { AgendaCard, AgendaNow } from './agendaApi';

/** Batch 1, part B: the card shows what its session said, can be answered in place, and Finish after Approve closes both sides. */

type Post = { path: string; body: Record<string, unknown> };
const SUMMARY = ['The export fails on an empty VAT field.', 'One node changed.', 'The Delcap sample passes.'];
const session = (quiet: boolean, extra: Partial<NonNullable<AgendaCard['session']>> = {}) =>
  ({ id: 's1', state: quiet ? 'blocked' : 'working', label: quiet ? 'waiting in chat' : 'working', name: 'Drip · research', quiet, summary: SUMMARY, ...extra });

function fake(now: AgendaNow) {
  const posts: Post[] = [];
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? now : { ok: true, rules: [] } };
    posts.push({ path, body: body ?? {} });
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { of: (path: string) => posts.filter(p => p.path === path).map(p => p.body), posts };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 25)); });

beforeEach(() => {
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
});
afterEach(() => { useAgendaStore.getState().stopPolling(); cleanup(); });

async function openCard(c: AgendaCard, view: 'waiting' | 'running' | 'log' = 'waiting', extra: Partial<AgendaNow> = {}) {
  const user = userEvent.setup();
  const srv = fake(nowOf([c], extra));
  useAgendaStore.setState({ view });
  renderDesk(<AgendaDesk />);
  await settle();
  await act(async () => { useAgendaStore.getState().select(c.id); });
  await settle();
  return { user, srv };
}

describe('Summary and reply on a running or waiting card', () => {
  it('a running card shows 2 to 3 bullets of the session\'s latest answer', async () => {
    await openCard(card(701, { state: 'running', session_id: 'bg:s1', session: session(true), state_since: new Date().toISOString() }), 'running');
    const box = await screen.findByTestId('session-summary');
    expect(within(box).getAllByRole('listitem').map(l => l.textContent)).toEqual(SUMMARY);
  });

  it('a card with no answer yet shows no summary box', async () => {
    await openCard(card(701, { state: 'running', session_id: 'bg:s1', session: session(true, { summary: [] }), state_since: new Date().toISOString() }), 'running');
    await screen.findAllByText(/^Running/);
    expect(screen.queryByTestId('session-summary')).toBeNull();
  });

  it('a reply typed on a running card goes to /api/start as a reply with only Marek\'s words in `instruction`', async () => {
    const { user, srv } = await openCard(card(701, { state: 'running', session_id: 'bg:s1', session: session(true), state_since: new Date().toISOString() }), 'running');
    const field = await screen.findByLabelText('Reply to the session');
    await user.type(field, 'Use the Delcap sample{Enter}');
    await settle();
    const starts = srv.of('/api/start');
    expect(starts).toHaveLength(1);
    expect(starts[0]).toMatchObject({ id: 701, reply: true, instruction: 'Use the Delcap sample' });
    expect(String(starts[0].instruction).length).toBeLessThan(600);
  });

  it('the reply field takes at most 500 characters, so the session always gets a short message', async () => {
    const { user } = await openCard(card(701, { state: 'running', session_id: 'bg:s1', session: session(true), state_since: new Date().toISOString() }), 'running');
    const field = await screen.findByLabelText('Reply to the session');
    await user.click(field);
    await user.paste('x'.repeat(700));
    expect((field as HTMLInputElement).value).toHaveLength(500);
  });

  it('a session that is still working cannot be answered: the field is locked and says why', async () => {
    const { user, srv } = await openCard(card(701, { state: 'running', session_id: 'bg:s1', session: session(false), state_since: new Date().toISOString() }), 'running');
    const field = await screen.findByLabelText('Reply to the session');
    expect(field).toBeDisabled();
    expect(field).toHaveAttribute('placeholder', expect.stringContaining('working'));
    await user.keyboard('{Enter}');
    expect(srv.of('/api/start')).toHaveLength(0);
  });

  it('a waiting card with a question shows the summary above its answer field', async () => {
    await openCard(card(702, { state: 'waiting', reason: 'Which environment?', session_id: 'bg:s1', session: session(true) }));
    const box = await screen.findByTestId('session-summary');
    expect(within(box).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByLabelText('Your answer')).toBeEnabled();
  });

  it('a waiting card with a draft shows the summary too', async () => {
    await openCard(card(703, {
      state: 'waiting', session_id: 'bg:s1', session: session(true),
      draft: { text: 'Hello', hash: 'h', assignee_id: null, assignee_name: null, status_id: null, status_name: null, version: 1 },
    }));
    expect(await screen.findByTestId('session-summary')).toBeInTheDocument();
  });
});

describe('Finish screen after Approve', () => {
  const approved = (extra: Partial<AgendaCard> = {}) => card(710, {
    state: 'approved', task_id: 697506, title: '#697506 OpenRouter credentials', session_id: 'bg:s1', session: session(true),
    out_link: 'https://es.easy8.com/issues/697506#change-9911', posted: { assignee_name: 'Valeri', status_name: 'In progress' }, ...extra,
  });

  it('shows Posted to Easy8 with a link to the comment, a report of at most 5 lines, a duration field and Finish and log', async () => {
    await openCard(approved(), 'log', { to_log: [approved()] });
    const rep = await screen.findByTestId('finish-report');
    const lines = within(rep).getAllByText(/./, { selector: 'p' });
    expect(lines.length).toBeLessThanOrEqual(5);
    expect(lines[0]).toHaveTextContent('Posted to Easy8 697506 · see comment');
    expect(within(rep).getByRole('link', { name: 'see comment' })).toHaveAttribute('href', 'https://es.easy8.com/issues/697506#change-9911');
    expect(lines.slice(1, 4).map(l => l.textContent)).toEqual(SUMMARY);
    expect(lines[4]).toHaveTextContent('Changed on the task: assignee → Valeri, status → In progress.');
    expect(screen.getByLabelText('Duration')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Finish and log' })).toBeDisabled(); // no duration yet
  });

  it('Finish and log with "2h" sends one /api/time {id, minutes: 120, task}: the server logs one row and tells the session', async () => {
    const { user, srv } = await openCard(approved({ task_id: null, connection_task: '697506' }), 'log', { to_log: [approved({ task_id: null, connection_task: '697506' })] });
    await screen.findByTestId('finish-report');
    const field = screen.getByLabelText('Duration');
    await user.type(field, 'soon');
    expect(screen.getByRole('button', { name: 'Finish and log' })).toBeDisabled();
    expect(screen.getByText(/Write it like 2h, 45m or 1h30/)).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, '2h');
    const finish = screen.getByRole('button', { name: 'Finish and log' });
    expect(finish).toBeEnabled();
    expect(finish).toHaveAttribute('title', 'Finish, log 120 min to 697506 and tell the session');
    await user.click(finish);
    await settle();
    expect(srv.of('/api/time')).toEqual([{ id: 710, minutes: 120, task: '697506' }]);
  });

  it('1h30, 45m, 90 and 2:15 are all understood; more than 10 hours is refused', async () => {
    const { user } = await openCard(approved(), 'log', { to_log: [approved()] });
    await screen.findByTestId('finish-report');
    const field = screen.getByLabelText('Duration');
    const finish = screen.getByRole('button', { name: 'Finish and log' });
    for (const [text, minutes] of [['1h30', 90], ['45m', 45], ['90', 90], ['2:15', 135]] as const) {
      await user.clear(field);
      await user.type(field, text);
      expect(finish, text).toBeEnabled();
      expect(finish).toHaveAttribute('title', expect.stringContaining(`log ${minutes} min`));
    }
    await user.clear(field);
    await user.type(field, '11h');
    expect(finish).toBeDisabled();
  });

  it('the report is the same for a mail card, without a link to Easy8', () => {
    expect(finishReport({ source: 'mail', task_id: null, session: session(true), posted: null })[0]).toMatch(/draft in Outlook/);
    const six = finishReport({ source: 'easy8', task_id: 5, session: session(true, { summary: ['a', 'b', 'c', 'd', 'e'] }), posted: { assignee_name: 'X', status_name: 'Y' } });
    expect(six).toHaveLength(5);
  });
});
