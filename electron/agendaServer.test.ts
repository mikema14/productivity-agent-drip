import { describe, expect, it } from 'vitest';
import { AGENDA_FIXTURE_PORT, AGENDA_FIXTURE_URL, AGENDA_URL, isFixtureMode, startAgenda, PYTHON_CANDIDATES, agendaDir, pickPython, shouldStartAgenda } from './agendaServer';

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
