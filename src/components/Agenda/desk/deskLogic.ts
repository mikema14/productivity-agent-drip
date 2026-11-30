import type { AgendaCard, AgendaLogged, AgendaNow } from './agendaApi';
import { isRowView, type CardView, type DeskView } from './agendaStore';

/** Pure logic of the desk screen: which card is in which view and group, search, next/previous, wording. */

export type DeskItem =
  | { kind: 'card'; id: number; card: AgendaCard }
  | { kind: 'logged'; id: number; logged: AgendaLogged };

export interface DeskGroup {
  key: 'client' | 'other' | 'running' | 'log' | 'logged' | 'info';
  label: string;
  items: DeskItem[];
}

/** States that ask for Marek's own act (same list as the classic page). */
const WAITING_STATES = ['new', 'waiting', 'stuck', 'approve_failed'];

export const VIEW_LABEL: Record<DeskView, string> = { waiting: 'Waiting on you', running: 'Running', today: 'Today', later: 'Later', overview: 'Overview', history: 'History', log: 'Log time', info: 'For info' };

const PLAN_WORD: Record<string, string> = { today: 'Today', this_week: 'This week', backlog: 'Backlog' };

export const SOURCE_LABEL: Record<AgendaCard['source'], string> = { easy8: 'Easy8', teams: 'Teams', mail: 'Mail', idea: 'Idea', lesson: 'Drip', drip: 'Drip fix', plan: 'Backlog' };
export const SOURCE_LETTER: Record<AgendaCard['source'], string> = { easy8: 'E', teams: 'T', mail: 'M', idea: 'I', lesson: 'L', drip: 'D', plan: 'B' };

const asCard = (card: AgendaCard): DeskItem => ({ kind: 'card', id: card.id, card });

export const isWaiting = (c: AgendaCard) => WAITING_STATES.includes(c.state);

/** A card or logged row without a title (some mails have none) still gets a name in the row and the heading. */
export const NO_TITLE = '(no subject)';
export const titleOf = (x: { title?: string | null }): string => (x.title ?? '').trim() || NO_TITLE;

/**
 * Count rule (product owner): "Waiting on you" = every card that needs Marek's own act (new, waiting with a draft,
 * a session question, stuck, not posted). The rail badge, the view nav and the list header all show this number.
 */
export const waitingCount = (now: AgendaNow | null): number => (now?.cards ?? []).filter(isWaiting).length;

/** The numbers of Today, Later and Overview are not here: they also count plan items (`todayLogic.todayCount`, `laterLogic.laterCount`, `overviewLogic.overviewCount`). */
export function viewCounts(now: AgendaNow | null): Record<CardView, number> {
  const cards = now?.cards ?? [];
  return {
    waiting: waitingCount(now),
    running: cards.filter(c => !isWaiting(c)).length,
    log: (now?.to_log ?? []).length,
    info: (now?.info ?? []).length,
  };
}

/** The card's Easy8 task number as it is searched: the column value or the one in the facts. */
function taskNumbers(c: AgendaCard): string[] {
  const fromFacts = (c.facts as { task?: { id?: unknown } } | null)?.task?.id;
  return [c.task_id, fromFacts].filter(v => v !== null && v !== undefined && v !== '').map(String);
}

function matches(item: DeskItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const title = (item.kind === 'card' ? item.card.title : item.logged.title) ?? '';
  if (/^#?\d+$/.test(q)) {
    // A number finds the cards with that Easy8 task number (6+ digits: exactly that number; fewer: numbers starting so) or in the title
    const n = q.replace('#', '');
    const same = (t: string) => (n.length >= 6 ? t === n : t.startsWith(n));
    const inTitle = new RegExp(`(^|\\D)${n}(\\D|$)`).test(title);
    if (item.kind === 'logged') return same(String(item.logged.task ?? '')) || inTitle;
    return taskNumbers(item.card).some(same) || inTitle;
  }
  const hay = item.kind === 'card'
    ? [item.card.title, item.card.who, item.card.snippet, item.card.folder_label, SOURCE_LABEL[item.card.source], item.card.trigger]
    : [item.logged.title, item.logged.source, item.logged.task];
  return hay.some(h => h !== null && h !== undefined && String(h).toLowerCase().includes(q));
}

