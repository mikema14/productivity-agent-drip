import { describe, expect, it } from 'vitest';
import { AGENDA_URL, PYTHON_CANDIDATES, agendaDir, pickPython, shouldStartAgenda } from './agendaServer';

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
