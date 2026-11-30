import { describe, expect, it, vi } from 'vitest';
import { agendaRequest, agendaTimeout, isAllowedAgendaRequest, AGENDA_PORT, AGENDA_FIXTURE_PORT, AGENDA_FIXTURE_URL, AGENDA_URL, isFixtureMode, startAgenda, PYTHON_CANDIDATES, agendaDir, pickPython, shouldStartAgenda } from './agendaServer';

describe('shouldStartAgenda', () => {
  it('starts in the installed app, not in dev unless asked', () => {
    expect(shouldStartAgenda({}, true)).toBe(true);
    expect(shouldStartAgenda({}, false)).toBe(false);
    expect(shouldStartAgenda({ DRIP_AGENDA: '1' }, false)).toBe(true);
  });

  it('never starts under tests or the e2e smoke', () => {
    expect(shouldStartAgenda({ DRIP_TEST_MODE: '1' }, true)).toBe(false);
    expect(shouldStartAgenda({ DRIP_E2E: '1', DRIP_AGENDA: '1' }, false)).toBe(false);
  });
});

describe('pickPython', () => {
  it('prefers Homebrew python (server.py needs 3.10+) and falls back in order', () => {
    expect(pickPython(() => true)).toBe('/opt/homebrew/bin/python3');
    expect(pickPython(p => p === '/usr/bin/python3')).toBe('/usr/bin/python3');
    expect(pickPython(() => false)).toBeNull();
    expect(PYTHON_CANDIDATES.at(-1)).toBe('/usr/bin/python3');
  });
});

describe('agendaDir and URL', () => {
  it('uses Resources/agenda when packaged and <project>/agenda in dev', () => {
    expect(agendaDir(true, '/Applications/Drip.app/Contents/Resources', '/x')).toBe('/Applications/Drip.app/Contents/Resources/agenda');
    expect(agendaDir(false, '/r', '/repo')).toBe('/repo/agenda');
  });

  it('serves only on loopback and tells the page it runs inside Drip', () => {
    expect(AGENDA_URL).toBe('http://127.0.0.1:8766/?from=drip');
  });
});

describe('fixture mode', () => {
  it('in dev DRIP_AGENDA_FIXTURE=1 means no real server and port 8799', () => {
    expect(isFixtureMode({ DRIP_AGENDA_FIXTURE: '1' }, false)).toBe(true);
    expect(shouldStartAgenda({ DRIP_AGENDA_FIXTURE: '1', DRIP_AGENDA: '1' }, false)).toBe(false);
    expect(AGENDA_FIXTURE_PORT).toBe(8799);
    expect(AGENDA_FIXTURE_URL).toBe('http://127.0.0.1:8799/?from=drip');
  });

  it('is ignored in the installed app and when unset', () => {
    expect(isFixtureMode({ DRIP_AGENDA_FIXTURE: '1' }, true)).toBe(false);
    expect(isFixtureMode({}, false)).toBe(false);
    expect(shouldStartAgenda({ DRIP_AGENDA_FIXTURE: '1' }, true)).toBe(true);
  });

  it('startAgenda spawns nothing in fixture mode', () => {
    const prev = { f: process.env.DRIP_AGENDA_FIXTURE, d: (process as { defaultApp?: boolean }).defaultApp };
    process.env.DRIP_AGENDA_FIXTURE = '1';
    (process as { defaultApp?: boolean }).defaultApp = true;
    try {
      expect(startAgenda({ dir: '/nonexistent', userData: '/nonexistent' }).state).toBe('off');
    } finally {
      if (prev.f === undefined) delete process.env.DRIP_AGENDA_FIXTURE; else process.env.DRIP_AGENDA_FIXTURE = prev.f;
      (process as { defaultApp?: boolean }).defaultApp = prev.d;
    }
  });
});

