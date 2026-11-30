import { useEffect, useMemo, useRef, useState } from 'react';
import { agendaPost, type AgendaCard } from './agendaApi';
import { rankFolders } from './deskLogic';

interface FolderRow { path: string; label: string }
interface FolderList { ok?: boolean; suggested?: FolderRow[]; folders?: FolderRow[] }

/**
 * "Which project?" (batch 1, decision 12): the step agent was not sure of the card's project, so there is no step yet. Marek types
 * to filter the folders (nearest match first, the name matches of the card on top), Enter or a click picks one. The pick is
 * remembered for the card's Easy8 project and sender, and the step is proposed after it.
 */
export default function WhichProject({ card, busy, onPick }: { card: AgendaCard; busy: boolean; onPick: (card: AgendaCard, folder: string) => void }) {
  const [list, setList] = useState<FolderList | null>(null);
  const [failed, setFailed] = useState(false);
  const [find, setFind] = useState('');
  const [hi, setHi] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    let alive = true;
    void agendaPost<FolderList>('/api/folders', { id: card.id }).then(r => {
      if (!alive) return;
      if (r.ok && r.data && Array.isArray(r.data.folders)) { setList(r.data); setFailed(false); } else setFailed(true);
    });
    return () => { alive = false; };
  }, [card.id]);
  const all = useMemo(() => {
    const first = list?.suggested ?? [];
    const known = new Set(first.map(f => f.path));
    return [...first, ...(list?.folders ?? []).filter(f => !known.has(f.path))];
  }, [list]);
  const ranked = useMemo(() => rankFolders(all, find), [all, find]);
  useEffect(() => { (listRef.current?.children[hi] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' }); }, [hi, ranked]);
  const pick = (f: FolderRow | undefined) => { if (f && !busy) onPick(card, f.path); };
  return (
    <div className="ad-which" data-testid="which-project">
      <h4 className="ad-whichh">Which project?</h4>
      <p className="ad-sub">Drip is not sure which project this belongs to. Pick its folder; the step is proposed after that.</p>
      <input
        className="ad-palfind"
        type="text"
        role="combobox"
        aria-label="Search project folders"
        aria-expanded="true"
        aria-controls={`which-list-${card.id}`}
        aria-autocomplete="list"
        aria-activedescendant={ranked[hi] ? `which-opt-${card.id}-${hi}` : undefined}
        placeholder="Type to search folders (↑↓, Enter picks)"
        value={find}
        disabled={busy}
        onChange={e => { setFind(e.target.value); setHi(0); }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (ranked.length) setHi(h => (e.key === 'ArrowDown' ? Math.min(h + 1, ranked.length - 1) : Math.max(h - 1, 0)));
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            if (find) { e.preventDefault(); setFind(''); setHi(0); } else e.currentTarget.blur();
          } else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && !e.nativeEvent.isComposing) {
            e.preventDefault();
            pick(ranked[hi]);
          }
        }}
      />
      <ul id={`which-list-${card.id}`} ref={listRef} className="ad-folderlist" role="listbox" aria-label="Project folders">
        {failed ? <li className="empty" role="presentation">The folders did not load.</li>
          : !list ? <li className="empty" role="presentation">Loading…</li>
          : ranked.length === 0 ? <li className="empty" role="presentation">No folder matches</li>
          : ranked.map((f, i) => (
            <li
              key={f.path}
              id={`which-opt-${card.id}-${i}`}
              role="option"
              aria-selected={i === hi}
              className={i === hi ? 'hi' : undefined}
              onMouseDown={e => e.preventDefault()}
              onClick={() => pick(f)}
            >{f.label}</li>
          ))}
      </ul>
    </div>
  );
}
