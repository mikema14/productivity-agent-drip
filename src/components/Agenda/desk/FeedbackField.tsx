import { useRef, useState } from 'react';
import { LABEL } from './deskActions';

export const MAX_SHOTS = 5;
export const MAX_SHOT_BYTES = 10 * 1024 * 1024;

interface Props {
  /** The card the note is about; null = the whole of Drip v2 (this one takes screenshots). */
  cardId: number | null;
  onSave: (text: string, images?: string[]) => Promise<boolean>;
  onClose: () => void;
  /** `why`: the one-line reason after a step choice (Enter saves, Esc skips); no screenshots. */
  variant?: 'note' | 'why';
}

interface Shot { key: number; data: string }

const readAsDataUrl = (f: File): Promise<string> => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(f);
});

/**
 * One line of feedback (F on a card, or the Feedback button): Enter saves, Esc closes. The general one (no card) also takes
 * screenshots: ⌘V of an image or a dropped png / jpg file, up to 5 of 10 MB each, shown as thumbnails with a remove cross.
 */
export default function FeedbackField({ cardId, onSave, onClose, variant = 'note' }: Props) {
  const [text, setText] = useState('');
  const [shots, setShots] = useState<Shot[]>([]);
  const [problem, setProblem] = useState('');
  const serial = useRef(0);
  const why = variant === 'why';
  const withShots = cardId === null && !why;

  const add = async (files: File[]) => {
    const wanted = files.filter(f => f.type.startsWith('image/'));
    if (!wanted.length) return;
    let room = MAX_SHOTS - shots.length;
    const next: Shot[] = [];
    let msg = '';
    for (const f of wanted) {
      if (f.type !== 'image/png' && f.type !== 'image/jpeg') { msg = 'Only png or jpg images.'; continue; }
      if (f.size > MAX_SHOT_BYTES) { msg = 'An image is over 10 MB.'; continue; }
      if (room <= 0) { msg = `At most ${MAX_SHOTS} images.`; break; }
      room -= 1;
      try { next.push({ key: serial.current++, data: await readAsDataUrl(f) }); } catch { msg = 'An image could not be read.'; }
    }
    setProblem(msg);
    if (next.length) setShots(s => [...s, ...next].slice(0, MAX_SHOTS));
  };

  const save = async () => {
    if (!text.trim() && !shots.length) return;
    if (await onSave(text.trim(), shots.length ? shots.map(s => s.data) : undefined)) onClose();
  };
  const label = why ? 'Why' : cardId === null ? 'Feedback on Drip v2' : 'Feedback on the card';
  const placeholder = why
    ? 'Why? A few words (Enter saves, Esc skips)'
    : cardId === null ? 'What annoys you or is missing in Drip v2… (Enter saves; paste or drop a screenshot)' : 'What is wrong with the card… (Enter saves)';
  return (
    <div
      className="ad-fb"
      onDragOver={withShots ? e => e.preventDefault() : undefined}
      onDrop={withShots ? e => { e.preventDefault(); void add([...e.dataTransfer.files]); } : undefined}
    >
      <input
        type="text"
        autoFocus
        aria-label={label}
        placeholder={placeholder}
        value={text}
        onChange={e => setText(e.target.value)}
        onPaste={withShots ? e => {
          const files = [...e.clipboardData.files].filter(f => f.type.startsWith('image/'));
          if (files.length) { e.preventDefault(); void add(files); }
        } : undefined}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
          if (e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); }
        }}
      />
      <button type="button" className="ad-btn" onClick={() => void save()}>{LABEL.feedbackSave}</button>
      {withShots && (shots.length || problem) ? (
        <div className="ad-fbthumbs">
          {shots.map((s, i) => (
            <span key={s.key} className="ad-fbthumb">
              <img src={s.data} alt={`Screenshot ${i + 1}`} />
              <button type="button" aria-label={`Remove screenshot ${i + 1}`} onClick={() => setShots(x => x.filter(y => y.key !== s.key))}>{'\u00d7'}</button>
            </span>
          ))}
          {shots.length ? <span className="ad-fbcount">{shots.length} of {MAX_SHOTS}</span> : null}
          {problem ? <span className="ad-fbnote" role="alert">{problem}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
