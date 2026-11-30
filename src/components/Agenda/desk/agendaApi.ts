/**
 * Typed calls to the Agenda server, always through the main process (window.agendaAPI.request). The screen never
 * builds a URL and never uses fetch: the main process lets only the Agenda's own paths through.
 */

export type AgendaState =
  | 'new' | 'info' | 'running' | 'waiting' | 'approving' | 'approved' | 'approve_failed'
  | 'answered' | 'dismissed' | 'snoozed' | 'done' | 'stuck';

export interface AgendaStep {
  kind?: string;
  label: string;
  prompt: string;
  rule?: string | null;
  why?: string | null;
  note?: string | null;
  /** Set when the agent answered "nothing, seen" (no step, just a Seen). */
  agent_step?: string | null;
}

export interface AgendaDraft {
  text: string;
  hash: string;
  assignee_id: number | null;
  assignee_name: string | null;
  status_id: number | null;
  status_name: string | null;
  /** Only Teams and idea cards. */
  plain?: string;
  /** How many drafts the card has had (1 = the agent's first). */
  version?: number;
}

/** Shadow (pre-work): a draft the server prepared on its own, or the reason it left the card alone. Only on a card that waits (state new). */
export interface ShadowInfo {
  draft?: { text: string; kind: string | null; at: string; outside: boolean };
  flag?: string;
}

/** The shadow's numbers for the last 14 days (the two-week verdict counts these). */
export interface ShadowSummary {
  on: boolean; paused: boolean; hold: boolean; running: number; today: number; days: number;
  ready: number; ready_before_open: number; drafts_today: number; shown: number; used: number; edited: number; ignored: number;
  flagged: number; runs: number; failed: number;
}

export interface AgendaCard {
  id: number;
  source: 'easy8' | 'teams' | 'mail' | 'idea' | 'lesson' | 'drip' | 'plan';
  title: string;
  who: string | null;
  snippet: string | null;
  url: string | null;
  folder: string | null;
  folder_label: string | null;
  client: boolean;
  urgency: number;
  trigger: string | null;
  suggested_step: AgendaStep | null;
  alt_step: AgendaStep | null;
  state: AgendaState;
  session_id: string | null;
  /** Easy8 task number as a number, like the DB column issue_id. */
  task_id: number | null;
  reason: string | null;
  draft: AgendaDraft | null;
  created_at: string | null;
  /** When the card last changed state. */
  state_since?: string | null;
  mail_id: string | null;
  /** Lessons card only: the cards its rules came from. */
  lesson_cards?: { id: number; title: string }[];
  out_link: string | null;
  step_source: string | null;
  facts: Record<string, unknown> | null;
  last_time: string | null;
  /** The Easy8 task the card's project folder names in the Connections block of its CLAUDE.md (only when the card has no task of its own). */
  connection_task?: string | null;
  /** Focus saved today on this card (sessions joined to it by `agenda_links`); the running one is not in it yet. */
  focus_minutes_today?: number;
  focus_sessions_today?: number;
  /** The background session of the card, when it has one. */
  session?: { id: string; state: string | null; label: string | null; name?: string | null; /** The session is not working on a turn now (it can be answered). */ quiet?: boolean; /** 2 to 3 short lines of its latest answer. */ summary?: string[] } | null;
  /** An approved card: what the post changed on the task (assignee, status). */
  posted?: { assignee_name: string | null; status_name: string | null } | null;
  /** Made-up card (fixture or test task). */
  is_test?: boolean;
  /** Later (C3): the open plan item this card is joined to, else null. */
  plan?: AgendaPlan | null;
  /** A card Later put in the plan sleeps with an empty date; a plain snooze has one. */
  snooze_until?: string | null;
  /** The shadow's prepared draft (Use / Edit / Ignore), or why it did not work on the card; null = nothing to show. */
  shadow?: ShadowInfo | null;
  /** One quiet line: what the shadow does with this card. Absent while the shadow is off. */
  shadow_line?: string;
}

export type PlanColumn = 'today' | 'this_week' | 'backlog';

export interface AgendaPlan {
  item_id: string;
  column: PlanColumn;
  title: string;
  list?: string;
  task_id: number | null;
}

export interface AgendaLogged {
  id: number;
  title: string;
  source: string;
  at: string;
  minutes: number | null;
  task: string | number | null;
}

