import { forwardRef } from 'react';
import type { DeskView } from './agendaStore';
import { VIEW_LABEL, flatItems, type DeskGroup } from './deskLogic';
import CardRow from './CardRow';
import Kbd from './Kbd';

interface Props {
  view: DeskView;
  groups: DeskGroup[];
  selectedId: number | null;
  search: string;
  loaded: boolean;
  onSelect: (id: number) => void;
  onSearch: (text: string) => void;
}

const EMPTY: Record<DeskView, [string, string]> = {
  waiting: ['Nothing is waiting', 'New items from Easy8, Teams and mail load every 15 minutes.'],
  running: ['Nothing is running', 'Sessions you start show up here.'],
  log: ['Nothing to log', 'Finished cards that ask how long they took show up here.'],
  info: ['Nothing for info', 'Items that need no act of yours show up here.'],
};

/** Middle column (B4): header with search, then the grouped rows. */
const CardList = forwardRef<HTMLInputElement, Props>(function CardList({ view, groups, selectedId, search, loaded, onSelect, onSearch }, searchRef) {
  const total = flatItems(groups).length;
  return (
    <section className="ad-list" aria-label={VIEW_LABEL[view]}>
      <div className="ad-lhead">
        <h2>{VIEW_LABEL[view]}</h2>
        <span className="c">{total}</span>
        <label className="ad-search">
          <input
            ref={searchRef}
            type="search"
            aria-label="Search"
            placeholder="Search"
            value={search}
            onChange={e => onSearch(e.target.value)}
            onKeyDown={e => {
              if (e.key !== 'Escape') return;
              e.preventDefault();
              if (search) onSearch('');
              else e.currentTarget.blur();
            }}
          />
          <Kbd>⌘K</Kbd>
        </label>
      </div>
      <div className="ad-scroll" role="listbox" aria-label={`${VIEW_LABEL[view]} cards`}>
        {groups.map(g => (
          <div key={g.key} role="group" aria-label={g.label}>
            <div className="ad-gh">{g.label} <span className="c">{g.items.length}</span></div>
            {g.items.map(i => <CardRow key={i.id} item={i} selected={i.id === selectedId} onSelect={onSelect} />)}
          </div>
        ))}
        {total === 0 && (
          <div className="ad-empty">
            {!loaded ? <b>Loading…</b> : search.trim() ? <b>No card matches “{search.trim()}”</b> : <><b>{EMPTY[view][0]}</b>{EMPTY[view][1]}</>}
          </div>
        )}
      </div>
    </section>
  );
});

export default CardList;
