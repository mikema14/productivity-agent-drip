import { useSyncExternalStore } from 'react';
import { useTimerStore } from '../../../stores/timerStore';
import { getCurrentDate } from '../../../utils/time';
import { agendaPost, type AgendaCard } from './agendaApi';

/**
 * Focus from a card (Whole Drip C2): the one place between a card and Drip's timer. `startCardFocus` starts the timer
 * on the card's task with the card's title as the session note; the saved session is then joined to the card with one
 * `/api/link {id, kind: 'focus_session', ref}`. The timer store itself is not touched: this file only calls its
 * `startFocus` and `setIntention` and watches it.
 *
 * Which card owns the running timer is one record in localStorage (`drip.agenda.focusCard`), so it survives leaving the
 * Agenda for Now and coming back. The record only counts while the timer is in focus on the same task and was
 * started when the record says, so a focus started elsewhere (Now, a deeplink) is never taken for a card's.
 */

const KEY = 'drip.agenda.focusCard';
const SAME_START_MS = 15_000;

export interface FocusRecord { cardId: number; taskId: string | null; startedAt: number }

// ---------- the record (localStorage, with a memory copy when the browser refuses it) ----------

let memory: string | null = null;
const listeners = new Set<() => void>();

function raw(): string | null {
  try { return localStorage.getItem(KEY); } catch { return memory; }
}

function write(rec: FocusRecord | null): void {
  const text = rec ? JSON.stringify(rec) : null;
  memory = text;
  try {
    if (text === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, text);
  } catch { /* the memory copy is enough for this window */ }
  listeners.forEach(l => l());
}

function parse(text: string | null): FocusRecord | null {
  if (!text) return null;
  try {
    const r = JSON.parse(text) as Partial<FocusRecord>;
    if (typeof r.cardId !== 'number' || typeof r.startedAt !== 'number') return null;
    return { cardId: r.cardId, taskId: typeof r.taskId === 'string' ? r.taskId : null, startedAt: r.startedAt };
  } catch { return null; }
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  window.addEventListener('storage', l);
  return () => { listeners.delete(l); window.removeEventListener('storage', l); };
}

/** For tests: forget the record. */
export function clearFocusRecord(): void { write(null); disarm(); clearPendingLinks(); }

// ---------- which card owns the timer ----------

interface TimerLook { status: string; currentTaskId: string | null; sessionStartTime: Date | null }

/** The card whose focus is running, or null (the record is stale, or the focus did not come from a card). */
export function focusingCardId(rec: FocusRecord | null, t: TimerLook): number | null {
  if (!rec || t.status !== 'focus') return null;
  if ((rec.taskId ?? null) !== (t.currentTaskId ?? null)) return null;
  if (t.sessionStartTime && Math.abs(t.sessionStartTime.getTime() - rec.startedAt) > SAME_START_MS) return null;
  return rec.cardId;
}

/** `24:31` from the timer's seconds. */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export interface FocusLook {
  /** Card that owns the running focus, null = none (or a focus that did not start from a card). */
  cardId: number | null;
  status: 'idle' | 'focus' | 'break';
  /** Minutes the timer will run when a focus starts now. */
  minutes: number;
}

/** What the buttons need: re-renders only when one of these changes, never every second. */
export function useFocusLook(): FocusLook {
  const text = useSyncExternalStore(subscribe, raw);
  const status = useTimerStore(s => s.status);
  const task = useTimerStore(s => s.currentTaskId);
  const started = useTimerStore(s => s.sessionStartTime);
  const minutes = useTimerStore(s => s.durationMinutes);
  const cardId = focusingCardId(parse(text), { status, currentTaskId: task, sessionStartTime: started });
  return { cardId, status: status === 'focus' ? 'focus' : status === 'break' ? 'break' : 'idle', minutes };
}

/** Seconds left on the timer; only the small clock component uses it. */
export const useRemainingSeconds = (): number => useTimerStore(s => s.remainingSeconds);
export const useTimerPaused = (): boolean => useTimerStore(s => s.isPaused);

// ---------- start, and join the saved session to the card ----------

type SaveSession = NonNullable<Window['timerAPI']>['saveSession'];
let restore: (() => void) | null = null;
let watching = false;

function disarm(): void {
  restore?.();
  restore = null;
}

// A link the server could not take (it was not running) waits here and is sent again after the next good read of
// /api/now (`retryPendingLinks`). The server adds a (card, kind, ref) row only once, so a repeat is harmless.
const PENDING_KEY = 'drip.agenda.pendingLinks';
interface PendingLink { cardId: number; ref: string }
let pendingMemory: PendingLink[] = [];
let retrying = false;

function readPending(): PendingLink[] {
  try {
    const list = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as unknown;
    if (Array.isArray(list)) return list.filter((l): l is PendingLink => !!l && typeof (l as PendingLink).cardId === 'number' && typeof (l as PendingLink).ref === 'string');
  } catch { /* fall through to the memory copy */ }
  return pendingMemory;
}

function writePending(list: PendingLink[]): void {
  pendingMemory = list;
  try {
    if (list.length) localStorage.setItem(PENDING_KEY, JSON.stringify(list)); else localStorage.removeItem(PENDING_KEY);
  } catch { /* the memory copy is enough for this window */ }
}

/** For tests: forget every waiting link. */
export function clearPendingLinks(): void { writePending([]); }

