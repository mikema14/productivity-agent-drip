import type { AgendaHistory, HistoryClosed, HistoryDay } from './agendaApi';
import { hoursText } from './todayLogic';
import { DAY_TARGET_MINUTES } from '../../Timer/TimerDayTimeline';

/** The three places time lives, bottom to top in a day's bar. `manual` = sessions and entries (Review's own rows and sessions added by hand). */
export const SOURCES = ['manual', 'focus', 'meetings'] as const;
export type HistorySource = (typeof SOURCES)[number];
export const SOURCE_NAME: Record<HistorySource, string> = { manual: 'sessions and entries', focus: 'focus timer', meetings: 'meetings' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** A local calendar day from `YYYY-MM-DD` (never `new Date('YYYY-MM-DD')`, which is UTC). */
function localDay(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** `23–27 Nov` (Monday to Friday, the days the bars always show), or `23–29 Nov` when `weekend` (a Saturday or Sunday has time); `30 Nov – 4 Dec` when the span crosses a month. */
export function weekLabel(monday: string, weekend = false): string {
  const a = localDay(monday);
  const b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + (weekend ? 6 : 4));
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()}–${b.getDate()} ${MONTHS[b.getMonth()]}`
    : `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]}`;
}

export const weekdayOf = (date: string): string => WEEKDAYS[(localDay(date).getDay() + 6) % 7];

/** Weekday of the moment a card closed, in local time. */
export function closedDay(closedAt: string): string {
  const d = new Date(closedAt);
  return Number.isNaN(d.getTime()) ? '' : WEEKDAYS[(d.getDay() + 6) % 7];
}

/** `3 h 10 m`, `45 m`, `0 m`. */
export const timeText = (minutes: number): string => hoursText(Math.max(0, Math.round(minutes)));

/** The one time cell of a closed card: empty when nothing was tracked on it. */
export const cardTimeText = (minutes: number): string => (minutes > 0 ? timeText(minutes) : '');

/** `7 of 10`: steps the agent suggested that ran unchanged, of the steps decided on. */
export const stepsText = (s: { good: number; total: number }): string => `${s.good} of ${s.total}`;

/** Mon to Fri always, Saturday and Sunday only when something was tracked on them. */
export function visibleDays(days: HistoryDay[]): HistoryDay[] {
  return days.filter((d, i) => i < 5 || d.minutes > 0);
}

/** A Saturday or Sunday has time: the label then names the whole week, as the bars show it. */
export const hasWeekend = (days: HistoryDay[]): boolean => days.some((d, i) => i >= 5 && d.minutes > 0);

export interface Segment { source: HistorySource; minutes: number; percent: number }

/** The bar scale: the longest day of the week, but never less than a working day, so a quiet week looks quiet. */
export const barScale = (days: HistoryDay[]): number => Math.max(DAY_TARGET_MINUTES, ...days.map(d => d.minutes));

/** A day's bar as segments (height in percent of the scale). A day without a split (older server) is one `manual` block. */
export function daySegments(day: HistoryDay, scale: number): Segment[] {
  const split = SOURCES.map(source => ({ source, minutes: day[source] ?? 0 }));
  const known = split.reduce((n, s) => n + s.minutes, 0);
  const parts = known === day.minutes ? split : [{ source: 'manual' as const, minutes: day.minutes }];
  return parts.filter(s => s.minutes > 0).map(s => ({ ...s, percent: (s.minutes / scale) * 100 }));
}

/** The text of a day's label and tooltip: `Mon · 5 h 40 m`. */
export const dayText = (day: HistoryDay): string => `${weekdayOf(day.date)} · ${timeText(day.minutes)}`;

export const closedTitle = (c: HistoryClosed): string => c.title?.trim() || '(no subject)';

/** True when the week has nothing at all: no time, no closed card. */
export const isEmptyWeek = (h: AgendaHistory): boolean => h.totals.logged_minutes === 0 && h.closed.length === 0;
