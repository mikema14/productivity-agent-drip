import { useState, type RefObject } from 'react';
import { LABEL } from './deskActions';

interface Props {
  inputRef: RefObject<HTMLInputElement>;
  /** Saves the idea; true = saved (the line empties). */
  onAdd: (text: string, to: 'now' | 'backlog') => Promise<boolean>;
}

/** The idea line above the list (R57): Enter = Now (a card with a suggested step), ⌘Enter = Backlog. N focuses it. */
export default function IdeaLine({ inputRef, onAdd }: Props) {
  const [text, setText] = useState('');
  const add = async (to: 'now' | 'backlog') => {
    if (!text.trim()) {
      inputRef.current?.focus();
      return;
    }
    if (await onAdd(text.trim(), to)) setText('');
  };
  return (
    <div className="ad-idea">
      <input
        ref={inputRef}
        type="text"
        aria-label="Idea"
        placeholder="Idea from your head…"
        title="Enter = Now, ⌘Enter = Backlog"
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur(); return; }
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!e.repeat) void add(e.metaKey || e.ctrlKey ? 'backlog' : 'now');
        }}
      />
      <button type="button" className="ad-btn pri" title="Make a card now (Enter)" onClick={() => void add('now')}>{LABEL.now}</button>
      <button type="button" className="ad-btn" title="Add to Drip's Backlog (⌘Enter)" onClick={() => void add('backlog')}>{LABEL.backlog}</button>
    </div>
  );
}
