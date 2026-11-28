import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgendaStore, pollDelay, keepSelection, POLL_BUSY_MS, POLL_IDLE_MS, POLL_CLOSED_MS } from './agendaStore';
import type { AgendaCard, AgendaNow } from './agendaApi';

function card(id: number, state: AgendaCard['state'] = 'new', extra: Partial<AgendaCard> = {}): AgendaCard {
  return {
    id, source: 'easy8', title: `Card ${id}`, who: null, snippet: null, url: null, folder: null, folder_label: null,
    client: false, urgency: 0, trigger: null, suggested_step: null, alt_step: null, state, session_id: null,
    task_id: null, reason: null, draft: null, created_at: null, mail_id: null, out_link: null, step_source: 'rules',
    facts: null, last_time: null, ...extra,
  };
}

function nowOf(cards: AgendaCard[], server: AgendaNow['server'] = {}): AgendaNow {
  return {
    cards, info: [], to_log: [], logged: [], cursor: null, scores: null, server,
    counts: { waiting: cards.filter(c => c.state === 'new' || c.state === 'waiting').length, cards: cards.length, info: 0, to_log: 0 },
    sources: { easy8: { fetched_at: null }, teams: { fetched_at: null }, mail: { fetched_at: null } },
  };
}

function fakeServer(initial: AgendaNow) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  let data = initial;
  const request = vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    calls.push({ method, path, body });
    if (path === '/api/now') return { status: 200, data };
    if (path === '/api/rules') return { status: 200, data: { ok: true, rules: [] } };
    return { status: 200, data: { ok: true } };
  });
  window.agendaAPI = { ...window.agendaAPI!, request: request as unknown as NonNullable<Window['agendaAPI']>['request'] };
  return { calls, set: (d: AgendaNow) => { data = d; } };
}

beforeEach(() => {
  vi.useFakeTimers();
  useAgendaStore.getState().stopPolling();
  useAgendaStore.setState({ now: null, rules: null, error: null, selectedId: null, open: false });
});
afterEach(() => {
  useAgendaStore.getState().stopPolling();
  vi.useRealTimers();
});

describe('agendaStore refresh rhythm', () => {
  it('2.5 s while something works, 10 s otherwise, 60 s when Agenda is closed', () => {
    const idle = nowOf([card(1)]);
    expect(pollDelay(idle, true)).toBe(POLL_IDLE_MS);
    expect(pollDelay(idle, false)).toBe(POLL_CLOSED_MS);
    expect(pollDelay(nowOf([card(1, 'running')]), true)).toBe(POLL_BUSY_MS);
    expect(pollDelay(nowOf([card(1, 'approving')]), true)).toBe(POLL_BUSY_MS);
    expect(pollDelay(nowOf([card(1, 'new', { step_source: 'pending' })]), true)).toBe(POLL_BUSY_MS);
    expect(pollDelay(nowOf([card(1)], { collecting: true }), true)).toBe(POLL_BUSY_MS);
    expect(pollDelay(nowOf([card(1, 'running')]), false)).toBe(POLL_CLOSED_MS);
  });

  it('60 s with Agenda open against a quiet server: only reads and the single open:drip line, no other POST', async () => {
    const srv = fakeServer(nowOf([card(1), card(2, 'waiting')]));
    const store = useAgendaStore.getState();
    store.setOpen(true);
    store.startPolling();
    await store.connect();
    await vi.advanceTimersByTimeAsync(60_000);
    const posts = srv.calls.filter(c => c.method === 'POST');
    expect(posts).toEqual([{ method: 'POST', path: '/api/click', body: { id: null, what: 'open:drip' } }]);
    const gets = srv.calls.filter(c => c.method === 'GET' && c.path === '/api/now');
    expect(gets.length).toBeGreaterThanOrEqual(5); // 10 s rhythm
    expect(srv.calls.every(c => c.method === 'POST' ? c.path === '/api/click' : ['/api/now', '/api/rules'].includes(c.path))).toBe(true);
  });

  it('also stays read-only with something running (2.5 s rhythm)', async () => {
    const srv = fakeServer(nowOf([card(1, 'running')]));
    const store = useAgendaStore.getState();
    store.setOpen(true);
    store.startPolling();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(srv.calls.filter(c => c.method === 'GET' && c.path === '/api/now').length).toBeGreaterThanOrEqual(20);
    expect(srv.calls.filter(c => c.method === 'POST')).toEqual([]);
  });

  it('closed Agenda reads about once a minute and never posts', async () => {
    const srv = fakeServer(nowOf([card(1)]));
    useAgendaStore.getState().startPolling();
    await vi.advanceTimersByTimeAsync(120_000);
    const reads = srv.calls.filter(c => c.path === '/api/now').length;
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(reads).toBeLessThanOrEqual(4);
    expect(srv.calls.filter(c => c.method === 'POST')).toEqual([]);
  });

  it('keeps the last data and shows the error when the server does not answer', async () => {
    fakeServer(nowOf([card(1)]));
    await useAgendaStore.getState().refresh();
    window.agendaAPI = { ...window.agendaAPI!, request: vi.fn(async () => ({ status: 0, data: { ok: false, error: 'The Agenda server does not answer.' } })) as never };
    await useAgendaStore.getState().refresh();
    const s = useAgendaStore.getState();
    expect(s.error).toBe('The Agenda server does not answer.');
    expect(s.now?.cards).toHaveLength(1);
  });
});

describe('selection follows the card id', () => {
  it('keeps the selected card across a refresh and moves to the next one when it vanishes', () => {
    const prev = nowOf([card(1), card(2), card(3)]);
    expect(keepSelection(prev, nowOf([card(1), card(2), card(3)]), 2)).toBe(2);
    expect(keepSelection(prev, nowOf([card(1), card(3)]), 2)).toBe(3);
    expect(keepSelection(prev, nowOf([card(1), card(2)]), 3)).toBe(2);
    expect(keepSelection(prev, nowOf([]), 2)).toBeNull();
    expect(keepSelection(prev, prev, null)).toBeNull();
  });
});
