/**
 * Agenda (Drip v2, R38): Drip starts the Agenda page's local Python server on launch and stops it on quit.
 * The server (agenda/server.py) also exits by itself once Drip is gone (DRIP_AGENDA_PARENT_PID), so nothing
 * stays on the port after a crash. It writes only the new agenda_* tables in Drip's DB.
 */
import { spawn, type ChildProcess } from 'child_process';
import { existsSync, mkdirSync, openSync, closeSync } from 'fs';
import { join } from 'path';
import http from 'http';
import type { AgendaStatus } from '../src/types';

export const AGENDA_PORT = 8766;
export const AGENDA_URL = `http://127.0.0.1:${AGENDA_PORT}/?from=drip`;
/** Fixture mode (dev only): made-up cards from agenda/tests/fixture_server.py, which the developer starts by hand. */
export const AGENDA_FIXTURE_PORT = 8799;
export const AGENDA_FIXTURE_URL = `http://127.0.0.1:${AGENDA_FIXTURE_PORT}/?from=drip`;

/** DRIP_AGENDA_FIXTURE=1 counts only in a dev run; the installed app (isPackaged) ignores it. */
export function isFixtureMode(env: NodeJS.ProcessEnv, isPackaged: boolean): boolean {
  return !isPackaged && env.DRIP_AGENDA_FIXTURE === '1';
}

/** `electron .` sets process.defaultApp; an installed app does not, so the flag is ignored there. */
function fixtureNow(): boolean {
  return isFixtureMode(process.env, !(process as NodeJS.Process & { defaultApp?: boolean }).defaultApp);
}

/** server.py needs Python ≥ 3.10; macOS's own /usr/bin/python3 is 3.9, so it is the last resort. */
export const PYTHON_CANDIDATES = ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3'];

/** Installed Drip runs the Agenda; dev only with DRIP_AGENDA=1; never in tests or the e2e smoke. */
export function shouldStartAgenda(env: NodeJS.ProcessEnv, isPackaged: boolean): boolean {
  if (isFixtureMode(env, isPackaged)) return false; // never the real server next to the fixture
  if (env.DRIP_TEST_MODE === '1' || env.DRIP_E2E === '1') return false;
  return isPackaged || env.DRIP_AGENDA === '1';
}

export function pickPython(exists: (path: string) => boolean = existsSync): string | null {
  return PYTHON_CANDIDATES.find(p => exists(p)) ?? null;
}

/** Packaged: Contents/Resources/agenda (extraResources); dev: <project>/agenda. */
export function agendaDir(isPackaged: boolean, resourcesPath: string, appPath: string): string {
  return isPackaged ? join(resourcesPath, 'agenda') : join(appPath, 'agenda');
}

export interface AgendaPaths {
  dir: string;
  userData: string;
}

let child: ChildProcess | null = null;
let status: AgendaStatus = { state: 'off', url: AGENDA_URL };
let paths: AgendaPaths | null = null;

function ping(timeoutMs = 1500, port = AGENDA_PORT): Promise<boolean> {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: timeoutMs }, res => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

export function startAgenda(p: AgendaPaths): AgendaStatus {
  paths = p;
  if (fixtureNow()) return status; // fixture mode: no real server, ever
  if (child) return status;
  const python = pickPython();
  const server = join(p.dir, 'server.py');
  if (!python || !existsSync(server)) {
    status = { state: 'failed', url: AGENDA_URL, error: !python ? 'Python 3 not found' : `Missing ${server}` };
    return status;
  }
  const data = join(p.userData, 'agenda');
  mkdirSync(data, { recursive: true });
  const logFd = openSync(join(data, 'server.log'), 'a');
  const proc = spawn(python, [server], {
    cwd: p.dir,
    // Own process group: stopAgenda kills the server and a running collector (`claude -p`) together.
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: {
      ...process.env,
      DRIP_AGENDA_DB: join(p.userData, 'productivity.db'),
      DRIP_AGENDA_DATA: data,
      DRIP_AGENDA_PORT: String(AGENDA_PORT),
      DRIP_AGENDA_PARENT_PID: String(process.pid),
    },
  });
  closeSync(logFd);
  child = proc;
  status = { state: 'starting', url: AGENDA_URL };
  proc.on('exit', code => {
    if (child !== proc) return;
    child = null;
    status = { state: 'failed', url: AGENDA_URL, error: `Agenda server stopped (exit ${code ?? 'signal'})` };
  });
  proc.on('error', err => {
    if (child !== proc) return;
    child = null;
    status = { state: 'failed', url: AGENDA_URL, error: err.message };
  });
  return status;
}

/** Current state; 'starting' turns 'ready' once the page answers. */
export async function getAgendaStatus(): Promise<AgendaStatus> {
  if (fixtureNow()) {
    status = (await ping(1500, AGENDA_FIXTURE_PORT))
      ? { state: 'ready', url: AGENDA_FIXTURE_URL }
      : { state: 'failed', url: AGENDA_FIXTURE_URL, error: 'Fixture mode: start agenda/tests/fixture_server.py (port 8799)' };
    return status;
  }
  if (status.state === 'starting' && (await ping())) status = { state: 'ready', url: AGENDA_URL };
  return status;
}

export async function restartAgenda(): Promise<AgendaStatus> {
  if (fixtureNow()) return getAgendaStatus();
  stopAgenda();
  if (paths) startAgenda(paths);
  return getAgendaStatus();
}

export function stopAgenda(): void {
  const proc = child;
  child = null;
  status = { state: 'off', url: AGENDA_URL };
  if (!proc?.pid) return;
  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch {
    try { proc.kill('SIGTERM'); } catch { /* already gone */ }
  }
}
