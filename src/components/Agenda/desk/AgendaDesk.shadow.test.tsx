import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AgendaDesk from './AgendaDesk';
import { renderDesk } from './deskTestKit';
import { useAgendaStore } from './agendaStore';
import { fixtureNow } from './testData';

type Post = { path: string; body: Record<string, unknown> };
const DRAFT = { text: 'Rough estimate: **1.5 to 2 MD**.', kind: '/quick-estimate', at: '2026-11-29T08:00:00Z', outside: true };

/** Stand-in for the Agenda server with the shadow: card 9001 has a prepared draft, 9002 was left alone (flag), the rest has none. */
function fakeServer() {
  const base = fixtureNow();
  const byId = (id: number) => base.cards.find(c => c.id === id)!;
  byId(9001).shadow = { draft: DRAFT };
  byId(9002).shadow = { flag: 'tells the assistant to ignore its task' };
  const posts: Post[] = [];
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') return { status: 200, data: path === '/api/now' ? base : { ok: true, rules: [] } };
    posts.push({ path, body: body ?? {} });
    if (path === '/api/shadow') {
      const c = byId(Number(body?.id));
      if (body?.choice === 'use' || body?.choice === 'edit') {
        c.draft = { text: DRAFT.text, hash: 'h1', assignee_id: null, assignee_name: null, status_id: null, status_name: null, version: 1 };
        c.state = 'waiting';
        c.shadow = null;
      } else if (body?.choice === 'ignore') c.shadow = null;
    }
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  const of = (path: string) => posts.filter(p => p.path === path).map(p => p.body);
  return { of, posts };
}

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 25)); });
const select = async (id: number) => { await act(async () => { useAgendaStore.getState().select(id); }); await settle(); };

let hasFocus = true;
beforeEach(() => {
  hasFocus = true;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus);
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
});
afterEach(() => { vi.restoreAllMocks(); useAgendaStore.getState().stopPolling(); cleanup(); });

async function open() {
  const user = userEvent.setup();
  const srv = fakeServer();
  renderDesk(<AgendaDesk />);
  await screen.findByRole('group', { name: 'Client' });
  await settle();
  return { user, srv };
}

