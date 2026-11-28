import { useState } from 'react';
import { LABEL } from './deskActions';

interface Props {
  /** The card the note is about; null = the whole of Drip v2. */
  cardId: number | null;
  onSave: (text: string) => Promise<boolean>;
  onClose: () => void;
}

/** One line of feedback (F on a card, or the Feedback button): Enter saves, Esc closes. */
export default function FeedbackField({ cardId, onSave, onClose }: Props) {
  const [text, setText] = useState('');
  const save = async () => {
    if (text.trim() && (await onSave(text.trim()))) onClose();
  };
  return (
    <div className="ad-fb">
      <input
        type="text"
        autoFocus
        aria-label={cardId === null ? 'Feedback on Drip v2' : 'Feedback on the card'}
        placeholder={cardId === null ? 'What annoys you or is missing in Drip v2… (Enter saves)' : 'What is wrong with the card… (Enter saves)'}
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
          if (e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); }
        }}
      />
      <button type="button" className="ad-btn" onClick={() => void save()}>{LABEL.feedbackSave}</button>
    </div>
  );
}
