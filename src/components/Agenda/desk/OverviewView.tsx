import { hoursText } from './todayLogic';

interface HeaderProps {
  count: number;
  waiting: number;
  lists: number;
  /** Minutes tracked this week (the sum of the week's per-task minutes). */
  loggedMinutes: number;
}

/** The header of the Overview board (decision 8: the Overview is the board only; the List switch is gone). */
export function OverviewHeader({ count, waiting, lists, loggedMinutes }: HeaderProps) {
  return (
    <div className="ad-lhead">
      <h2>Overview</h2>
      <span className="c" data-testid="overview-count">{count}</span>
      <span className="c" data-testid="overview-stats">{waiting} waiting on you · {lists} {lists === 1 ? 'list' : 'lists'} · <span data-testid="overview-logged">{hoursText(loggedMinutes)}</span> tracked this week</span>
    </div>
  );
}
