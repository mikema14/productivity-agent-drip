import { useCallback, useEffect, useRef, useState } from 'react';
import { agendaPost, logClick, type AgendaCard, type LaunchPreview } from './agendaApi';
import { useAgendaStore } from './agendaStore';
import { ACT, LABEL, type ActKind } from './deskActions';
import type { ToastState } from './Toast';

interface Reply { ok?: boolean; error?: string; message?: string; item?: unknown; list?: string }

const TOAST_MS = 3200;
const TOAST_UNDO_MS = 8000;
const TOAST_ERR_MS = 6000;

export interface LaunchState { card: AgendaCard; preview: LaunchPreview }

type Result = { ok: true; data: unknown } | { ok: false; error: string };

/** The problem to show, or null when the call worked (the server also answers `{ok: false}` with status 200). */
function problem(r: Result, fallback: string): string | null {
  if (!r.ok) return r.error || fallback;
  const d = r.data as Reply | null;
  return d && d.ok === false ? d.message || d.error || fallback : null;
}

/**
 * Every write of the desk screen in one place: the card actions (with Undo), the launch panel, the idea line, Refresh
 * and feedback. A click and its key call the same function, and each function sends exactly one `/api/click` (the
 * button text, with the card id) before its request. Bodies are those of today's page. A second call for the same card
 * while the first is under way is dropped (a held or doubled key never makes two requests).
 */
export function useDeskActions(onUndone: (id: number) => void) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const [launch, setLaunch] = useState<LaunchState | null>(null);
  const [feedback, setFeedback] = useState<{ id: number | null } | null>(null);
  const [busyIds, setBusyIds] = useState<number[]>([]);
  const inflight = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const serial = useRef(0);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const say = useCallback((message: string, opts: { error?: boolean; undoId?: number } = {}) => {
    const key = ++serial.current;
    setToast({ key, message, error: opts.error, undoId: opts.undoId });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(
      () => setToast(t => (t && t.key === key ? null : t)),
      opts.error ? TOAST_ERR_MS : opts.undoId !== undefined ? TOAST_UNDO_MS : TOAST_MS,
    );
  }, []);

  const once = useCallback(async (key: string, id: number | null, fn: () => Promise<void>) => {
    if (inflight.current.has(key)) return;
    inflight.current.add(key);
    if (id !== null) setBusyIds(b => [...b, id]);
    try { await fn(); } finally {
      inflight.current.delete(key);
      if (id !== null) setBusyIds(b => { const i = b.indexOf(id); return i < 0 ? b : [...b.slice(0, i), ...b.slice(i + 1)]; });
    }
  }, []);

  const reload = () => useAgendaStore.getState().refresh();

  /** Seen, nothing / Snooze / Not for me. */
  const act = useCallback((card: AgendaCard, kind: ActKind) => once(`act${card.id}`, card.id, async () => {
    const a = ACT[kind];
    await logClick(card.id, a.label);
    const err = problem(await agendaPost<Reply>('/api/act', { id: card.id, action: a.action }), 'That did not work.');
    if (err) say(err, { error: true });
    else say(a.toast, a.undo ? { undoId: card.id } : {});
    await reload();
  }), [once, say]);

  /** Undo in the toast: only a card that was hidden (Not for me, Seen, nothing) comes back. */
  const undo = useCallback((id: number) => once(`undo${id}`, id, async () => {
    await logClick(id, LABEL.undo);
    const err = problem(await agendaPost<Reply>('/api/act', { id, action: 'restore' }), 'The card could not be brought back.');
    if (err) { say(err, { error: true }); return; }
    say('The card is back.');
    await reload();
    onUndone(id);
  }), [once, say, onUndone]);

  /** Run step / Other step: ask the server for the launch preview and open the panel. */
  const openLaunch = useCallback((card: AgendaCard, alt: boolean) => once(`preview${card.id}`, card.id, async () => {
    await logClick(card.id, alt ? LABEL.other : LABEL.run);
    const r = await agendaPost<LaunchPreview>('/api/preview', { id: card.id, alt });
    const err = problem(r, 'The preview did not load.');
    if (err || !r.ok) say(err || 'The preview did not load.', { error: true });
    else setLaunch({ card, preview: r.data });
  }), [once, say]);

  /** Run in the panel: exactly one `/api/start` with the edited text; nothing without a folder or text. */
  const startRun = useCallback((text: string, folder: string) => {
    const l = launch;
    if (!l) return Promise.resolve();
    if (!folder) { say('Pick the project folder the session should run in.', { error: true }); return Promise.resolve(); }
    if (!text.trim()) { say('The prompt is empty.', { error: true }); return Promise.resolve(); }
    return once(`start${l.card.id}`, l.card.id, async () => {
      await logClick(l.card.id, LABEL.launch);
      const err = problem(
        await agendaPost<Reply>('/api/start', { id: l.card.id, text, folder, label: l.preview.label, alt: !!l.preview.alt }),
        'It did not start.',
      );
      if (err) say(err, { error: true });
      else { setLaunch(null); say('The session runs in the background. The card switches by itself when it is done.'); }
      await reload();
    });
  }, [launch, once, say]);

  const closeLaunch = useCallback(() => setLaunch(null), []);

  /** The idea line: true = saved. */
  const addIdea = useCallback(async (text: string, to: 'now' | 'backlog'): Promise<boolean> => {
    let saved = false;
    await once('idea', null, async () => {
      await logClick(null, to === 'now' ? LABEL.now : LABEL.backlog);
      const r = await agendaPost<Reply>('/api/idea', { text, to });
      const err = problem(r, 'The idea was not saved.');
      if (err) { say(err, { error: true }); return; }
      saved = true;
      const reply = (r.ok ? r.data : {}) as Reply;
      say(to === 'now' ? 'Card added, the step is being suggested.' : `Added to Backlog${reply.list ? ` (${reply.list})` : ''}.`);
      if (to === 'now') {
        await reload();
        if (typeof reply.item === 'number') useAgendaStore.getState().select(reply.item);
      }
    });
    return saved;
  }, [once, say]);

  /** Refresh: ask the collector to read Easy8, Teams and mail again; the screen follows by itself. */
  const collect = useCallback(() => once('collect', null, async () => {
    await logClick(null, LABEL.refresh);
    const err = problem(await agendaPost<Reply>('/api/collect', {}), 'Refresh did not start.');
    if (err) say(err, { error: true }); else say('Loading Easy8, Teams and mail…');
    setTimeout(() => { void useAgendaStore.getState().refresh(); }, 800);
  }), [once, say]);

  /** F or "Feedback on the card": open the field (one click line). */
  const openFeedback = useCallback((id: number | null) => {
    void logClick(id, id === null ? 'Feedback' : LABEL.feedbackOpen);
    setFeedback({ id });
  }, []);
  const closeFeedback = useCallback(() => setFeedback(null), []);
  const sendFeedback = useCallback(async (id: number | null, text: string): Promise<boolean> => {
    let saved = false;
    await once(`fb${id ?? 0}`, null, async () => {
      await logClick(id, LABEL.feedbackSave);
      const err = problem(await agendaPost<Reply>('/api/feedback', id === null ? { text } : { id, text }), 'The feedback was not saved.');
      if (err) { say(err, { error: true }); return; }
      saved = true;
      say('Feedback saved.');
    });
    return saved;
  }, [once, say]);

  return {
    toast, launch, feedback, busyIds,
    act, undo, openLaunch, startRun, closeLaunch, addIdea, collect, openFeedback, closeFeedback, sendFeedback,
  };
}
