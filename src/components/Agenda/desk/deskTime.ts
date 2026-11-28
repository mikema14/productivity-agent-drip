import type { AgendaCard } from './agendaApi';

/** The length choices of a card in Log time (keys 1 to 4). Nothing is chosen when the card opens. */
export type TimeLen = 30 | 45 | 60 | 'custom';

export interface TimeDraft {
  len: TimeLen | null;
  /** Digits typed in the custom field. */
  custom: string;
  /** Digits typed in the Easy8 task field (only for a card without a task). */
  task: string;
}

export const EMPTY_TIME: TimeDraft = { len: null, custom: '', task: '' };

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

/** The Easy8 task field is only for a card that has no task; its text must be digits. */
export const needsTask = (c: AgendaCard) => !c.task_id;
export const taskOk = (t: string) => /^[0-9]{1,9}$/.test(t);

/** Log is possible with a valid length and, for a card without a task, a task number (digits only). */
export const canLog = (c: AgendaCard, d: TimeDraft) => minutesOf(d) !== null && (!needsTask(c) || taskOk(d.task));

/** What the Log button says, e.g. "Log 45 min to 704233". */
export function logLabel(c: AgendaCard, d: TimeDraft): string {
  const m = minutesOf(d);
  if (m === null) return 'Log';
  const task = c.task_id ? String(c.task_id) : taskOk(d.task) ? d.task : '';
  return `Log ${m} min${task ? ` to ${task}` : ''}`;
}
