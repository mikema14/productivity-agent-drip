import { useCallback, useEffect, useRef, useState } from 'react';
import { agendaPost, logClick, type AgendaCard, type LaunchPreview, type PlanColumn } from './agendaApi';
import { useAgendaStore } from './agendaStore';
import { ACT, LABEL, LATER_CHOICES, SHADOW_CLICK, type ActKind, type ShadowChoice } from './deskActions';
import { replyPrompt } from './deskLogic';
import type { ToastState } from './Toast';
import { useDeskTime } from './useDeskTime';
import { startCardFocus, startPlanFocus } from './focusLink';
import { useListsStore } from '../../../stores/listsStore';
import { moveLabel, type PlanRow } from './todayLogic';
import type { ListItemColumn } from '../../../types';

interface Reply { ok?: boolean; error?: string; message?: string; reason?: string | null; item?: unknown; list?: string; link?: string | null; already_open?: boolean; hash?: string; score?: { score?: number }; card?: AgendaCard }

const APPROVE_GAP_MS = 1000;
const TOAST_MS = 3200;
const TOAST_UNDO_MS = 8000;
const TOAST_ERR_MS = 6000;

export type DraftMode = 'edit' | 'reply';

export interface LaunchState { card: AgendaCard; preview: LaunchPreview; /** Opened from a Backlog item: the panel starts in Auto like every other launch (Plan stays one click away). */ mode?: 'plan' | 'auto' }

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
  /** The one-line Why after a step choice that was not the suggestion (Seen, nothing); null = closed. */
  const [why, setWhy] = useState<{ id: number } | null>(null);
  const [busyIds, setBusyIds] = useState<number[]>([]);
  const inflight = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const serial = useRef(0);
  const launchRef = useRef<LaunchState | null>(null);
  launchRef.current = launch;
  const lastApprove = useRef(new Map<number, number>());
  // hash answered by /api/draft after Edit and Save, used until /api/now shows the new draft
  const savedHash = useRef(new Map<number, { from: string; to: string }>());
  // the draft part of the screen: which card is in Edit or Reply, the texts typed there (they survive refreshes and card switches), the server's reason for a refused Approve
  const [mode, setModeState] = useState<Record<number, DraftMode | undefined>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [notices, setNotices] = useState<Record<number, string | undefined>>({});
  const setMode = useCallback((id: number, m: DraftMode | undefined) => setModeState(x => ({ ...x, [id]: m })), []);
  const setText = useCallback((k: string, v: string | undefined) => setTexts(x => { const n = { ...x }; if (v === undefined) delete n[k]; else n[k] = v; return n; }), []);
  const setNotice = useCallback((id: number, m: string | undefined) => setNotices(x => ({ ...x, [id]: m })), []);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const say = useCallback((message: string, opts: { error?: boolean; undoId?: number; undoAction?: 'restore' | 'unlater'; review?: boolean } = {}) => {
    const key = ++serial.current;
    setToast({ key, message, error: opts.error, undoId: opts.undoId, undoAction: opts.undoAction, review: opts.review });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(
      () => setToast(t => (t && t.key === key ? null : t)),
      opts.error ? TOAST_ERR_MS : opts.undoId !== undefined || opts.review ? TOAST_UNDO_MS : TOAST_MS,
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
  const { timeOf, setTime, logTime } = useDeskTime({ once, say, reload });

  /** Close (E, then 1 = Nothing to do, 2 = Not mine): the card whose two choices are open. */
  const [closeFor, setCloseFor] = useState<number | null>(null);
  const toggleClose = useCallback((id: number) => setCloseFor(x => (x === id ? null : id)), []);
  const closeClose = useCallback(() => setCloseFor(null), []);

  /** Nothing to do / Not mine and the other one-click actions. */
  const act = useCallback((card: AgendaCard, kind: ActKind) => once(`act${card.id}`, card.id, async () => {
    setCloseFor(null);
    const a = ACT[kind];
    await logClick(card.id, a.label);
    const r = await agendaPost<Reply>('/api/act', { id: card.id, action: a.action });
    const err = problem(r, 'That did not work.');
    if (err) say(err, { error: true });
    else say(a.toast, a.undo ? { undoId: card.id } : {});
    // "Nothing to do" against the agent's suggestion is a -1: offer the one-line Why
    if (!err && kind === 'seen' && r.ok && ((r.data as Reply | null)?.score?.score ?? 0) < 0) setWhy({ id: card.id });
    await reload();
    // To card: the item left For info; follow it to Waiting on you so the detail and the list agree
    if (!err && kind === 'promote') onUndone(card.id);
  }), [once, say, onUndone]);

  /** Later (H, then 1 / 2 / 3): one `/api/click` named Later, one `/api/act {id, action: 'later', to}`; Undo sends `unlater`. */
  const [laterFor, setLaterFor] = useState<number | null>(null);
  const toggleLater = useCallback((id: number) => setLaterFor(x => (x === id ? null : id)), []);
  const closeLater = useCallback(() => setLaterFor(null), []);
  const later = useCallback((card: AgendaCard, to: PlanColumn) => once(`act${card.id}`, card.id, async () => {
    setLaterFor(null);
    await logClick(card.id, LABEL.later);
    const err = problem(await agendaPost<Reply>('/api/act', { id: card.id, action: 'later', to }), 'That did not work.');
    if (err) say(err, { error: true });
    else say(`Later: it is in ${LATER_CHOICES.find(c => c.to === to)?.label ?? 'Plan'} in Plan now.`, { undoId: card.id, undoAction: 'unlater' });
    await reload();
  }), [once, say]);

  /** Drop (Later, Overview): card id -> the plan item that left the plan with it (null: none), for Undo. */
  const dropped = useRef(new Map<number, string | null>());

  /** Undo in the toast: a hidden card (Not for me, Seen, nothing) comes back with `restore`; a card Later put in the plan with `unlater`. */
  const undo = useCallback((id: number, action: 'restore' | 'unlater' = 'restore') => once(`undo${id}`, id, async () => {
    await logClick(id, LABEL.undo);
    // Undo of Drop: the plan item comes back first (the server wakes a sleeping card whose item is gone), then the card goes back to sleep as it was
    const wasDropped = dropped.current.has(id);
    const droppedItem = dropped.current.get(id) ?? null;
    if (droppedItem) await useListsStore.getState().updateItem(droppedItem, { archived: 0 });
    const err = problem(await agendaPost<Reply>('/api/act', { id, action }), 'The card could not be brought back.');
    if (err) {
      if (droppedItem) await useListsStore.getState().updateItem(droppedItem, { archived: 1 });
      say(err, { error: true });
      return;
    }
    dropped.current.delete(id);
    say('The card is back.');
    await reload();
    if (!wasDropped) onUndone(id); // a dropped card is asleep again: it is in Later, where it was

  }), [once, say, onUndone]);

  /** "Which project?": Marek picked the folder; the server remembers it and the step agent proposes the step. */
  const pickFolder = useCallback((card: AgendaCard, folder: string) => once(`pick${card.id}`, card.id, async () => {
    await logClick(card.id, LABEL.pickFolder);
    const err = problem(await agendaPost<Reply>('/api/pick-folder', { id: card.id, folder }), 'The folder was not set.');
    if (err) { say(err, { error: true }); return; }
    say('Project set. The agent is proposing the step.');
    await reload();
  }), [once, say]);

  /** "Stop making cards from <sender>?": the click that switches the rule on (mute) or stops the asking (keep). */
  const noiseRule = useCallback((key: string, choice: 'mute' | 'keep') => once(`noise${key}`, null, async () => {
    await logClick(null, choice === 'mute' ? 'Stop making cards' : 'Keep making cards');
    const err = problem(await agendaPost<Reply>('/api/noise-rule', { key, choice }), 'That did not work.');
    if (err) { say(err, { error: true }); return; }
    say(choice === 'mute' ? 'Done. Nothing more from it becomes a card.' : 'Kept. Drip will not ask again.');
    await reload();
  }), [once, say]);

  /** Run step / Other step: ask the server for the launch preview and open the panel. */
  const openLaunch = useCallback((card: AgendaCard, alt: boolean, label?: string) => once(`preview${card.id}`, card.id, async () => {
    await logClick(card.id, label ?? (alt ? LABEL.other : LABEL.run));
    const r = await agendaPost<LaunchPreview>('/api/preview', { id: card.id, alt });
    const err = problem(r, 'The preview did not load.');
    if (err || !r.ok) say(err || 'The preview did not load.', { error: true });
    else setLaunch({ card, preview: r.data });
  }), [once, say]);

  /** Session on a Backlog item: its card is made (or found) by the server, then the same launch panel opens (Auto, like every launch). */
  const sessionFromItem = useCallback((itemId: string) => once(`plan${itemId}`, null, async () => {
    await logClick(null, 'Session');
    const r = await agendaPost<Reply>('/api/plan-session', { plan_item: itemId });
    const err = problem(r, 'The session could not be prepared.');
    const card = r.ok ? (r.data as Reply | null)?.card : undefined;
    if (err || !card) { say(err || 'The session could not be prepared.', { error: true }); return; }
    const p = await agendaPost<LaunchPreview>('/api/preview', { id: card.id, alt: false });
    const perr = problem(p, 'The preview did not load.');
    if (perr || !p.ok) say(perr || 'The preview did not load.', { error: true });
    else setLaunch({ card, preview: p.data, mode: 'auto' });
  }), [once, say]);

  /** Run in the panel: exactly one `/api/start` with the edited text; nothing without a folder or text. */
  const startRun = useCallback((text: string, folder: string, reason?: string, mode?: 'plan' | 'auto') => {
    const l = launch;
    if (!l) return Promise.resolve();
    if (!folder) { say('Pick the project folder the session should run in.', { error: true }); return Promise.resolve(); }
    if (!text.trim()) { say('The prompt is empty.', { error: true }); return Promise.resolve(); }
    return once(`start${l.card.id}`, l.card.id, async () => {
      await logClick(l.card.id, LABEL.launch);
      const r = await agendaPost<Reply>('/api/start', { id: l.card.id, text, folder, label: l.preview.label, alt: !!l.preview.alt, ...(mode && (mode !== 'auto' || l.mode) ? { mode } : {}) });
      const err = problem(r, 'It did not start.');
      if (err) say(err, { error: true });
      else {
        setLaunch(null);
        say('The session runs in the background. The card switches by itself when it is done.');
        // The reason is optional and never holds the run back: it is sent after the start, and only if the choice was a -1
        if (reason?.trim() && r.ok && ((r.data as Reply | null)?.score?.score ?? 0) < 0) {
          await agendaPost<Reply>('/api/reason', { id: l.card.id, text: reason.trim() });
        }
      }
      await reload();
    });
  }, [launch, once, say]);

  /** Cancel, Esc or a click beside the panel: one "Cancel" click line, like today's page. */
  const closeLaunch = useCallback(() => {
    const l = launchRef.current;
    if (!l) return;
    launchRef.current = null; // a second Esc or click before the re-render adds no second line
    void logClick(l.card.id, LABEL.cancel);
    setLaunch(null);
  }, []);

  /** Focus: one `/api/click`, then the timer starts on the card's task. No request to the server follows until the session is saved (then the link, from `focusLink`). */
  const focus = useCallback((card: AgendaCard) => once(`focus${card.id}`, card.id, async () => {
    await logClick(card.id, LABEL.focus);
    const r = await startCardFocus(card);
    if (r.ok) say(card.task_id ? `Focus started on task ${card.task_id}. Pause or finish it in Now.` : 'Focus started. Pause or finish it in Now.');
    else say(r.error, { error: true });
  }), [once, say]);

  /** Today (C9), a plan item no card is joined to: one click line named Focus, then the timer starts on its task. */
  const focusItem = useCallback((row: PlanRow) => once(`focusitem${row.item.id}`, null, async () => {
    await logClick(null, LABEL.focus);
    const r = await startPlanFocus(row.item);
    if (r.ok) say(row.item.task_id ? `Focus started on task ${row.item.task_id}. Pause or finish it in Now.` : 'Focus started. Pause or finish it in Now.');
    else say(r.error, { error: true });
  }), [once, say]);

  /** Today: Move to This week / Backlog, the same `moveItem` call Plan's board makes (it goes to the end of that column). One click line with the button's name. */
  const moveItem = useCallback((row: PlanRow, to: ListItemColumn) => once(`moveitem${row.item.id}`, null, async () => {
    await logClick(row.card?.id ?? null, moveLabel(to));
    const lists = useListsStore.getState();
    const order = lists.items.filter(i => i.column === to && !i.archived && !i.completed).length;
    await lists.moveItem(row.item.id, to, order);
    say(`Moved to ${to === 'backlog' ? 'Backlog' : to === 'today' ? 'Today' : 'This week'}.`);
  }), [once, say]);

  /** Later and Overview, Drop on a card that was put off: the card is Not for me (`dismiss`) and its plan item leaves the plan (archived, never deleted); Undo brings both back. */
  const dropCard = useCallback((card: AgendaCard, itemId: string | null) => once(`act${card.id}`, card.id, async () => {
    await logClick(card.id, LABEL.drop);
    const err = problem(await agendaPost<Reply>('/api/act', { id: card.id, action: 'dismiss' }), 'That did not work.');
    if (err) { say(err, { error: true }); return; }
    dropped.current.set(card.id, itemId);
    if (itemId) await useListsStore.getState().updateItem(itemId, { archived: 1 });
    say(itemId ? 'Dropped. The card and its plan item are gone.' : 'Dropped. The card is gone.', { undoId: card.id });
    await reload();
  }), [once, say]);

  /** Today: Done, the same `updateItem` call as Plan's tick. */
  const doneItem = useCallback((row: PlanRow) => once(`doneitem${row.item.id}`, null, async () => {
    await logClick(row.card?.id ?? null, LABEL.done);
    await useListsStore.getState().updateItem(row.item.id, { completed: 1 });
    say('Done. It is off the list for today.');
  }), [once, say]);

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

  /** The Feedback button: open the general note field (one click line). */
  const openFeedback = useCallback((id: number | null) => {
    void logClick(id, 'Feedback');
    setFeedback({ id });
  }, []);
  const closeFeedback = useCallback(() => setFeedback(null), []);
  const sendFeedback = useCallback(async (id: number | null, text: string, images?: string[]): Promise<boolean> => {
    let saved = false;
    await once(`fb${id ?? 0}`, null, async () => {
      await logClick(id, LABEL.feedbackSave);
      const body = { ...(id === null ? {} : { id }), text, ...(images?.length ? { images } : {}) };
      const err = problem(await agendaPost<Reply>('/api/feedback', body), 'The feedback was not saved.');
      if (err) { say(err, { error: true }); return; }
      saved = true;
      say('Feedback saved.');
    });
    return saved;
  }, [once, say]);
  const closeWhy = useCallback(() => setWhy(null), []);
  /** The reason behind a step choice: one `/api/click`, then `/api/reason` (stored in the card's score record). */
  const sendReason = useCallback(async (id: number, text: string): Promise<boolean> => {
    let saved = false;
    await once(`why${id}`, null, async () => {
      await logClick(id, 'Why');
      const err = problem(await agendaPost<Reply>('/api/reason', { id, text }), 'The reason was not saved.');
      if (err) { say(err, { error: true }); return; }
      saved = true;
      say('Reason saved.');
    });
    return saved;
  }, [once, say]);

  /** The hash an Approve sends: the card's own, or the one /api/draft answered when the data has not caught up yet. */
  const hashOf = useCallback((card: AgendaCard): string => {
    const saved = savedHash.current.get(card.id);
    const h = card.draft?.hash ?? '';
    return saved && saved.from === h ? saved.to : h;
  }, []);

  /** Approve (⌘↵ or the button): one `/api/click`, one `/api/approve {id, hash}`. A second one within 1 s, or while the first runs, is dropped. */
  const approve = useCallback((card: AgendaCard) => {
    if (!card.draft) return Promise.resolve();
    const nowMs = Date.now();
    const last = lastApprove.current.get(card.id);
    if (last !== undefined && nowMs - last < APPROVE_GAP_MS) return Promise.resolve();
    if (inflight.current.has(`approve${card.id}`)) return Promise.resolve();
    lastApprove.current.set(card.id, nowMs);
    return once(`approve${card.id}`, card.id, async () => {
      setNotice(card.id, undefined);
      await logClick(card.id, card.source === 'mail' ? LABEL.approveMail : card.source === 'lesson' ? LABEL.approveLessons : LABEL.approveEasy8);
      const r = await agendaPost<Reply>('/api/approve', { id: card.id, hash: hashOf(card) });
      const d = (r.ok ? r.data : null) as Reply | null;
      const reason = !r.ok ? r.error : d && d.ok === false ? d.reason || d.message || d.error || 'The server did not approve it.' : null;
      if (reason) {
        setNotice(card.id, reason);
        say('Not approved.', { error: true });
      } else {
        if (card.source === 'lesson') say('The rules are in. The agent uses them from its next suggestion.');
        else say(d && d.link !== undefined ? 'The draft is in Outlook, nothing was sent. The card is below in Log time.' : 'Posted to Easy8. The card is now below in Log time.');
      }
      await reload();
    });
  }, [once, say, hashOf, setNotice]);

  /** Save edit: `/api/draft {id, text}`; the answer's new hash is what the next Approve sends. */
  const saveDraft = useCallback((card: AgendaCard, text: string) => {
    if (!text.trim()) { say('The draft is empty.', { error: true }); return Promise.resolve(); }
    return once(`edit${card.id}`, card.id, async () => {
      await logClick(card.id, LABEL.saveEdit);
      const r = await agendaPost<Reply>('/api/draft', { id: card.id, text });
      const err = problem(r, 'The edit was not saved.');
      if (err || !r.ok) { say(err || 'The edit was not saved.', { error: true }); return; }
      const hash = (r.data as Reply).hash;
      if (hash && card.draft) savedHash.current.set(card.id, { from: card.draft.hash, to: hash });
      setMode(card.id, undefined);
      setText(`edit-${card.id}`, undefined);
      setNotice(card.id, undefined);
      say('Edit saved, approve it.');
      await reload();
    });
  }, [once, say, setMode, setText, setNotice]);

  /** Cancel in the edit field: back to the formatted draft, the typed text is dropped. */
  const cancelEdit = useCallback((card: AgendaCard) => {
    void logClick(card.id, LABEL.cancel);
    setMode(card.id, undefined);
    setText(`edit-${card.id}`, undefined);
  }, [setMode, setText]);

  /** Use / Edit / Ignore on the shadow's draft: one `/api/click`, one `/api/shadow {id, choice}` (the server counts it once). Use and Edit put the draft on the card, where Approve still needs your click; Edit then opens the edit field. */
  const shadow = useCallback((card: AgendaCard, choice: ShadowChoice) => once(`shadow${card.id}`, card.id, async () => {
    await logClick(card.id, SHADOW_CLICK[choice]);
    const err = problem(await agendaPost<Reply>('/api/shadow', { id: card.id, choice }), 'The draft is gone.');
    if (err) { say(err, { error: true }); await reload(); return; }
    if (choice === 'edit') setMode(card.id, 'edit');
    say(choice === 'ignore' ? 'Ignored.' : choice === 'use' ? 'The draft is on the card. Nothing is sent until you approve it.' : 'The draft is on the card, edit it.');
    await reload();
  }), [once, say, setMode]);

  /** The card detail drew a shadow draft: tell the server once per draft (it keeps the first only); no click line. */
  const shown = useRef(new Set<string>());
  const shadowShown = useCallback((card: AgendaCard) => {
    const key = `${card.id}:${card.shadow?.draft?.at ?? ''}`;
    if (shown.current.has(key)) return;
    shown.current.add(key);
    void agendaPost('/api/shadow', { id: card.id, choice: 'shown' });
  }, []);

  /** The card's detail is on screen while the window has focus: tell the server once per card (it keeps the first only), so "ready before you opened it" is exact. No click line. */
  const opened = useRef(new Set<number>());
  const cardOpened = useCallback((card: AgendaCard) => {
    if (opened.current.has(card.id)) return;
    opened.current.add(card.id);
    void agendaPost('/api/shadow', { id: card.id, choice: 'opened' });
  }, []);

  /** Redo / Answer: `/api/start {id, reply: true, prompt}` with the prompt composed like today's page. */
  const reply = useCallback((card: AgendaCard, instruction: string, question: boolean) => {
    const text = instruction.trim();
    if (!text) return Promise.resolve();
    return once(`reply${card.id}`, card.id, async () => {
      await logClick(card.id, question ? LABEL.answer : LABEL.redo);
      const err = problem(await agendaPost<Reply>('/api/start', { id: card.id, reply: true, prompt: replyPrompt(card, text), instruction: text }), 'The session did not get it.');
      if (err) { say(err, { error: true }); } else {
        setMode(card.id, undefined);
        setText(`reply-${card.id}`, undefined);
        say('Sent, the session is redoing it.');
      }
      await reload();
    });
  }, [once, say, setMode, setText]);

  /** Open chat: `/api/open {id}` (the Claude app opens the session). */
  const openChat = useCallback((card: AgendaCard) => once(`open${card.id}`, null, async () => {
    await logClick(card.id, LABEL.openChat);
    const r = await agendaPost<Reply>('/api/open', { id: card.id });
    const err = problem(r, 'The chat did not open.');
    if (err || !r.ok) say(err || 'The chat did not open.', { error: true });
    else say((r.data as Reply).already_open ? 'The chat is already open in the Claude app, switching to it.' : 'The chat is opening in the Claude app.');
  }), [once, say]);

  /** Copy reply (Teams and mail drafts) / Copy text (idea drafts): the card's `plain` text, else the original text. Never the formatted view. */
  const copy = useCallback(async (card: AgendaCard) => {
    const text = card.draft?.plain ?? card.draft?.text ?? '';
    if (!text) return;
    void logClick(card.id, card.source === 'teams' || card.source === 'mail' ? LABEL.copyReply : LABEL.copy);
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const t = document.createElement('textarea');
      t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      t.remove();
    }
    if (ok) say(card.source === 'teams' ? 'Copied. Paste it into Teams yourself, then click Close.' : card.source === 'mail' ? 'Copied. Paste it into your mail yourself, then click Close.' : 'Copied.'); else say('Copying failed, select the text by hand.', { error: true });
  }, [say]);

  return {
    toast, launch, feedback, why, busyIds, mode, texts, notices, setMode, setText,
    laterFor, toggleLater, closeLater, later, closeFor, toggleClose, closeClose, pickFolder, noiseRule,
    act, undo, focus, focusItem, moveItem, doneItem, dropCard, openLaunch, startRun, closeLaunch, addIdea, collect, openFeedback, closeFeedback, sendFeedback, closeWhy, sendReason, sessionFromItem,
    approve, saveDraft, cancelEdit, shadow, shadowShown, cardOpened, reply, openChat, copy, timeOf, setTime, logTime,
  };
}