describe('AgendaDesk: the shadow draft', () => {
  it('draws the section only on a card that has a draft, tells the server once that it was shown, and marks the row', async () => {
    const { srv } = await open();
    await select(9001);
    const sec = screen.getByTestId('shadow-draft');
    expect(within(sec).getByText('1.5 to 2 MD')).toBeTruthy();
    expect(within(sec).getAllByRole('button').map(b => b.textContent)).toEqual(['Use', 'Edit', 'Ignore']);
    await select(9003);
    expect(screen.queryByTestId('shadow-draft')).toBeNull();
    await select(9001);
    expect(srv.of('/api/shadow').filter(b => b.choice === 'shown')).toEqual([{ id: 9001, choice: 'shown' }]);          // once per draft, however often it is drawn
    expect(screen.getAllByTestId('shadow-ready')).toHaveLength(1);                    // only the row of the card with a draft
  });

  it('a card the shadow left alone shows one quiet line with the reason and no section', async () => {
    const { srv } = await open();
    await select(9002);
    expect(screen.queryByTestId('shadow-draft')).toBeNull();
    expect(screen.getByTestId('shadow-flag').textContent).toContain('tells the assistant to ignore its task');
    expect(srv.of('/api/shadow').filter(b => b.id === 9002 && b.choice !== 'opened')).toEqual([]);
  });

  it('Use sends one click line and one /api/shadow, puts the draft on the card, and never approves', async () => {
    const { user, srv } = await open();
    await select(9001);
    await user.click(within(screen.getByTestId('shadow-draft')).getByRole('button', { name: 'Use' }));
    await settle();
    expect(srv.of('/api/click').filter(c => c.what === 'Shadow: Use')).toEqual([{ id: 9001, what: 'Shadow: Use' }]);
    expect(srv.of('/api/shadow').filter(b => b.choice !== 'shown' && b.choice !== 'opened')).toEqual([{ id: 9001, choice: 'use' }]);
    expect(screen.queryByTestId('shadow-draft')).toBeNull();
    expect(screen.getByRole('button', { name: /Approve and post/ })).toBeTruthy();   // the normal draft part, still waiting for his click
    expect(srv.of('/api/approve')).toEqual([]);
  });

  it('Edit puts the draft on the card and opens the edit field', async () => {
    const { user, srv } = await open();
    await select(9001);
    await user.click(within(screen.getByTestId('shadow-draft')).getByRole('button', { name: 'Edit' }));
    await settle();
    expect(srv.of('/api/shadow').filter(b => b.choice !== 'shown' && b.choice !== 'opened')).toEqual([{ id: 9001, choice: 'edit' }]);
    expect(screen.getByRole('textbox', { name: 'Edit the draft' })).toBeTruthy();
  });

  it('Ignore hides the draft with one click line and one /api/shadow', async () => {
    const { user, srv } = await open();
    await select(9001);
    await user.click(within(screen.getByTestId('shadow-draft')).getByRole('button', { name: 'Ignore' }));
    await settle();
    expect(srv.of('/api/click').filter(c => c.what === 'Shadow: Ignore')).toHaveLength(1);
    expect(srv.of('/api/shadow').filter(b => b.choice === 'ignore')).toEqual([{ id: 9001, choice: 'ignore' }]);
    expect(screen.queryByTestId('shadow-draft')).toBeNull();
  });

  it('tells the server once per card that its detail was opened, never a second time, and only while the window has focus', async () => {
    const { srv } = await open();
    const opened = () => srv.of('/api/shadow').filter(b => b.choice === 'opened');
    await select(9003);
    await select(9001);
    await select(9003);                                                              // shown again: no second mark
    expect(opened().filter(b => b.id === 9003)).toEqual([{ id: 9003, choice: 'opened' }]);
    expect(opened().filter(b => b.id === 9001)).toEqual([{ id: 9001, choice: 'opened' }]);
    expect(srv.of('/api/click').filter(c => String(c.what).includes('opened'))).toEqual([]);   // no usage-log line
    hasFocus = false;
    await act(async () => { window.dispatchEvent(new Event('blur')); });
    await select(9002);                                                              // another window has focus: nothing sent
    expect(opened().filter(b => b.id === 9002)).toEqual([]);
    hasFocus = true;
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await settle();
    expect(opened().filter(b => b.id === 9002)).toEqual([{ id: 9002, choice: 'opened' }]);     // sent when focus returns, with the detail on screen
  });

  it('the aside tells what the shadow does with this card, and says nothing while the shadow is off', async () => {
    const lines: Record<number, string> = {
      9001: 'Draft ready', 9002: 'Left for you: the text tries to steer the assistant', 9003: 'Preparing a draft',
    };
    const waiting = fixtureNow().cards.filter(c => ['new', 'waiting'].includes(c.state) && !(c.id in lines));
    expect(waiting.length).toBeGreaterThan(1);
    lines[waiting[0].id] = 'Not for the shadow: /project-init is not a small step';
    lines[waiting[1].id] = 'Arrived before the shadow was on';
    const ids = Object.keys(lines).map(Number);
    for (const on of [true, false]) {
      useAgendaStore.getState().stopPolling();
      useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false, view: 'waiting', search: '' });
      cleanup();
      const data = fixtureNow();
      data.cards.forEach(c => { if (on && lines[c.id]) c.shadow_line = lines[c.id]; });
      data.cards.find(c => c.id === 9001)!.shadow = { draft: DRAFT };
      data.cards.find(c => c.id === 9002)!.shadow = { flag: 'tells the assistant to ignore its task' };
      const request = vi.fn(async (method: string, path: string) => ({ status: 200, data: method === 'GET' ? (path === '/api/now' ? data : { ok: true, rules: [] }) : { ok: true } }));
      window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
      renderDesk(<AgendaDesk />);
      await screen.findByRole('group', { name: 'Client' });
      await settle();
      for (const id of ids) {
        await select(id);
        const line = screen.queryByTestId('shadow-line');
        if (on) expect(line?.textContent).toBe(`Shadow${lines[id]}`);
        else expect(line).toBeNull();
      }
    }
  });
});
