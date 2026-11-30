import { useEffect, useRef, useState, type RefObject } from 'react';
import IdeaLine from './IdeaLine';
import FeedbackField from './FeedbackField';
import NotesBacklog from './NotesBacklog';
import type { NoiseSuggestion } from './agendaApi';

export interface DeskTopProps {
  ideaRef: RefObject<HTMLInputElement>;
  onIdea: (text: string, to: 'now' | 'backlog') => Promise<boolean>;
  /** The general feedback field (Feedback button), null = closed. */
  feedback: { onSave: (text: string, images?: string[]) => Promise<boolean>; onClose: () => void } | null;
  /** "Stop making cards from <sender>?" (decision 16): shown after the third "Not mine"; a click is the only way a rule starts. */
  noise: NoiseSuggestion[];
  onNoise: (key: string, choice: 'mute' | 'keep') => void;
}

/** What sits above the list in every card view and in Today: the idea line, the Feedback field with the notes list, and the rule suggestions. */
export default function DeskTop({ ideaRef, onIdea, feedback, noise, onNoise }: DeskTopProps) {
  // the Feedback button opens the notes list next to the note field; it stays after a note is saved (the list shows it), until Close
  const [notes, setNotes] = useState(false);
  const [saved, setSaved] = useState(0);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (feedback) setNotes(true);
    else if (wasOpen.current) setSaved(n => n + 1);
    wasOpen.current = !!feedback;
  }, [feedback]);
  return (
    <>
      <IdeaLine inputRef={ideaRef} onAdd={onIdea} />
      {noise.map(n => (
        <div key={n.key} className="ad-note ad-noise" role="group" aria-label="Rule suggestion">
          <span>{n.label} <span className="ad-sub">You said Not mine {n.count} times.</span></span>
          <span className="ad-acts">
            <button type="button" className="ad-btn" onClick={() => onNoise(n.key, 'mute')}>Stop making cards</button>
            <button type="button" className="ad-btn ghost" onClick={() => onNoise(n.key, 'keep')}>Keep them</button>
          </span>
        </div>
      ))}
      {feedback ? <FeedbackField cardId={null} onSave={feedback.onSave} onClose={feedback.onClose} /> : null}
      {notes ? <NotesBacklog reloadKey={saved} onClose={() => setNotes(false)} /> : null}
    </>
  );
}
