#!/usr/bin/env node
/**
 * Screenshots + colour-contrast counts of every main screen WITHOUT Electron (phase "Whole Drip", C0; the full walk is C12).
 *
 *   node e2e/screens.mjs [--out cely-c0-before] [--schemes dark] [--sizes 1200x800,800x600]
 *
 * With no `--only` it walks every screen: Waiting on you, Today, Later, Overview (List and Board), History, Now (ready, running,
 * paused, break), Review (list; timeline with the running block), Settings. Besides the contrast count each measurement says
 * whether the PAGE scrolls sideways (`hScroll`: documentElement scrollWidth > clientWidth; boards and tables that scroll inside
 * their own frame at 800 px are by design and are not counted), and each browser context checks once that the colour set follows
 * the operating system's light / dark switch WITHOUT a reload (`modeSwitch` in contrast.json).
 *
 * Safe to run while the installed Drip is open: it starts no Electron and opens no database. It serves the
 * renderer with `DRIP_E2E=1 vite` on port 5199, starts the Agenda FIXTURE server (agenda/tests/fixture_server.py,
 * port 8799, made-up cards, POSTs only logged to a temp file), and drives Playwright Chromium with stubbed bridges
 * (window.timerAPI / logAPI / listsAPI / dashboardAPI / aiAPI / agendaAPI, pattern of src/test/setup.ts). Anything
 * that is not localhost:5199, 127.0.0.1:8799 or a font host is blocked. postTimeEntry is a stub that throws.
 *
 * Output (gitignored): e2e/screenshots/<out>/<screen>-<W>x<H>-<scheme>.png and contrast.json. Contrast = axe-core
 * rule `color-contrast` only: "violations" = number of failing elements, "needsReview" = elements axe could not
 * decide (reported, not counted). The same command re-measures C4 to C12 (`--schemes dark,light`).
 *
 * Never run with DRIP_AGENDA=1 or DRIP_ALLOW_API_WRITES; the script refuses. It only stops processes it started.
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VITE_PORT = 5199;
const FIXTURE_PORT = 8799;
const APP_URL = `http://localhost:${VITE_PORT}/`;
const AXE_DIR = join(ROOT, 'e2e', 'axe');
const AXE_JS = join(AXE_DIR, 'node_modules', 'axe-core', 'axe.min.js');

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const OUT = arg('out', 'cely-c0-before');
const SCHEMES = arg('schemes', 'dark').split(',');
const ONLY_NOW = arg('only', '') === 'now'; // C6: just the four Now states (ready, running, paused, break)
const ONLY_REVIEW = arg('only', '') === 'review'; // C7: Review list, timeline, new entry, templates
const ONLY_C8 = arg('only', '') === 'c8'; // C8: Settings, Plan board (all, one list), new-list window
const ONLY_C9 = arg('only', '') === 'c9'; // C9: Today (a meeting, then a plan item selected)
const ONLY_C10 = arg('only', '') === 'c10'; // C10: Later, Overview (list, one group folded, board)
const ONLY_OFFLINE = arg('only', '') === 'offline'; // C12: the Agenda server is off (as in the smoke): Waiting on you note, Today / Later / Overview with the plan only
const ONLY_C11 = arg('only', '') === 'c11'; // C11: History (the made-up populated week, then this week: zeros)
const ONLY_SHADOW = arg('only', '') === 'shadow'; // the shadow's prepared draft inside a card, and a card it left alone (a row is selected, nothing is pressed)
const ONLY_SESSION = arg('only', '') === 'session'; // Session on a Backlog item: the item with its Session button, the launch panel in plan mode with the folder search
const ONLY_FB = arg('only', '') === 'feedback'; // the feedback loop: sidebar note with screenshots, the Why line in the launch panel, the daily Lessons card, a Drip feedback item in Later
const SIZES = arg('sizes', '1200x800,800x600').split(',').map(s => s.split('x').map(Number));

function fail(msg) {
  console.error(`[screens] ${msg}`);
  process.exit(1);
}

function portFree(port) {
  return new Promise(resolve => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

async function waitUrl(url, ms, what) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try { if ((await fetch(url, { headers: { 'X-Drip': '1' } })).status < 500) return; } catch { /* not yet */ }
    await new Promise(r => setTimeout(r, 300));
  }
  fail(`timed out waiting for ${what}`);
}