describe('agenda:request (allow-list and target)', () => {
  const ok = () => vi.fn(async () => ({ status: 200, text: '{"ok":true}' }));

  it('refuses a path outside the list and makes no network request', async () => {
    for (const path of ['/api/x', 'http://jinde', '//evil.example/api/now', '/api/now?x=1', '/api/now/', '/', '/api/../etc', '', 5, null, undefined]) {
      const send = ok();
      const res = await agendaRequest('GET', path, undefined, { send });
      expect(res.status, String(path)).toBe(400);
      expect(res.data).toMatchObject({ ok: false });
      expect(send).not.toHaveBeenCalled();
    }
  });

  it('lets History through with an optional week and nothing else (C11)', async () => {
    for (const p of ['/api/history', '/api/history?week=2026-11-23']) expect(isAllowedAgendaRequest('GET', p), p).toBe(true);
    for (const p of ['/api/history?week=x', '/api/history?week=2026-11-23&x=1', '/api/history?x=1', '/api/history/', '/api/history?week=2026-11-23 ', '/api/historyx']) {
      expect(isAllowedAgendaRequest('GET', p), p).toBe(false);
    }
    const send = ok();
    await agendaRequest('GET', '/api/history?week=2026-11-23', undefined, { send, fixture: true });
    expect(send.mock.calls[0][0]).toMatchObject({ method: 'GET', path: '/api/history?week=2026-11-23' });
  });

  it('refuses a method that does not belong to the path, or an unknown method', async () => {
    const send = ok();
    for (const [m, p] of [['POST', '/api/now'], ['GET', '/api/act'], ['PUT', '/api/now'], ['DELETE', '/api/act'], [undefined, '/api/now']] as const) {
      expect((await agendaRequest(m, p, {}, { send })).status).toBe(400);
    }
    expect(send).not.toHaveBeenCalled();
    expect(isAllowedAgendaRequest('GET', '/api/rules')).toBe(true);
    expect(isAllowedAgendaRequest('GET', '/api/notes')).toBe(true);
    expect(isAllowedAgendaRequest('POST', '/api/notes')).toBe(false);
    expect(isAllowedAgendaRequest('POST', '/api/time')).toBe(true);
    expect(isAllowedAgendaRequest('POST', '/api/link')).toBe(true);
    expect(isAllowedAgendaRequest('GET', '/api/link')).toBe(false);
    expect(isAllowedAgendaRequest('POST', '/api/shadow')).toBe(true);
    expect(isAllowedAgendaRequest('POST', '/api/folder')).toBe(true);
    expect(isAllowedAgendaRequest('GET', '/api/folder')).toBe(false);
    expect(isAllowedAgendaRequest('GET', '/api/shadow')).toBe(false);
    expect(isAllowedAgendaRequest('POST', '/api/history')).toBe(false);
  });

  it('sends allowed requests to 127.0.0.1 with X-Drip, on the fixture port in fixture mode', async () => {
    const send = ok();
    await agendaRequest('POST', '/api/act', { id: 7, action: 'dismiss', host: 'evil' }, { send, fixture: false });
    await agendaRequest('GET', '/api/now', undefined, { send, fixture: true });
    const [a, b] = send.mock.calls.map(c => (c as unknown as [Record<string, unknown>])[0]);
    expect(a).toMatchObject({ host: '127.0.0.1', port: AGENDA_PORT, method: 'POST', path: '/api/act' });
    expect((a.headers as Record<string, string>)['X-Drip']).toBe('1');
    expect(JSON.parse(a.body as string)).toEqual({ id: 7, action: 'dismiss', host: 'evil' }); // body is data, never a target
    expect(b).toMatchObject({ host: '127.0.0.1', port: AGENDA_FIXTURE_PORT, method: 'GET', path: '/api/now' });
    expect(b.body).toBeUndefined();
  });

  it('turns a connection error into status 0 with the fixed message', async () => {
    const send = vi.fn(async () => { throw new Error('ECONNREFUSED'); });
    expect(await agendaRequest('GET', '/api/now', undefined, { send })).toEqual({
      status: 0, data: { ok: false, error: 'The Agenda server does not answer.' },
    });
  });

  it('returns the server status and JSON; a non-JSON answer becomes an error object', async () => {
    expect(await agendaRequest('GET', '/api/now', undefined, { send: async () => ({ status: 403, text: '{"error":"Forbidden"}' }) }))
      .toEqual({ status: 403, data: { error: 'Forbidden' } });
    const res = await agendaRequest('GET', '/api/now', undefined, { send: async () => ({ status: 502, text: 'oops' }) });
    expect(res).toEqual({ status: 502, data: { ok: false, error: 'oops' } });
  });

  it('allows 15 s, and 120 s for start, approve and open', () => {
    expect(agendaTimeout('/api/now')).toBe(15_000);
    expect(agendaTimeout('/api/act')).toBe(15_000);
    for (const p of ['/api/start', '/api/approve', '/api/open']) expect(agendaTimeout(p)).toBe(120_000);
  });
});
