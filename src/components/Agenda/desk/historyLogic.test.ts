import { describe, expect, it } from 'vitest';
import type { AgendaHistory, HistoryDay } from './agendaApi';
import { barScale, hasWeekend, cardTimeText, closedDay, daySegments, dayText, isEmptyWeek, stepsText, timeText, visibleDays, weekLabel, weekdayOf } from './historyLogic';

const day = (date: string, minutes: number, split?: Partial<Record<'focus' | 'manual' | 'meetings', number>>): HistoryDay => ({ date, minutes, ...split });
const week = (minutes: number[]): HistoryDay[] => minutes.map((m, i) => day(`2026-11-${23 + i}`, m));

describe('history logic', () => {
  it('labels a week by its Monday, also across a month', () => {
    expect(weekLabel('2026-11-23')).toBe('23–27 Nov');
    expect(weekLabel('2026-11-23', true)).toBe('23–29 Nov');
    expect(weekLabel('2026-11-30')).toBe('30 Nov – 4 Dec');
    expect(weekLabel('2026-11-30', true)).toBe('30 Nov – 6 Dec');
    expect(weekLabel('2026-12-28', true)).toBe('28 Dec – 3 Jan');
    expect(hasWeekend(week([60, 0, 0, 0, 0, 0, 0]))).toBe(false);
    expect(hasWeekend(week([60, 0, 0, 0, 0, 0, 90]))).toBe(true);
    expect(weekdayOf('2026-11-23')).toBe('Mon');
    expect(weekdayOf('2026-11-29')).toBe('Sun');
  });

  it('writes times like the rest of the desk, and leaves a card without time empty', () => {
    expect([timeText(0), timeText(45), timeText(60), timeText(335)]).toEqual(['0 m', '45 m', '1 h', '5 h 35 m']);
    expect([cardTimeText(0), cardTimeText(75)]).toEqual(['', '1 h 15 m']);
    expect(stepsText({ good: 7, total: 10 })).toBe('7 of 10');
    expect(stepsText({ good: 0, total: 0 })).toBe('0 of 0');
  });

  it('names the weekday a card closed on in local time', () => {
    expect(closedDay(new Date(2026, 10, 26, 15, 0).toISOString())).toBe('Thu');
    expect(closedDay('not a date')).toBe('');
  });

  it('shows Monday to Friday always, the weekend only when time was tracked on it', () => {
    expect(visibleDays(week([60, 0, 0, 0, 0, 0, 0]))).toHaveLength(5);
    expect(visibleDays(week([60, 0, 0, 0, 0, 0, 90])).map(d => d.date)).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-29']);
  });

  it('scales the bars to the longest day but never below a working day (a quiet week looks quiet)', () => {
    expect(barScale(week([0, 0, 0, 0, 0, 0, 0]))).toBe(360);
    expect(barScale(week([60, 120, 0, 0, 0, 0, 0]))).toBe(360);
    expect(barScale(week([60, 500, 0, 0, 0, 0, 0]))).toBe(500);
  });

  it('splits a day into its sources bottom to top, and keeps a day whose split does not add up as one block', () => {
    const segs = daySegments(day('2026-11-24', 180, { focus: 60, manual: 90, meetings: 30 }), 360);
    expect(segs.map(s => [s.source, s.minutes, Math.round(s.percent)])).toEqual([['manual', 90, 25], ['focus', 60, 17], ['meetings', 30, 8]]);
    expect(daySegments(day('2026-11-24', 100), 360).map(s => [s.source, s.minutes])).toEqual([['manual', 100]]);
    expect(daySegments(day('2026-11-24', 100, { focus: 10 }), 360).map(s => [s.source, s.minutes])).toEqual([['manual', 100]]);
    expect(daySegments(day('2026-11-24', 0, { focus: 0, manual: 0, meetings: 0 }), 360)).toEqual([]);
    expect(dayText(day('2026-11-24', 335))).toBe('Tue · 5 h 35 m');
  });

  it('knows an empty week', () => {
    const h = { totals: { logged_minutes: 0 }, closed: [] } as unknown as AgendaHistory;
    expect(isEmptyWeek(h)).toBe(true);
    expect(isEmptyWeek({ ...h, totals: { logged_minutes: 5 } } as unknown as AgendaHistory)).toBe(false);
  });
});