/** Groups of a view in the order /api/now returns the cards: Client, Other, Running (Waiting on you), one group (the rest). */
export function buildGroups(now: AgendaNow | null, view: DeskView, query = ''): DeskGroup[] {
  if (!now || isRowView(view) || view === 'history') return []; // Today, Later and Overview are built of rows (`todayLogic`, `laterLogic`, `overviewLogic`); History has its own data
  const cards = now.cards;
  const group = (key: DeskGroup['key'], label: string, items: DeskItem[]): DeskGroup => ({ key, label, items: items.filter(i => matches(i, query)) });
  let groups: DeskGroup[];
  if (view === 'waiting') {
    const wait = cards.filter(isWaiting);
    groups = [
      group('client', 'Client', wait.filter(c => c.client).map(asCard)),
      group('other', 'Other', wait.filter(c => !c.client).map(asCard)),
      group('running', 'Running', cards.filter(c => !isWaiting(c)).map(asCard)),
    ];
  } else if (view === 'running') {
    groups = [group('running', 'Running', cards.filter(c => !isWaiting(c)).map(asCard))];
  } else if (view === 'log') {
    groups = [
      group('log', 'Log time', now.to_log.map(asCard)),
      group('logged', 'Logged', now.logged.map((l): DeskItem => ({ kind: 'logged', id: l.id, logged: l }))),
    ];
  } else {
    groups = [group('info', 'For info', now.info.map(asCard))];
  }
  return groups.filter(g => g.items.length > 0);
}

export const flatItems = (groups: DeskGroup[]): DeskItem[] => groups.flatMap(g => g.items);

/** The number in a list header: only the cards the view is about (Running inside Waiting on you and the Logged rows are not counted). */
export function headerCount(view: DeskView, groups: DeskGroup[]): number {
  return groups.filter(g => !(view === 'waiting' && g.key === 'running') && g.key !== 'logged').reduce((n, g) => n + g.items.length, 0);
}

/** Any item of the data by id (cards, log time, info, logged). */
export function findItem(now: AgendaNow | null, id: number | null): DeskItem | null {
  if (!now || id === null) return null;
  const card = [...now.cards, ...now.to_log, ...now.info, ...(now.later ?? [])].find(c => c.id === id);
  if (card) return asCard(card);
  const logged = now.logged.find(l => l.id === id);
  return logged ? { kind: 'logged', id, logged } : null;
}

/** J / K: the next or previous row of the visible list. A selection outside the list (filtered away) starts at the first row. */
export function stepSelection(items: DeskItem[], id: number | null, dir: 1 | -1): number | null {
  if (items.length === 0) return id;
  const idx = id === null ? -1 : items.findIndex(i => i.id === id);
  if (idx < 0) return items[0].id;
  return items[Math.min(items.length - 1, Math.max(0, idx + dir))].id;
}

/** A selected id that is on screen, else the first row (or null). */
export function ensureSelection(items: DeskItem[], id: number | null): number | null {
  return id !== null && items.some(i => i.id === id) ? id : items[0]?.id ?? null;
}

export type DotKind = 'new' | 'run' | 'ask' | 'stuck' | 'draft' | 'done' | 'info' | 'sq';

export interface CardStatus {
  dot: DotKind;
  label: string;
  tone: 'plain' | 'or' | 'red' | 'gr' | 'acc';
}

