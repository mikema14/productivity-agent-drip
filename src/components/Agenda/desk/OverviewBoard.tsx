import { useState } from 'react';
import PlanView from '../../Plan/PlanView';
import { OverviewHeader } from './OverviewView';
import type { OverviewMode } from './agendaStore';
import type { ViewId } from '../../Layout/views';

interface Props {
  count: number;
  waiting: number;
  lists: number;
  loggedMinutes: number;
  onMode: (m: OverviewMode) => void;
  onNavigate: (view: ViewId) => void;
  onCreateList: () => void;
}

/** Overview as a board: today's Plan board with its lists (columns Today, This week, Backlog), unchanged, under the same header. */
export default function OverviewBoard({ count, waiting, lists, loggedMinutes, onMode, onNavigate, onCreateList }: Props) {
  // The lists panel switches between All tasks and one list with the old view ids; here that is the board's own state, not a screen.
  const [scope, setScope] = useState<ViewId>('all-lists');
  const navigate = (view: ViewId) => { if (view === 'lists' || view === 'all-lists') setScope(view); else onNavigate(view); };
  return (
    <section className="ad-ovboard" aria-label="Overview board">
      <OverviewHeader count={count} waiting={waiting} lists={lists} loggedMinutes={loggedMinutes} mode="board" onMode={onMode} />
      <div className="ad-ovboardbody">
        <PlanView view={scope} onNavigate={navigate} onCreateList={onCreateList} embedded />
      </div>
    </section>
  );
}