/** Bridge stubs, installed before any page script. Unknown methods answer null; `on*` subscriptions are no-ops. */
function bridgeInit(agendaOff) {
  const pad = n => String(n).padStart(2, '0');
  const now = new Date();
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const at = (h, m) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m).toISOString();
  const bridge = impl => new Proxy(impl, {
    get(t, p) {
      if (p in t) return t[p];
      if (typeof p !== 'string' || p === 'then') return undefined;
      if (/^on[A-Z]/.test(p)) return () => () => {};
      return async () => null;
    },
  });
  const tasks = [
    ['990001', 'Acme export fails on large files', 'Acme Corp'],
    ['990002', 'Check the Acme webhook retries', 'Acme Corp'],
    ['990003', 'Comment for the Acme task', 'Acme Corp'],
    ['990004', 'Which environment should the fix go to?', 'Acme Corp'],
    ['704221', 'TEST Drip Agenda - fake task', 'Drip Agenda test'],
  ].map(([task_id, title, project_name]) => ({ task_id, title, project_id: 1, project_name, last_seen_at: at(8, 0) }));
  const sessions = [
    { id: 's1', start_at: at(9, 0), end_at: at(9, 25), duration_minutes: 25, task_id: '990001', source: 'pomodoro', comment: 'Focus session', logged: 0, log_sent_at: null, server_entry_id: null, billable: 1 },
    { id: 's2', start_at: at(9, 30), end_at: at(10, 20), duration_minutes: 50, task_id: '990001', source: 'pomodoro', comment: 'Export workflow, large files', logged: 0, log_sent_at: null, server_entry_id: null, billable: 1 },
    { id: 's3', start_at: at(10, 30), end_at: at(10, 55), duration_minutes: 25, task_id: '990002', source: 'pomodoro', comment: 'Focus session', logged: 1, log_sent_at: at(11, 0), server_entry_id: 1, billable: 1 },
    { id: 's4', start_at: at(11, 0), end_at: at(11, 5), duration_minutes: 5, task_id: null, source: 'break', comment: null, logged: 0, log_sent_at: null, server_entry_id: null, billable: 0 },
  ];
  const adhoc = [
    { id: 'a1', created_at: at(12, 0), date: today, duration_minutes: 30, title: 'Call with the client', task_id: '990003', is_todo: 0, due_date: null, completed: 0, marked_to_log: 1, logged: 0, comment: 'Call with the client', billable: 1, start_time: at(12, 0) },
  ];
  const proposals = [
    { id: 'p1', event_uid: 'e1', title: 'Weekly sync', start_at: at(13, 0), end_at: at(13, 30), duration_minutes: 30, date: today, accepted: 0, dismissed: 0, task_id: null, comment: null, logged: 0, billable: 1 },
    { id: 'p2', event_uid: 'e2', title: 'Daily huddle', start_at: at(9, 30), end_at: at(10, 0), duration_minutes: 30, date: today, accepted: 1, dismissed: 0, task_id: null, comment: null, logged: 1, billable: 1 },
  ];
  const lists = [
    { id: 'l1', name: 'Acme Corp', color: '#3b82f6', icon_path: null, task_id: null, order: 0, archived: 0, billable: 1, created_at: at(8, 0) },
    { id: 'l2', name: 'Internal', color: '#10b981', icon_path: null, task_id: null, order: 1, archived: 0, billable: 0, created_at: at(8, 0) },
    { id: 'l3', name: 'Meeting Inbox', color: '#a855f7', icon_path: null, task_id: null, order: 2, archived: 0, billable: 1, created_at: at(8, 0) },
    { id: 'l4', name: 'Drip feedback', color: '#10b981', icon_path: null, task_id: null, order: 3, archived: 0, billable: 0, created_at: at(8, 0) },
  ];
  const item = (id, list_id, title, task_id, column, order, extra = {}) => ({
    id, list_id, title, task_id, column, order, completed: 0, archived: 0, completed_at: null, description: null,
    subtasks: '[]', billable: 1, created_at: at(7, 0), today_since: column === 'today' ? today : null, ...extra,
  });
  const items = [
    item('i1', 'l1', 'Acme export fails on large files', '990001', 'today', 0),
    item('i2', 'l1', 'Check the Acme webhook retries', '990002', 'today', 1),
    item('i3', 'l2', 'Weekly summary of open client tasks', null, 'today', 2),
    item('i4', 'l1', 'Comment for the Acme task', '990003', 'this_week', 0),
    item('i5', 'l1', 'Which environment should the fix go to?', '990004', 'this_week', 1),
    item('i6', 'l2', 'Update the workflow catalogue', null, 'backlog', 0),
    item('i7', 'l3', 'Estimate the webhook project', null, 'backlog', 1, { description: 'From Leexi call: Webhook project (2026-11-20)' }),
    item('i8', 'l1', 'Archive of old exports', '990005', 'backlog', 2),
    item('i9', 'l2', 'Done earlier', null, 'today', 3, { completed: 1, completed_at: at(9, 0) }),
    item('fb1', 'l4', 'The Later key is hard to find', null, 'backlog', 0, { description: 'From Drip feedback (2026-11-30 08:15): The Later key is hard to find when the list is long.\nScreenshots (2):\n/Work/Drip/Drip v2 - feedback screenshots/2026-11-30_081500-1.png\n/Work/Drip/Drip v2 - feedback screenshots/2026-11-30_081500-2.png' }),
    // the plan items of the fixture server's two deferred cards (agenda/tests/fixture_server.py LATER_CARDS)
    item('fixture-li-1', 'l1', 'Acme pricing update', '990010', 'this_week', 2),
    item('fixture-li-2', 'l2', 'Fixture: Petr wants a short demo of the new workflow', null, 'backlog', 3),
  ];
  const settings = {
    apiBaseUrl: 'https://example.test', apiKey: 'test-key', pomodoroFocus: '25', defaultBillable: 'true',
    show_tray_icon: 'false', sessionEndOverlay: 'true', idleNudgeEnabled: 'true', raycastFocusEnabled: 'false',
    enableBoundaryCheck: 'false', workdayEndTime: '23:59',
  };
  const rank = tasks.map((t, i) => ({ ...t, todayMinutes: i < 2 ? 75 : 0 }));
  window.__tick = null;
  window.timerAPI = bridge({
    getSettings: async k => settings[k] ?? null,
    saveSettings: async () => undefined,
    getSessions: async () => sessions,
    getLastSessionWithTask: async () => sessions[1],
    getIssue: async () => { throw new Error('Issue not found'); },
    postTimeEntry: async () => { throw new Error('screens.mjs: posting is never allowed'); },
    startMainTimer: async () => ({ raycastFocus: false }),
    saveSession: async () => 'new-session',
    getIdleNudgePause: async () => null,
    getDaysSinceLastLog: async () => null,
    fetchCalendarFeed: async () => ({ data: '', fetchedAt: 0, fromCache: true }),
    getMainTimerState: async () => ({ status: 'idle', remainingSeconds: 0, startTime: null }),
    onTimerTick: cb => { window.__tick = cb; return () => {}; },
  });
  window.logAPI = bridge({
    getSessions: async () => sessions,
    getSessionsInRange: async () => sessions,
    getAdhocEntries: async () => adhoc,
    getAdhocEntriesInRange: async () => adhoc,
    getCalendarProposals: async () => proposals,
    getCachedTasks: async () => tasks,
    getCachedTask: async id => tasks.find(t => t.task_id === id) ?? null,
    getRecentTasks: async () => tasks,
    getRankedRecentTasks: async () => rank,
    searchTasks: async () => tasks,
    getTaskMinutesByRange: async () => ({ 990001: 75, 990002: 25, 990010: 40 }),
    getTemplates: async () => [
      { id: 't1', name: 'Weekly sync', task_id: '990003', default_duration: 30, billable: 1, comment: 'Weekly sync with the client', created_at: at(7, 0) },
    ],
    addAdhocEntry: async () => 'new-adhoc',
  });
  window.listsAPI = bridge({
    getLists: async () => lists,
    getArchivedLists: async () => [],
    getListItems: async id => items.filter(i => i.list_id === id),
    getAllListItems: async () => items,
    getBillableForTask: async () => true,
    archiveOldCompleted: async () => 0,
  });
  window.dashboardAPI = bridge({
    getDailyIntentions: async () => null,
    isDayLocked: async () => false,
    getShutdownRitual: async () => null,
    getShutdownReflectionsInRange: async () => [],
    getWeeklySummaries: async () => [],
    getAllTaskPreferences: async () => [],
  });
  window.aiAPI = bridge({});
  // agendaOff (`--only offline`): the Agenda server is not running, as in the smoke test (DRIP_TEST_MODE): status off, every request refused
  window.agendaAPI = agendaOff ? {
    status: async () => ({ state: 'off', url: '' }),
    restart: async () => ({ state: 'off', url: '' }),
    request: async () => ({ status: 503, data: { ok: false, error: 'The Agenda server is not running.' } }),
  } : {
    status: async () => ({ state: 'ready', url: 'http://127.0.0.1:8799/?from=drip' }),
    restart: async () => ({ state: 'ready', url: 'http://127.0.0.1:8799/?from=drip' }),
    request: (method, path, body) => window.__agendaRequest(method, path, body ?? null),
    chooseFolder: async () => ({ path: null }), // the system dialog is not opened in a walk; the button must show
  };
}

