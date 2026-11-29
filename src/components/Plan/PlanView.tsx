import { useEffect } from 'react';
import ListsPanel from '../Layout/ListsPanel';
import PlanHeader from './PlanHeader';
import PlanBoard from './PlanBoard';
import { useListsStore } from '../../stores/listsStore';
import type { ViewId } from '../Layout/views';

interface PlanViewProps {
  view: ViewId;
  onNavigate: (view: ViewId) => void;
  onCreateList: () => void;
  /** Inside the Overview (the Agenda's second view): the Overview's own header stands for Plan's. */
  embedded?: boolean;
}

/** The Plan board = header on top, then the lists panel beside the board. It lives in the Agenda's Overview (Board). */
export default function PlanView({ view, onNavigate, onCreateList, embedded = false }: PlanViewProps) {
  const loadItems = useListsStore(s => s.loadItems);
  // ListsPanel loads the lists itself; the items are loaded once here for both scopes.
  useEffect(() => { loadItems(); }, []);

  return (
    <div className="flex flex-col h-full">
      {embedded ? null : <PlanHeader />}
      <div className="flex flex-1 min-h-0">
        <ListsPanel view={view} onNavigate={onNavigate} onCreateList={onCreateList} />
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <PlanBoard scope={view === 'lists' ? 'list' : 'all'} onNavigate={onNavigate} />
        </div>
      </div>
    </div>
  );
}
