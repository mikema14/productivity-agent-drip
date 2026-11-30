import { useEffect, useRef } from 'react';
import { FocusClock, FocusTag } from './DetailParts';
import { SOURCE_LABEL, SOURCE_LETTER, ageText, cardStatus, titleOf, type DeskItem } from './deskLogic';

interface Props {
  item: DeskItem;
  selected: boolean;
  onSelect: (id: number) => void;
  /** Today: the timer is focusing on this card's task (shows the clock like the card that started it). */
  focusing?: boolean;
}

/** One dense row (B5–B8): state dot, title, age; below it source, task number, client, step or state.  */
export default function CardRow({ item, selected, onSelect, focusing }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  if (item.kind === 'logged') {
    const l = item.logged;
    return (
      <div ref={ref} role="option" aria-selected={selected} className="ad-row" onClick={() => onSelect(item.id)}>
        <span className="ad-st done" aria-hidden="true" />
        <span className="t" title={titleOf(l)}>{titleOf(l)}</span>
        <span className="age">{ageText(l.at)}</span>
        <span className="s">
          <span className="ad-gr">Logged{l.minutes ? ` ${l.minutes} min` : ''}</span>
          {l.task ? <span className="ad-id">{l.task}</span> : null}
        </span>
      </div>
    );
  }

  const c = item.card;
  const st = cardStatus(c);
  const tone = st.tone === 'or' ? 'ad-or' : st.tone === 'red' ? 'ad-red' : st.tone === 'gr' ? 'ad-gr' : '';
  const asks = c.state === 'new' && c.step_source === 'needs_folder';
  const step = c.state === 'new' && c.step_source !== 'pending' && !asks ? c.suggested_step?.label : null;
  const question = (c.state === 'waiting' && !c.draft) || c.state === 'stuck' || c.state === 'approve_failed' ? c.reason : null;
  return (
    <div ref={ref} role="option" aria-selected={selected} className="ad-row" data-card-id={c.id} onClick={() => onSelect(item.id)}>
      <span className={`ad-st ${st.dot}`} aria-hidden="true" />
      <span className="t" title={titleOf(c)}>{titleOf(c)}</span>
      <span className="age">{ageText(c.created_at)}</span>
      <span className="s">
        <span className={`ad-src ${c.source}`} title={SOURCE_LABEL[c.source]}>{SOURCE_LETTER[c.source]}</span>
        {c.task_id ? <span className="ad-id">{c.task_id}</span> : null}
        {c.who && c.source !== 'easy8' ? <span>{c.who}</span> : null}
        {c.folder_label ? <span className={`ad-tag${c.client ? ' cl' : ''}`}>{c.folder_label}</span> : null}
        {c.is_test ? <span className="ad-tag">Test</span> : null}
        {focusing ? <span className="ad-or" data-testid="focus-tag"><FocusClock /></span> : <FocusTag cardId={c.id} />}
        {step ? <span className="ad-step">{step}</span> : asks ? <span className="ad-or">Which project?</span> : c.state === 'new' && !c.suggested_step && c.step_source !== 'pending' ? <span>no step</span> : null}
        {c.state === 'new' && c.shadow?.draft ? <span className="ad-tag" data-testid="shadow-ready" title="A draft is ready inside the card">draft ready</span> : null}
        {c.state !== 'new' ? <span className={tone}>{st.label}</span> : c.step_source === 'pending' ? <span>{st.label}…</span> : null}
      </span>
      {question ? <div className="q">{question}</div> : null}
    </div>
  );
}