async function main() {
  if (process.env.DRIP_ALLOW_API_WRITES !== undefined) fail('DRIP_ALLOW_API_WRITES is set; refusing to run');
  if (process.env.DRIP_AGENDA === '1') fail('DRIP_AGENDA=1 is set (real Agenda server); refusing to run');
  if (!existsSync(AXE_JS)) {
    console.log('[screens] installing axe-core into e2e/axe (once)');
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--prefix', AXE_DIR], { stdio: 'inherit' });
  }
  for (const p of [VITE_PORT, FIXTURE_PORT]) {
    if (!(await portFree(p))) fail(`port ${p} is in use (not started by this script); free it yourself, nothing is killed`);
  }
  const outDir = join(ROOT, 'e2e', 'screenshots', OUT);
  mkdirSync(outDir, { recursive: true });
  const postsLog = join(tmpdir(), `drip-screens-posts-${process.pid}.log`);
  const started = [];
  const spawnOwn = (cmd, args, env) => {
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    started.push(child);
    return child;
  };
  // Only the processes started here, each as its own process group (npx -> vite), also when the script is cut off.
  const stopOwn = () => { for (const c of started) { try { process.kill(-c.pid, 'SIGTERM'); } catch { try { c.kill('SIGTERM'); } catch { /* gone */ } } } };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGPIPE']) process.on(sig, () => { stopOwn(); process.exit(130); });
  process.on('exit', stopOwn);

  const results = [];
  let browser = null;
  try {
    spawnOwn('python3', ['agenda/tests/fixture_server.py'], { DRIP_FIXTURE_POSTS_LOG: postsLog, DRIP_AGENDA_FIXTURE_PORT: String(FIXTURE_PORT), DRIP_FIXTURE_SHADOW: arg('shadow-state', ''), DRIP_FIXTURE_LESSON: ONLY_FB ? '1' : '', DRIP_FIXTURE_PROJECT: '1' });
    spawnOwn('npx', ['vite', '--port', String(VITE_PORT), '--strictPort'], { DRIP_E2E: '1', DRIP_AGENDA_FIXTURE: '1' });
    await waitUrl(`http://127.0.0.1:${FIXTURE_PORT}/api/rules`, 30_000, 'the fixture server');
    await waitUrl(APP_URL, 60_000, 'vite');

    browser = await chromium.launch();
    for (const scheme of SCHEMES) {
      for (const [w, h] of SIZES) {
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: 1 });
        await ctx.route('**/*', route => {
          const u = new URL(route.request().url());
          const ok = u.hostname === 'localhost' && u.port === String(VITE_PORT) || u.hostname === '127.0.0.1' && u.port === String(FIXTURE_PORT)
            || /(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(u.hostname) || u.protocol === 'data:' || u.protocol === 'blob:';
          return ok ? route.continue() : route.abort();
        });
        await ctx.exposeFunction('__agendaRequest', async (method, path, body) => {
          const res = await fetch(`http://127.0.0.1:${FIXTURE_PORT}${path}`, {
            method, headers: { 'X-Drip': '1', ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
            body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
          });
          const text = await res.text();
          let data; try { data = JSON.parse(text); } catch { data = { ok: false, error: text.slice(0, 200) }; }
          return { status: res.status, data };
        });
        await ctx.addInitScript(bridgeInit, ONLY_OFFLINE);
        const page = await ctx.newPage();
        const problems = [];
        page.on('pageerror', e => problems.push(`pageerror: ${e.message} @ ${String(e.stack).split('\n').slice(1, 3).join(' < ').replaceAll(`http://localhost:${VITE_PORT}/`, '')}`));
        await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
        const nav = page.getByRole('navigation', { name: 'Primary' });
        const showNav = page.getByRole('button', { name: 'Show navigation' });
        await nav.or(showNav).waitFor({ timeout: 30_000 });
        await page.addScriptTag({ path: AXE_JS });

        const measure = async name => {
          await page.waitForTimeout(500); // view fade-in + data
          // a click may have scrolled a frame (a countdown cut off at the top at 800 x 600): look from the top
          if (name.startsWith('now-')) await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); });
          await page.screenshot({ path: join(outDir, `${name}-${w}x${h}-${scheme}.png`) });
          // axe cannot read a text background that sits under a gradient ("needs review", not counted), and the shell has
          // decorative ones (a 2% radial glow, tick rulers). For the measurement only, flatten them; screenshots are taken before.
          const r = await page.evaluate(async () => {
            const flat = document.createElement('style');
            flat.textContent = '*, *::before, *::after { background-image: none !important; animation: none !important; }';
            document.head.appendChild(flat);
            try { return await window.axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] } }); } finally { flat.remove(); }
          });
          const bad = r.violations.flatMap(v => v.nodes);
          if (process.env.SCREENS_DEBUG) console.log(JSON.stringify(r.incomplete.map(v => ({ id: v.id, n: v.nodes.length, why: v.nodes.slice(0, 3).map(n => `${n.target.join(' ')} :: ${n.any[0]?.message}`) })), null, 1));
          const sideways = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, bodyScrollWidth: document.body.scrollWidth, bodyClientWidth: document.body.clientWidth }));
          const row = {
            screen: name, size: `${w}x${h}`, scheme, violations: bad.length, needsReview: r.incomplete.flatMap(v => v.nodes).length,
            hScroll: sideways.scrollWidth > sideways.clientWidth || sideways.bodyScrollWidth > sideways.bodyClientWidth, scrollWidth: sideways.scrollWidth, clientWidth: sideways.clientWidth,
            sample: bad.slice(0, 4).map(n => `${n.target.join(' ')} :: ${(n.any[0]?.message || '').slice(0, 110)}`),
          };
          if (name.startsWith('now-')) {
            // C6: the countdown must stay inside its column (ready/break: the 330 px one) and be at least 120 px tall.
            const d = await page.evaluate(() => {
              const t = document.querySelector('[role=timer]');
              if (!t) return null;
              const spans = [...t.querySelectorAll('span')].map(x => x.getBoundingClientRect());
              const right = Math.max(...spans.map(r => r.right));
              const col = t.closest('[data-layout="split"] > div') || t.closest('section') || t.parentElement;
              const colRight = col.getBoundingClientRect().right;
              return { overflowPx: Math.round(Math.max(0, right - colRight)), digitHeight: Math.round(spans[0].height), fontPx: parseFloat(getComputedStyle(t).fontSize) };
            });
            row.digits = d;
            console.log(`[screens]   digits ${JSON.stringify(d)}`);
          }
          results.push(row);
          console.log(`[screens] ${name.padEnd(22)} ${w}x${h} ${scheme.padEnd(5)} contrast violations: ${row.violations} (needs review: ${row.needsReview})${row.hScroll ? `  SIDEWAYS SCROLL ${row.scrollWidth} > ${row.clientWidth}` : ''}`);
        };
        // C5: one sidebar; below 1000 px it is hidden and opens over the content, so open it first when it is not there.
        // Substring on purpose: a place reads "Now 12:40", "Review 12 to log", "Waiting on you 4".
        const go = async label => {
          if (!(await nav.isVisible())) await showNav.click();
          // anchored at the start: the shadow's status line ("... drafts today") is a button of the sidebar too
          await nav.getByRole('button', { name: new RegExp(`^${label}`) }).click();
        };

        // The colour set follows the system switch without a reload (C4 left this as a manual check): flip the emulated scheme and back on this very page.
        {
          const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
          const start = await bg();
          await page.emulateMedia({ colorScheme: scheme === 'dark' ? 'light' : 'dark' });
          await page.waitForTimeout(200);
          const flipped = await bg();
          await page.emulateMedia({ colorScheme: scheme });
          await page.waitForTimeout(200);
          const back = await bg();
          const ok = flipped !== start && back === start;
          results.push({ screen: 'mode-switch', size: `${w}x${h}`, scheme, modeSwitch: { start, flipped, back, ok } });
          console.log(`[screens] mode switch without reload ${w}x${h} ${scheme}: ${ok ? 'OK' : 'FAILED'} (${start} -> ${flipped} -> ${back})`);
          if (!ok) problems.push('the colour set did not follow the system switch without a reload');
        }

        const ONLY_ANY = ONLY_OFFLINE || ONLY_NOW || ONLY_REVIEW || ONLY_C8 || ONLY_C9 || ONLY_C10 || ONLY_C11 || ONLY_SHADOW || ONLY_FB || ONLY_SESSION;
        // Shadow: select (never press) the fixture card that has a prepared draft, then the one the shadow left alone.
        const shadowWalk = async () => {
          await go('Today');
          await page.locator('[data-card-id="9001"]').first().click();
          await page.getByTestId('shadow-draft').waitFor({ timeout: 20_000 });
          await measure('shadow-draft');
          await page.locator('[data-card-id="9002"]').first().click();
          await page.getByTestId('shadow-flag').waitFor({ timeout: 20_000 });
          await measure('shadow-flag');
        };
        // Batch 1: Today as home with the rule suggestion, "Which project?", the new card row with Close and More open, the session's summary and reply on a running and a waiting card, the finish screen after Approve. Rows are only selected; Close, More and a folder are opened or searched, never chosen.
        const batch1Walk = async () => {
          await go('Today');
          await page.getByRole('group', { name: 'Rule suggestion' }).waitFor({ timeout: 20_000 });
          await measure('b1-today');
          await page.locator('[data-card-id="9040"]').first().click();
          await page.getByTestId('which-project').waitFor({ timeout: 20_000 });
          await page.getByRole('option', { name: 'Consulting/Clients/Acme Corp' }).waitFor({ timeout: 20_000 });
          await measure('b1-which');
          await page.locator('[data-card-id="9001"]').first().click();
          {
            // the approved row is ONE row of four buttons at every width (the product owner's check, 30 Nov)
            const tops = await page.evaluate(() => [...document.querySelectorAll('.ad-detail .ad-acts.one button')].map(b => Math.round(b.getBoundingClientRect().top)));
            const oneRow = tops.length === 4 && Math.max(...tops) - Math.min(...tops) <= 2;
            console.log(`[screens] card row ${w}x${h} ${scheme}: ${oneRow ? 'one row' : 'MORE THAN ONE ROW'} (${tops.join(',')})`);
            if (!oneRow) problems.push(`the card row is not one row at ${w}x${h}`);
          }
          await page.getByRole('button', { name: /^Close/ }).first().evaluate(b => b.click()); // a DOM click: at 800x600 the row sits below a long draft, under the properties column
          await page.getByRole('group', { name: /Close/ }).waitFor({ timeout: 20_000 });
          await page.getByRole('button', { name: /^More/ }).first().evaluate(b => b.click());
          await page.getByRole('group', { name: 'More' }).waitFor({ timeout: 20_000 });
          await measure('b1-row');
          await page.keyboard.press('Escape');
          await go('Running');
          await page.locator('[data-card-id="9005"]').first().click();
          await page.getByTestId('session-summary').waitFor({ timeout: 20_000 });
          await measure('b1-running');
          await go('Today');
          await page.locator('[data-card-id="9010"]').first().click();
          await page.getByTestId('session-summary').waitFor({ timeout: 20_000 });
          await measure('b1-question');
          await go('Log time');
          await page.locator('[data-card-id="9020"]').first().click();
          await page.getByTestId('finish-report').waitFor({ timeout: 20_000 });
          await measure('b1-finish');
        };
        // Feedback loop: nothing is saved or run; a note is typed (never sent), the launch panel is opened and left with Esc, rows are only selected.
        const fbWalk = async () => {
          if (!(await nav.isVisible())) await showNav.click();
          await nav.getByRole('button', { name: 'Feedback', exact: true }).click();
          const box = page.getByLabel('Feedback on Drip v2');
          await box.waitFor({ timeout: 20_000 });
          await box.fill('The Later key is hard to find when the list is long');
          await page.evaluate(async () => {
            const make = async (c) => {
              const cv = document.createElement('canvas'); cv.width = 120; cv.height = 80;
              const g = cv.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 120, 80); g.fillStyle = '#ffffff'; g.fillRect(10, 10, 60, 14);
              const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
              return new File([blob], 'shot.png', { type: 'image/png' });
            };
            const dt = new DataTransfer();
            dt.items.add(await make('#4466aa')); dt.items.add(await make('#aa6644'));
            const input = document.querySelector('.ad-fb input');
            input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
          });
          await page.getByAltText('Screenshot 2').waitFor({ timeout: 20_000 });
          await measure('fb-sidebar');
          await box.press('Escape');
          await go('Today');
          await page.locator('[data-card-id="9001"]').first().click();
          await page.getByRole('button', { name: /^Other step/ }).click();
          const dlg = page.getByRole('dialog');
          await dlg.waitFor({ timeout: 20_000 });
          await dlg.getByLabel(/^Why\?/).fill('Acme wants the mail thread first');
          await measure('fb-launch-why');
          await page.keyboard.press('Escape');
          if (await dlg.isVisible()) await page.keyboard.press('Escape');
          await page.locator('[data-card-id="9500"]').first().click();
          await page.getByText('From cards').waitFor({ timeout: 20_000 });
          await measure('fb-lesson');
          await go('Later');
          await page.getByText('The Later key is hard to find').first().click();
          await page.getByText(/Screenshots \(2\)/).waitFor({ timeout: 20_000 });
          await measure('fb-backlog-item');
        };
        // Session: select the Drip feedback item in Later, press Session (it only makes the made-up card and opens the panel), type into the folder search; Esc closes (nothing is run).
        const sessionWalk = async () => {
          await go('Later');
          await page.getByText('The Later key is hard to find').first().click();
          await page.getByRole('button', { name: 'Session', exact: true }).waitFor({ timeout: 20_000 });
          await measure('session-item');
          await page.getByRole('button', { name: 'Session', exact: true }).click();
          const dlg = page.getByRole('dialog');
          await dlg.waitFor({ timeout: 20_000 });
          await dlg.getByRole('button', { name: 'Plan', exact: true }).waitFor();
          // batch 2: one folder search + "Choose folder…"; the old free-text folder field is gone
          await dlg.getByRole('button', { name: 'Choose folder…' }).waitFor({ timeout: 20_000 });
          if ((await dlg.getByLabel('Folder path').count()) !== 0) problems.push(`the launch panel still has a free-text folder field at ${w}x${h}`);
          if ((await dlg.getByRole('combobox').count()) !== 1) problems.push(`the launch panel does not have exactly one folder search at ${w}x${h}`);
          await measure('session-panel');
          await dlg.getByLabel('Search folders').fill('dri');
          await measure('session-folder-search');
          await dlg.getByLabel('Search folders').fill('m4b');
          await measure('session-folder-m4b');
          await page.keyboard.press('Escape');
          // the Board's opened Backlog item: Session next to Start and Log (title click opens it; nothing is started)
          await go('Overview');
          await page.getByTestId('plan-subheader').waitFor({ timeout: 20_000 });
          await page.locator('.ad-scrim').waitFor({ state: 'detached', timeout: 20_000 }).catch(() => {});
          await page.waitForTimeout(500);
          // open the card with the keyboard (Enter on its title, never a mouse click: the hover actions Move to ... sit over the title)
          await page.getByTestId('plan-card-title').filter({ hasText: 'The Later key is hard to find' }).first().focus();
          await page.keyboard.press('Enter');
          await page.getByRole('button', { name: 'Session', exact: true }).waitFor({ timeout: 8_000 }).catch(async e => { await page.screenshot({ path: '/tmp/board-debug2.png' }); throw e; });
          await measure('session-board-item');
        };
        if (ONLY_SESSION) {
          await sessionWalk();
          await ctx.close();
          continue;
        }
        if (ONLY_FB) {
          await fbWalk();
          await ctx.close();
          continue;
        }
        if (ONLY_SHADOW) {
          await shadowWalk();
          await ctx.close();
          continue;
        }
        if (ONLY_OFFLINE) {
          // The same read-only walk as the smoke's `agendaViewWalk`, on the stubbed bridges with the Agenda server off.
          await go('Today');
          await page.locator('section[aria-label="Today"]').waitFor({ timeout: 20_000 });
          await page.getByText(/not answering/).first().waitFor({ timeout: 20_000 });
          await measure('off-today');
          await go('Later');
          await page.locator('section[aria-label="Later"]').waitFor({ timeout: 20_000 });
          await page.getByText(/not answering/).first().waitFor({ timeout: 20_000 });
          await measure('off-later');
          await go('Overview');
          await page.getByTestId('plan-subheader').waitFor({ timeout: 20_000 });
          await measure('off-overview-board');
          await ctx.close();
          continue;
        }
        if (!ONLY_ANY) {
          await go('Today');
          await page.getByText('Fixture: Acme export fails on large files').first().waitFor({ timeout: 20_000 });
          await measure('today-waiting');
          await shadowWalk();
          await batch1Walk();
          await go('Today');
          await page.getByRole('group', { name: 'Meetings' }).waitFor({ timeout: 20_000 });
          await measure('today');
          await go('Later');
          await page.getByRole('group', { name: 'Sleeping' }).waitFor({ timeout: 20_000 });
          await measure('later');
          await go('Overview');
          await page.getByTestId('plan-subheader').waitFor();
          await measure('overview-board');
          await go('History');
          await page.getByTestId('history-row').first().waitFor({ timeout: 20_000 });
          await measure('history');
        }

        // C10: Plan is the Overview's Board now
        const openBoard = async () => {
          await go('Overview');
          await page.getByTestId('plan-subheader').waitFor();
        };

        if (ONLY_C11) {
          // C11: History reads only. The fixture answers the populated week first (the one before this week); one step forward is this week, empty (zeros, a plain note). Nothing is clicked but the arrow.
          await go('History');
          await page.getByTestId('history-row').first().waitFor({ timeout: 20_000 });
          await page.getByRole('button', { name: 'Reopen' }).first().waitFor({ timeout: 20_000 }); // batch 2: shown, never clicked
          await measure('c11-history');
          await page.getByRole('button', { name: 'Next week' }).click();
          await page.getByText('Nothing this week').waitFor({ timeout: 20_000 });
          await measure('c11-history-empty');
          await ctx.close();
          continue;
        }
        if (ONLY_C10) {
          // C10: Later, then the Overview board (batch 1: the Overview is the board only); nothing is moved, dropped or started.
          await go('Later');
          await page.getByRole('group', { name: 'Sleeping' }).waitFor({ timeout: 20_000 });
          await measure('c10-later');
          await go('Overview');
          await page.getByTestId('plan-subheader').waitFor();
          await measure('c10-overview-board');
          await ctx.close();
          continue;
        }
        if (ONLY_C9) {
          // C9: Today on stubbed bridges and the fixture cards; only rows are selected, no button of a detail is pressed.
          await go('Today');
          await page.getByRole('group', { name: 'Meetings' }).waitFor({ timeout: 20_000 });
          await measure('c9-today');
          await page.getByRole('group', { name: 'Planned for today' }).getByRole('option').first().click();
          await page.getByRole('button', { name: 'Move to This week' }).waitFor();
          await measure('c9-today-plan');
          await ctx.close();
          continue;
        }
        if (ONLY_C8) {
          // C8: stubbed bridges only; nothing is saved, moved or created (Settings is not saved, the new-list window is left with Cancel).
          await go('Settings');
          await page.getByRole('heading', { name: 'Settings' }).waitFor();
          await measure('c8-settings');
          await openBoard();
          await measure('c8-plan-all');
          await page.getByRole('button', { name: 'Acme Corp' }).first().click();
          await page.getByRole('button', { name: 'Archive list' }).waitFor();
          await measure('c8-plan-list');
          await page.getByRole('button', { name: 'New list' }).click();
          await page.getByText('Create a new list').waitFor();
          await measure('c8-new-list');
          await page.getByRole('button', { name: 'Cancel', exact: true }).click();
          await ctx.close();
          continue;
        }
        if (ONLY_REVIEW) {
          // C7: all on stubbed bridges; nothing is ticked, typed or logged, the new-entry window is left with Cancel.
          await go('Review');
          await page.getByTestId('review-date').waitFor();
          await measure('review-list');
          await page.getByRole('button', { name: 'Timeline', exact: true }).click();
          await page.getByTestId('review-date').waitFor();
          // the day starts at 00:00; bring the fixture's morning rows into view (a scroll only)
          await page.getByText('09:00', { exact: true }).first().evaluate(el => el.scrollIntoView({ block: 'start' })).catch(() => {});
          await measure('review-timeline');
          await page.getByRole('button', { name: 'List', exact: true }).click();
          await page.getByRole('button', { name: '+ Add entry' }).click();
          await page.getByText('Duration (minutes)').waitFor();
          await measure('review-new');
          await page.getByRole('button', { name: 'Cancel', exact: true }).click();
          await page.getByRole('button', { name: 'Templates', exact: true }).click();
          await page.getByText('Weekly sync with the client').or(page.getByText('Weekly sync').first()).first().waitFor();
          await measure('review-templates');
          await ctx.close();
          continue;
        }
        await go('Now');
        await page.getByTestId('now-pill').filter({ hasText: 'Ready' }).waitFor();
        await measure('now-ready');

        // Running: pick a listed task, begin focus (stubbed main timer), then one tick as main would send it.
        const option = page.getByRole('option').filter({ hasNot: page.getByText('No task ID') }).first();
        if (await option.count()) await option.click();
        await page.getByRole('button', { name: /begin focus/i }).click();
        const boundary = page.getByRole('button', { name: 'Yes, Continue' });
        await boundary.waitFor({ timeout: 1_500 }).then(() => boundary.click(), () => {});
        await page.getByTestId('now-pill').filter({ hasText: 'Focusing' }).waitFor({ timeout: 15_000 });
        await page.evaluate(() => window.__tick && window.__tick(1127));
        await measure('now-running');
        if (!ONLY_NOW) {
          // C7: the running block on Review's timeline (the timer runs on the stubbed main timer; only a view is opened)
          await go('Review');
          await page.getByTestId('review-date').waitFor();
          await page.getByRole('button', { name: 'Timeline', exact: true }).click();
          await page.getByText('In progress...').waitFor({ timeout: 10_000 });
          await page.getByText('In progress...').evaluate(el => el.scrollIntoView({ block: 'center' })).catch(() => {});
          await measure('review-timeline-running');
          await page.getByRole('button', { name: 'List', exact: true }).click();
          await go('Now');
          await page.getByTestId('now-pill').filter({ hasText: 'Focusing' }).waitFor({ timeout: 15_000 });
        }
        {
          // Paused, then Finish (a break is due), then start that break: all with the stubbed main timer, nothing saved.
          await page.getByRole('button', { name: /^pause$/i }).click();
          await page.getByTestId('now-pill').filter({ hasText: 'Paused' }).waitFor({ timeout: 15_000 });
          await measure('now-paused');
          await page.getByRole('button', { name: /^resume$/i }).click();
          await page.getByRole('button', { name: /^finish$/i }).click();
          await page.getByRole('button', { name: /start break/i }).click();
          await page.getByTestId('now-pill').filter({ hasText: 'Break' }).waitFor({ timeout: 15_000 });
          await measure('now-break');
          if (ONLY_NOW) { await ctx.close(); continue; }
        }
        // Leave the running state by reloading (the stubbed main timer keeps no state; Cancel after 5 min asks first).
        await page.reload({ waitUntil: 'domcontentloaded' });
        await nav.or(showNav).waitFor({ timeout: 30_000 });
        await page.addScriptTag({ path: AXE_JS });

        await go('Review');
        await page.getByTestId('review-date').waitFor();
        await measure('review');

        await go('Settings');
        await measure('settings');

        if (problems.length) console.warn(`[screens] ${w}x${h} ${scheme}: ${problems.slice(0, 3).join(' | ')}`);
        await ctx.close();
      }
    }
    const leaked = existsSync(postsLog) ? readFileSync(postsLog, 'utf8').split('\n').filter(Boolean).length : 0;
    console.log(`[screens] fixture POSTs during the run: ${leaked} (made-up server, nothing left the machine)`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    stopOwn();
  }
  writeFileSync(join(outDir, 'contrast.json'), JSON.stringify(results, null, 2) + '\n');
  console.log(`[screens] ${results.length} measurements, ${results.length} screenshots: ${outDir}`);
}

main().catch(e => fail(e.stack || String(e)));
