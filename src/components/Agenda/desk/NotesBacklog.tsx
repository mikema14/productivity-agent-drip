import { useEffect, useState } from 'react';
import { agendaGet, type AgendaNotes, type NoteState } from './agendaApi';

const STATE_LABEL: Record<NoteState, string> = { new: 'New', batched: 'In a batch', built: 'Built', installed: 'Installed' };
const ORDER: NoteState[] = ['new', 'batched', 'built', 'installed'];

/**
 * The hidden Drip-only backlog (batch 1, decision 9): every feedback note with its state, newest first. It opens with the
 * sidebar's Feedback button, next to the note field; notes are no cards and appear nowhere else. Read only: the builder moves
 * a note along (new, in a batch, built, installed).
 */
export default function NotesBacklog({ reloadKey, onClose }: { reloadKey: number; onClose: () => void }) {
  const [data, setData] = useState<AgendaNotes | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void agendaGet<AgendaNotes>('/api/notes').then(r => {
      if (!alive) return;
      if (r.ok && r.data && Array.isArray(r.data.notes)) { setData(r.data); setFailed(false); } else setFailed(true);
    });
    return () => { alive = false; };
  }, [reloadKey]);
  const counts = data ? ORDER.filter(s => data.counts[s]).map(s => `${data.counts[s]} ${STATE_LABEL[s].toLowerCase()}`).join(' · ') : '';
  return (
    <section className="ad-notes" aria-label="Feedback notes">
      <div className="ad-noteshead">
        <b>Notes about Drip</b>
        <span className="c">{data ? data.notes.length : ''}</span>
        <span className="sp" />
        <button type="button" className="ad-btn ghost" onClick={onClose}>Close</button>
      </div>
      {counts ? <div className="ad-notescount">{counts}</div> : null}
      {failed ? <div className="ad-note red" role="status">The notes did not load.</div> : null}
      {data && !data.notes.length ? <div className="ad-notescount">No notes yet.</div> : null}
      <ul className="ad-noteslist">
        {(data?.notes ?? []).map(n => (
          <li key={n.id} data-state={n.state}>
            <span className={`ad-notestate ${n.state}`}>{STATE_LABEL[n.state]}</span>
            <span className="t">{n.text}</span>
            <span className="m">{n.at}{n.about !== 'panel' ? ` · ${n.about}` : ''}{n.files.length ? ` · ${n.files.length} screenshot${n.files.length > 1 ? 's' : ''}` : ''}{n.batch ? ` · ${n.batch}` : ''}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