export function cardStatus(c: AgendaCard): CardStatus {
  const mail = c.source === 'mail';
  switch (c.state) {
    case 'new':
      return c.step_source === 'needs_folder' ? { dot: 'new', label: 'Which project?', tone: 'or' }
        : c.step_source === 'pending'
        ? { dot: 'new', label: 'The agent is suggesting a step', tone: 'plain' }
        : { dot: 'new', label: 'New', tone: 'plain' };
    case 'running': return { dot: 'run', label: 'Session working', tone: 'acc' };
    case 'approving': return { dot: 'run', label: mail ? 'Creating draft in Outlook' : 'Posting to Easy8', tone: 'acc' };
    case 'waiting': return c.draft ? { dot: 'draft', label: 'Draft to approve', tone: 'plain' } : { dot: 'ask', label: 'Session asks', tone: 'or' };
    case 'approve_failed': return { dot: 'stuck', label: mail ? 'Draft not created' : 'Not posted', tone: 'red' };
    case 'stuck': return { dot: 'stuck', label: 'Stuck', tone: 'red' };
    case 'approved': return { dot: 'done', label: mail ? 'Draft in Outlook' : 'Posted to Easy8', tone: 'gr' };
    case 'info': return { dot: 'info', label: 'For info', tone: 'plain' };
    // the words of today's buttons, never the raw state word
    case 'done': return { dot: 'done', label: c.source === 'teams' ? 'Sent in Teams' : 'Done', tone: 'gr' };
    case 'answered': return { dot: 'done', label: 'You answered', tone: 'plain' };
    case 'dismissed': return { dot: 'info', label: 'Closed', tone: 'plain' };
    case 'snoozed': return c.plan
      ? { dot: 'info', label: `Later, in ${PLAN_WORD[c.plan.column] ?? 'Plan'}`, tone: 'plain' }
      : { dot: 'info', label: 'Snoozed until tomorrow', tone: 'plain' };
    default: return { dot: 'done', label: String(c.state).replace(/_/g, ' ').replace(/^./, ch => ch.toUpperCase()), tone: 'plain' };
  }
}

/** "12 min", "2 h", "3 d", "now": the age column. */
export function ageText(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const min = Math.max(0, Math.round((nowMs - t) / 60000));
  if (min < 1) return 'now';
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h` : `${Math.round(h / 24)} d`;
}

/** Source freshness line: "3 min ago". */
export const agoText = (iso: string | null | undefined, nowMs = Date.now()): string => {
  const a = ageText(iso, nowMs);
  return !a ? 'not loaded yet' : a === 'now' ? 'just now' : `${a} ago`;
};

/** The server words "last time on this task" with a Czech pointer ("..., naposledy 24. 11."); the screen says it in English. */
export const lastTimeText = (s: string | null): string | null => (s ? s.replace(', naposledy ', ', last on ') : null);

/**
 * The folder search of the launch panel: folders whose path matches what was typed, nearest first. Tiers, in order: the
 * last part of the path starts with it, any part starts with it, it sits inside the path, every typed word sits somewhere
 * in the path ("presales tiyo"), and last every typed word is found as letters in order inside one part of the path ("prsls tiyo", "presles tiyo").
 * Nothing typed = the list as it is.
 */
export function rankFolders<T extends { label: string }>(folders: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return folders;
  const words = q.split(/\s+/).filter(Boolean);
  const inOrder = (w: string, l: string): boolean => {
    let i = 0;
    for (const ch of l) if (ch === w[i] && ++i === w.length) return true;
    return w.length === 0;
  };
  const score = (label: string): number => {
    const l = label.toLowerCase();
    const parts = l.split('/');
    if (parts[parts.length - 1].startsWith(q)) return 0;
    if (parts.some(p => p.startsWith(q))) return 1;
    if (l.includes(q)) return 2;
    if (words.every(w => l.includes(w))) return 3;
    return words.every(w => parts.some(p => inOrder(w, p))) ? 4 : 5;
  };
  return folders
    .map(f => ({ f, s: score(f.label) }))
    .filter(x => x.s < 5)
    .sort((a, b) => a.s - b.s || a.f.label.length - b.f.label.length || a.f.label.localeCompare(b.f.label))
    .map(x => x.f);
}

/** The whole message when the card has it (facts.latest_text, up to 2 000 characters), else the short snippet. */
export function messageText(c: AgendaCard): string | null {
  const full = (c.facts as { latest_text?: unknown } | null)?.latest_text;
  return typeof full === 'string' && full.trim() ? full : c.snippet;
}

/** Last two parts of the folder path: "Clients/Acme Corp". */
export const folderTail = (folder: string | null): string | null => (folder ? folder.split('/').filter(Boolean).slice(-2).join('/') : null);

/** "Session 3 · name": a session without a label is just "Session" (never "Session null"). */
export function sessionText(s: AgendaCard['session']): string {
  if (!s) return 'Session starting';
  return `Session${s.label ? ` ${s.label}` : ''}${s.name ? ` · ${s.name}` : ''}`;
}

/**
 * The text of "Reply in your own words" / "Answer", composed exactly like today's page (`redo()` in agenda/index.html):
 * the step's own prompt, then Marek's instruction, then the previous draft or the session's question.
 */
export function replyPrompt(c: Pick<AgendaCard, 'draft' | 'reason' | 'suggested_step'> | null | undefined, instruction: string): string {
  const prev = c?.draft ? `\n\nPrevious draft:\n${c.draft.text}` : (c?.reason ? `\n\nYour question was: ${c.reason}` : '');
  return `${(c?.suggested_step || { prompt: '' }).prompt || ''}\n\nMarek's instruction: ${instruction}${prev}`;
}

