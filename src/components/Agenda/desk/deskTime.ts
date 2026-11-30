import type { AgendaCard } from './agendaApi';

/** The length choices of a card in Log time (keys 1 to 4). Nothing is chosen when the card opens. */
export type TimeLen = 30 | 45 | 60 | 'custom';

export interface TimeDraft {
  len: TimeLen | null;
  /** Digits typed in the custom field. */
  custom: string;
  /** The Easy8 task number Marek typed or picked (digits only; '' = none chosen yet). */
  task: string;
  /** What the task field shows after Marek touched it: a number or part of a task name. null = untouched (the folder's task shows). */
  query: string | null;
}

export const EMPTY_TIME: TimeDraft = { len: null, custom: '', task: '', query: null };

export const KEY_LENGTH: Record<1 | 2 | 3 | 4, TimeLen> = { 1: 30, 2: 45, 3: 60, 4: 'custom' };
export const LENGTH_LABEL: Record<30 | 45 | 60, string> = { 30: '30 min', 45: '45 min', 60: '1 h' };

/** Minutes of the chosen length, or null when none is chosen or the custom number is not 1 to 600. */
export function minutesOf(d: TimeDraft): number | null {
  if (d.len === null) return null;
  if (d.len !== 'custom') return d.len;
  if (!/^[0-9]{1,3}$/.test(d.custom)) return null;
  const n = Number(d.custom);
  return n >= 1 && n <= 600 ? n : null;
}

/** The Easy8 task field is only for a card that has no task. */
export const needsTask = (c: AgendaCard) => !c.task_id;
export const taskOk = (t: string) => /^[0-9]{1,9}$/.test(t);

/**
 * The task a log goes to: the card's own; else the one Marek typed or picked (by number or by name); else the task named in the
 * Connections block of the card's project folder (filled in until he changes it); else none.
 */
export function taskOf(c: AgendaCard, d: TimeDraft): string {
  if (c.task_id) return String(c.task_id);
  if (d.query !== null) return taskOk(d.task) ? d.task : '';
  return c.connection_task && taskOk(c.connection_task) ? c.connection_task : '';
}

/** Log is possible with a valid length and, for a card without a task, a task (typed, picked or from the folder). */
export const canLog = (c: AgendaCard, d: TimeDraft) => minutesOf(d) !== null && (!needsTask(c) || taskOk(taskOf(c, d)));

/** What the Log button says, e.g. "Log 45 min to 704233". */
export function logLabel(c: AgendaCard, d: TimeDraft): string {
  const m = minutesOf(d);
  if (m === null) return 'Log';
  const task = taskOf(c, d);
  return `Log ${m} min${task ? ` to ${task}` : ''}`;
}

/** The primary button on the finish screen of an approved card: closing it here also tells its session ("/finish, log 45m"). */
export function finishLabel(c: AgendaCard, d: TimeDraft): string {
  const m = minutesOf(d);
  if (m === null) return 'Finish and log';
  const task = taskOf(c, d);
  return `Finish, log ${m} min${task ? ` to ${task}` : ''} and tell the session`;
}
