import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../../../theme/agendaTokens.css';
import { useAgendaStore, type DeskView } from './agendaStore';
import { buildGroups, ensureSelection, findItem, flatItems, stepSelection } from './deskLogic';
import { useDeskKeys } from './useDeskKeys';
import ViewsNav from './ViewsNav';
import CardList from './CardList';
import CardDetail from './CardDetail';

interface Props {
  /** Switch to the classic page (the iframe). */
  onClassic: () => void;
}

/**
 * The Agenda desk (variant B, the work desk), read-only in M2: views, grouped list, detail. Three panels while the
 * container is wider than 1000 px, one panel (list or detail with a back button) below. Data and polling come from
 * the Agenda store; this screen makes no write on its own (the store's one `open:drip` click aside).
 */
export default function AgendaDesk({ onClassic }: Props) {
  const now = useAgendaStore(s => s.now);
  const error = useAgendaStore(s => s.error);
  const view = useAgendaStore(s => s.view);
  const search = useAgendaStore(s => s.search);
  const selectedId = useAgendaStore(s => s.selectedId);
  const [pane, setPane] = useState<'list' | 'detail'>('list');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => { void useAgendaStore.getState().connect(); }, []);

  const groups = useMemo(() => buildGroups(now, view, search), [now, view, search]);
  const items = useMemo(() => flatItems(groups), [groups]);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // First data: select the first row. Later the store keeps the selection by id (typing in the search never moves it).
  useEffect(() => {
    const st = useAgendaStore.getState();
    if (now && st.selectedId === null && items.length) st.select(items[0].id);
  }, [now, items]);

  const move = useCallback((dir: 1 | -1) => {
    const st = useAgendaStore.getState();
    const id = stepSelection(itemsRef.current, st.selectedId, dir);
    if (id !== st.selectedId) st.select(id);
  }, []);

  const showView = useCallback((v: DeskView) => {
    const st = useAgendaStore.getState();
    st.setView(v);
    st.setSearch('');
    const rows = flatItems(buildGroups(st.now, v));
    st.select(ensureSelection(rows, st.selectedId));
    setPane('list');
  }, []);

  const paneRef = useRef(pane);
  paneRef.current = pane;
  useDeskKeys({
    next: () => move(1),
    prev: () => move(-1),
    search: () => { searchRef.current?.focus(); searchRef.current?.select(); },
    back: () => {
      if (paneRef.current !== 'detail') return false;
      setPane('list');
      return true;
    },
  });

  const item = findItem(now, selectedId);
  return (
    <div className="agenda-desk" data-testid="agenda-desk">
      <div className="ad-app" data-pane={pane}>
        <ViewsNav now={now} view={view} error={error} onView={showView} onClassic={onClassic} />
        <CardList
          ref={searchRef}
          view={view}
          groups={groups}
          selectedId={selectedId}
          search={search}
          loaded={now !== null}
          onSelect={id => { useAgendaStore.getState().select(id); setPane('detail'); }}
          onSearch={text => useAgendaStore.getState().setSearch(text)}
        />
        <CardDetail item={item} view={view} now={now} onBack={() => setPane('list')} onPrev={() => move(-1)} onNext={() => move(1)} />
      </div>
    </div>
  );
}