/** A draft Marek may approve from Drip: Easy8 comment or mail reply, waiting (or failed before and waiting again). Teams and idea drafts have no Approve. */
export const canApprove = (c: AgendaCard): boolean =>
  !!c.draft && (c.source === 'easy8' || c.source === 'mail' || c.source === 'lesson') && (c.state === 'waiting' || c.state === 'approve_failed');

/** A card with a draft Marek can act on (Edit, Reply, Copy, ...). */
export const hasOpenDraft = (c: AgendaCard): boolean => !!c.draft && (c.state === 'waiting' || c.state === 'approve_failed');

/** A session question: waiting on Marek, no draft. */
export const isQuestion = (c: AgendaCard): boolean => c.state === 'waiting' && !c.draft;

/** "3 min 40 s" since a time (the running time of a session). */
/** Whole minutes, as the Running line says them: `12 min` (`0 min` in the first minute). */
export const minutesText = (iso: string | null | undefined, nowMs = Date.now()): string => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? '' : `${Math.max(0, Math.floor((nowMs - t) / 60000))} min`;
};

export function elapsedText(iso: string | null | undefined, nowMs = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.floor((nowMs - t) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}


/**
 * The finish screen's report for a card Approve has just posted: at most 5 lines, each one short. The first says where it went, the
 * next ones are the session's own latest answer (at most 3), the last what the post changed on the task.
 */
export function finishReport(c: Pick<AgendaCard, 'source' | 'task_id' | 'session' | 'posted'> & { state?: AgendaCard['state'] }): string[] {
  const mail = c.source === 'mail';
  if (c.state === 'running') return ['The session has finished its work.', ...(c.session?.summary ?? []).slice(0, 3)].slice(0, 5);
  const lines = [mail ? 'The reply is a draft in Outlook; sending it is up to you.' : `Posted to Easy8${c.task_id ? ` ${c.task_id}` : ''}`];
  lines.push(...(c.session?.summary ?? []).slice(0, 3));
  const changed = [c.posted?.assignee_name && `assignee → ${c.posted.assignee_name}`, c.posted?.status_name && `status → ${c.posted.status_name}`].filter(Boolean);
  if (!mail && changed.length) lines.push(`Changed on the task: ${changed.join(', ')}.`);
  return lines.slice(0, 5);
}