/** A sender or kind Marek said "Not mine" to three times: Drip asks before it filters anything. */
export interface NoiseSuggestion { key: string; label: string; count: number }
export interface AgendaNow {
  cards: AgendaCard[];
  info: AgendaCard[];
  to_log: AgendaCard[];
  logged: AgendaLogged[];
  /** C10: cards that sleep: Later put them in the plan (empty `snooze_until`, they carry `plan`) or Snooze until a day. */
  later?: AgendaCard[];
  counts: { waiting: number; cards: number; info: number; to_log: number };
  sources: Record<'easy8' | 'teams' | 'mail', { fetched_at: string | null }>;
  cursor: unknown;
  scores: unknown;
  shadow?: ShadowSummary;
  noise_suggestions?: NoiseSuggestion[];
  /** Feedback notes about Drip that are not installed yet (the hidden Drip backlog). */
  notes_open?: number;
  server?: { collecting?: boolean; last_collect?: string | null; next_collect?: string | null; notice?: string; last_errors?: string[]; version?: string; fixture?: boolean };
}

/** Answer of /api/preview: the full session prompt, Drip's fixed rules, folder choices and tools, before anything runs. */
export interface LaunchPreview {
  ok: boolean;
  id: number;
  alt: boolean;
  text: string;
  rules: string;
  label: string;
  skill: string | null;
  rule?: string | null;
  why?: string | null;
  note?: string | null;
  folder: string | null;
  folder_label: string | null;
  folders: Array<{ path: string; label: string }>;
  /** Folders whose name the card's title or project contains, when Drip found no single folder. */
  suggested?: Array<{ path: string; label: string }>;
  tools?: {
    deny?: Array<{ label: string; tools: string[] }>;
    verbs?: string[];
    allow_back?: string[];
    bash?: string[] | string;
    files?: string[] | string;
  };
}

export interface StepRuleStep { label: string; skill?: string | null; note?: string | null }
export interface StepRule { id: string; why?: string; when: string[]; step: StepRuleStep | null; alt?: StepRuleStep | null }

/** Answer of /api/rules: the read-only list of step rules from the file. */
export interface StepRules {
  ok: boolean;
  file?: string;
  rules: StepRule[];
}

export type AgendaResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

const NO_BRIDGE = 'The Agenda connection is not available.';

async function call<T>(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<AgendaResult<T>> {
  const bridge = window.agendaAPI;
  if (!bridge?.request) return { ok: false, status: 0, error: NO_BRIDGE };
  try {
    const res = await bridge.request(method, path, body);
    const data = res.data as { ok?: boolean; error?: string; message?: string } | null;
    if (res.status >= 200 && res.status < 300) return { ok: true, data: res.data as T };
    // the server's plain "message" (what the card is now) is better for Marek than the short error code
    const said = (data && typeof data.message === 'string' && data.message) || (data && typeof data.error === 'string' && data.error);
    return { ok: false, status: res.status, error: said || `Server answered ${res.status}.` };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : NO_BRIDGE };
  }
}

/** Answer of /api/history (C11): one week, read only. `next` is null for this week and later ones; a week with nothing in it is zeros and an empty list. */
export interface HistoryDay { date: string; minutes: number; focus?: number; manual?: number; meetings?: number }
export interface HistoryClosed {
  id: number;
  title: string | null;
  source: AgendaCard['source'];
  task_id: number | null;
  state: 'done' | 'approved' | 'answered' | 'dismissed';
  /** The way it ended, in words (`Approved, posted to Easy8`, `Focus, 3 sessions`, `Not for me`). */
  outcome: string;
  minutes: number;
  closed_at: string;
  waited?: boolean;
}
export interface AgendaHistory {
  ok: boolean;
  week: string;
  prev: string;
  next: string | null;
  totals: { logged_minutes: number; cards_closed: number; steps_run_unchanged: { good: number; total: number }; waited_over_day: number };
  days: HistoryDay[];
  sources: { focus: number; manual: number; meetings: number };
  closed: HistoryClosed[];
}

export const agendaGet = <T>(path: '/api/now' | '/api/rules' | '/api/notes') => call<T>('GET', path);
/** Marek's feedback notes about Drip (batch 1): one row each, with where it stands. */
export type NoteState = 'new' | 'batched' | 'built' | 'installed';
export interface AgendaNote { id: number; at: string; about: string; text: string; files: string[]; state: NoteState; batch: string | null }
export interface AgendaNotes { ok: boolean; notes: AgendaNote[]; counts: Record<NoteState, number> }
/** One read of a week of History (`week` = its Monday, YYYY-MM-DD; none = this week). */
export const agendaHistory = (week?: string | null) => call<AgendaHistory>('GET', week ? `/api/history?week=${week}` : '/api/history');
/** Answer of /api/folder: may a session run in the folder Marek typed or chose? `folder` is the full path when it may. */
export interface FolderCheck { ok: boolean; folder?: string; label?: string; error?: string }
export const checkFolder = (path: string) => call<FolderCheck>('POST', '/api/folder', { path });
export const agendaPost = <T = unknown>(path: string, body: Record<string, unknown> = {}) => call<T>('POST', path, body);

/** The same click line the classic page writes: what was clicked and on which card (null = the page itself). */
export const logClick = (id: number | null, what: string) => agendaPost('/api/click', { id, what });