/** 'sent' = the server took it (or refused it for good, a 4xx: nothing to retry); 'later' = the server was not there. */
async function post(link: PendingLink): Promise<'sent' | 'later'> {
  const r = await agendaPost('/api/link', { id: link.cardId, kind: 'focus_session', ref: link.ref });
  if (r.ok) return 'sent';
  return r.status === 0 || r.status >= 500 ? 'later' : 'sent';
}

function send(cardId: number, ref: string): void {
  void post({ cardId, ref }).then(result => {
    if (result === 'sent') return;
    console.error('[Agenda] Focus session was saved but not linked to its card; it is sent again when the server answers.');
    const list = readPending();
    if (!list.some(l => l.cardId === cardId && l.ref === ref)) writePending([...list, { cardId, ref }]);
  });
}

/** Send the links that failed before. Called after every good read of /api/now; one at a time, stops at the first failure. */
export async function retryPendingLinks(): Promise<void> {
  if (retrying) return;
  retrying = true;
  try {
    for (const link of readPending()) {
      if ((await post(link)) === 'later') return;
      writePending(readPending().filter(l => !(l.cardId === link.cardId && l.ref === link.ref)));
    }
  } finally { retrying = false; }
}

/** Wrap the bridge's `saveSession` for the length of one card focus: the saved focus session's id is the link's ref. */
function armSaveWrapper(rec: FocusRecord): void {
  disarm();
  const api = window.timerAPI;
  const original = api?.saveSession;
  if (!api || typeof original !== 'function') return;
  const wrapped: SaveSession = async session => {
    const id = await original.call(api, session);
    if (session.source === 'pomodoro' && String(session.task_id ?? '') === String(rec.taskId ?? '') && parse(raw())?.startedAt === rec.startedAt) {
      write(null); // one session, one link: the record is gone before the request leaves
      disarm();
      send(rec.cardId, String(id));
    }
    return id;
  };
  try { api.saveSession = wrapped; } catch { return; }
  restore = () => { try { if (api.saveSession === wrapped) api.saveSession = original; } catch { /* frozen bridge: nothing to undo */ } };
}

/**
 * The timer left focus while the record was still there: either the focus was cancelled (nothing was saved) or the
 * bridge would not take the wrapper. Look for the session this focus saved; no session, no link.
 */
async function afterFocus(watched: TimerLook): Promise<void> {
  const rec = parse(raw());
  if (!rec) return;
  write(null);
  disarm();
  // the record must belong to the focus that was just watched; a stale one (a reload cut its focus off) never links
  if (focusingCardId(rec, watched) !== rec.cardId) return;
  try {
    const sessions = await window.timerAPI.getSessions(getCurrentDate());
    const mine = sessions
      .filter(s => s.source === 'pomodoro' && String(s.task_id ?? '') === String(rec.taskId ?? '') && Math.abs(new Date(s.start_at).getTime() - rec.startedAt) <= SAME_START_MS)
      .sort((a, b) => b.start_at.localeCompare(a.start_at))[0];
    if (mine) send(rec.cardId, String(mine.id));
  } catch (e) {
    console.error('[Agenda] Could not look up the saved focus session:', e);
  }
}

/** Idempotent: one watcher for the whole window, however often the desk is opened. */
export function watchFocusLink(): void {
  if (watching) return;
  watching = true;
  // a record left by a focus that a reload or restart cut off: no focus runs now, so it belongs to nobody
  if (useTimerStore.getState().status !== 'focus') write(null);
  useTimerStore.subscribe((s, prev) => {
    if (prev.status === 'focus' && s.status !== 'focus') void afterFocus(prev);
  });
}

export type CardFocusResult = { ok: true } | { ok: false; error: string };

/**
 * Start the timer on the card's task, on the length the timer had last, with the card's title as the session note.
 * Never while a focus or a break runs (a second timer must not start). A card without a task starts a focus without one.
 */
export async function startCardFocus(card: Pick<AgendaCard, 'id' | 'title' | 'task_id'>): Promise<CardFocusResult> {
  const t = useTimerStore.getState();
  if (t.status === 'focus') return { ok: false, error: 'A focus session is already running. Finish it in Now first.' };
  if (t.status === 'break') return { ok: false, error: 'A break is running. Skip it in Now first.' };
  watchFocusLink();
  const taskId = card.task_id ? String(card.task_id) : null;
  const rec: FocusRecord = { cardId: card.id, taskId, startedAt: Date.now() };
  write(rec);
  armSaveWrapper(rec);
  t.setIntention((card.title ?? '').trim());
  await t.startFocus(taskId ?? undefined);
  if (useTimerStore.getState().status !== 'focus') { // the main timer did not start
    write(null);
    disarm();
    return { ok: false, error: 'The timer did not start.' };
  }
  return { ok: true };
}

/**
 * Focus from a Today plan item that no card is joined to (C9): the same start as a card's, with the item's title as the
 * session note, but no record and no link (there is no card to join the time to). Never while a focus or a break runs.
 */
export async function startPlanFocus(item: { title: string; task_id: string | null }): Promise<CardFocusResult> {
  const t = useTimerStore.getState();
  if (t.status === 'focus') return { ok: false, error: 'A focus session is already running. Finish it in Now first.' };
  if (t.status === 'break') return { ok: false, error: 'A break is running. Skip it in Now first.' };
  t.setIntention((item.title ?? '').trim());
  await t.startFocus(item.task_id ? String(item.task_id) : undefined);
  if (useTimerStore.getState().status !== 'focus') return { ok: false, error: 'The timer did not start.' };
  return { ok: true };
}
