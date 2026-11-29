import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { POST_BLOCKED_MESSAGE, postBlocked } from './postGuard';

describe('post-time-entry guard (D2)', () => {
  it('blocks every build that is not the packaged app, whatever else is set', () => {
    expect(postBlocked(false, {})).toBe(true);
    expect(postBlocked(false, { DRIP_TEST_MODE: '1', DRIP_E2E: '1' })).toBe(true);
    expect(postBlocked(false, { DRIP_ALLOW_API_WRITES: 'true' })).toBe(true); // only the exact value 1 lifts it
    expect(postBlocked(false, { DRIP_ALLOW_API_WRITES: '' })).toBe(true);
  });

  it('lets the packaged app post, and a dev build only with DRIP_ALLOW_API_WRITES=1', () => {
    expect(postBlocked(true, {})).toBe(false);
    expect(postBlocked(false, { DRIP_ALLOW_API_WRITES: '1' })).toBe(false);
  });

  it('the handler in main.ts asks the guard before it builds any request, and answers with the plain message', () => {
    const main = readFileSync(resolve(__dirname, 'main.ts'), 'utf8');
    const start = main.indexOf("ipcMain.handle('post-time-entry'");
    expect(start).toBeGreaterThan(-1);
    const body = main.slice(start, start + 900);
    expect(body.indexOf('postBlocked(app.isPackaged, process.env)')).toBeGreaterThan(-1);
    expect(body.indexOf('postBlocked(')).toBeLessThan(body.indexOf('net.request'));
    expect(body).toContain('POST_BLOCKED_MESSAGE');
    expect(POST_BLOCKED_MESSAGE).toBe('Blocked: posting time entries is disabled in dev builds');
  });
});
