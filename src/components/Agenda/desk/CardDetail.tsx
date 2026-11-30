import type { AgendaCard, AgendaNow, PlanColumn } from './agendaApi';
import { SOURCE_LABEL, VIEW_LABEL, cardStatus, folderTail, titleOf, type DeskItem } from './deskLogic';
import type { ActKind, ShadowChoice } from './deskActions';
import FeedbackField from './FeedbackField';
import type { DeskView } from './agendaStore';
import { DetailInfo, DetailLogged, DetailNew, FocusButton, Message, PropsColumn } from './DetailParts';
import { DetailLogTime } from './TimeParts';
import type { TimeDraft } from './deskTime';
import { DetailDraft, DetailLesson, DetailQuestion, DetailRunning, DetailStuck } from './DraftParts';
import type { DraftMode } from './useDeskActions';
import Kbd from './Kbd';
import { ShadowDraft, ShadowFlag } from './ShadowParts';

export interface DetailActions {
  busy: boolean;
  onRun: (c: AgendaCard) => void;
  onOther: (c: AgendaCard) => void;
  onAct: (c: AgendaCard, kind: ActKind) => void;
  /** Later: card id whose choice (Today / This week / Backlog) is open, the button that opens it, the choice, and closing it. */
  laterOpenFor: number | null;
  onLaterOpen: (c: AgendaCard) => void;
  onLater: (c: AgendaCard, to: PlanColumn) => void;
  onLaterClose: () => void;
  onFeedback: (c: AgendaCard) => void;
  /** Focus: start the timer on the card's task (the server never hears of it until the session is saved). */
  onFocus: (c: AgendaCard) => void;
  /** Card id whose feedback field is open (null = none or the general one). */
  feedbackOpenFor: number | null;
  onFeedbackSave: (c: AgendaCard, text: string) => Promise<boolean>;
  onFeedbackClose: () => void;
  /** Stuck card: Try again opens the launch panel. */
  onTryAgain: (c: AgendaCard) => void;
  /** Shadow draft: Use / Edit / Ignore, and "the detail drew it" (logged once per draft). */
  onShadow: (c: AgendaCard, choice: ShadowChoice) => void;
  onShadowShown: (c: AgendaCard) => void;
  onApprove: (c: AgendaCard) => void;
  onSave: (c: AgendaCard, text: string) => void;
  onCancelEdit: (c: AgendaCard) => void;
  onReply: (c: AgendaCard, text: string, question: boolean) => void;
  onChat: (c: AgendaCard) => void;
  onCopy: (c: AgendaCard) => void;
  /** Edit / Reply state of a card, the text typed there, the server's reason for a refused Approve. */
  modeOf: (id: number) => DraftMode | undefined;
  setMode: (id: number, m: DraftMode | undefined) => void;
  textOf: (key: string) => string | undefined;
  setText: (key: string, v: string | undefined) => void;
  noticeOf: (id: number) => string | undefined;
  /** Log time: what is chosen or typed for a card, Log, and Open Review (back to Drip's Review on today). */
  timeOf: (id: number) => TimeDraft;
  setTime: (id: number, patch: Partial<TimeDraft>) => void;
  onLog: (c: AgendaCard) => void;
  onReview: (id: number) => void;
  /** Card id waiting for the second 0 (No time by key needs two presses), or null. */
  noTimeArmed?: number | null;
}

interface CardDetailProps {
  item: DeskItem | null;
  view: DeskView;
  now: AgendaNow | null;
  onBack: () => void;
  onPrev: () => void;
  onNext: () => void;
  actions: DetailActions;
}

/** Right panel (B9–B12): head with J / K, title, status, message and the part for the card's state (a new card has its buttons, M3). */
export default function CardDetail({ item, view, now, onBack, onPrev, onNext, actions }: CardDetailProps) {
  const back = (
    <button type="button" className="ad-back" onClick={onBack}>‹ {VIEW_LABEL[view]}</button>
  );
  if (!item) {
    return <section className="ad-detail" aria-label="Detail">{back}<div className="ad-pad">{now ? 'Select a card to see it here.' : 'Loading…'}</div></section>;
  }

  const nav = (
    <span className="nav">
      <button type="button" className="ad-btn ghost" aria-label="Previous card" title="Previous card (K or ↑)" onClick={onPrev}><span aria-hidden="true">↑</span> <Kbd>K</Kbd></button>
      <button type="button" className="ad-btn ghost" aria-label="Next card" title="Next card (J or ↓)" onClick={onNext}><span aria-hidden="true">↓</span> <Kbd>J</Kbd></button>
    </span>
  );

  if (item.kind === 'logged') {
    const l = item.logged;
    return (
      <section className="ad-detail" aria-label="Detail">
        {back}
        <div className="ad-dhead"><b>{SOURCE_LABEL[l.source as keyof typeof SOURCE_LABEL] ?? l.source}</b>{nav}</div>
        <div className="ad-dbody" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div className="ad-main"><h3 className="ad-h">{titleOf(l)}</h3><DetailLogged logged={l} onReview={actions.onReview} /></div>
        </div>
      </section>
    );
  }

  const c = item.card;
  const st = cardStatus(c);
  const inLog = view === 'log';
  // a finished card (Log time) or one being posted has nothing left to work on
  const canFocus = !inLog && c.state !== 'approving' && c.source !== 'lesson';
  const crumb = [c.folder_label, c.task_id ? `${SOURCE_LABEL[c.source]} ${c.task_id}` : SOURCE_LABEL[c.source]].filter(Boolean);
  return (
    <section className="ad-detail" aria-label="Detail">
      {back}
      <div className="ad-dhead">
        {crumb.map((p, i) => (i === 0 && crumb.length > 1 ? <span key={i}>{p} /</span> : <b key={i}>{p}</b>))}
        {nav}
      </div>
      <div className="ad-dbody">
        <div className="ad-main">
          <h3 className="ad-h">
            {c.url ? <a href={c.url} target="_blank" rel="noopener noreferrer">{titleOf(c)}</a> : titleOf(c)}
            {c.is_test ? <> <span className="ad-tag">Test</span></> : null}
          </h3>
          <div className="ad-status"><span className={`ad-st ${st.dot}`} aria-hidden="true" />{st.label}</div>
          <Message card={c} />
          {!inLog && c.state === 'new' && c.shadow?.draft ? <ShadowDraft card={c} actions={actions} /> : null}
          {!inLog && c.state === 'new' && !c.shadow?.draft && c.shadow?.flag ? <ShadowFlag reason={c.shadow.flag} /> : null}
          {inLog ? <DetailLogTime card={c} actions={actions} /> : null}
          {!inLog && c.state === 'new' ? <DetailNew card={c} actions={actions} /> : null}
          {!inLog && c.state === 'info' ? <DetailInfo card={c} actions={actions} /> : null}
          {!inLog && (c.state === 'running' || c.state === 'approving') ? <DetailRunning card={c} actions={actions} /> : null}
          {!inLog && c.state === 'waiting' && !c.draft ? <DetailQuestion card={c} actions={actions} /> : null}
          {!inLog && (c.state === 'stuck' || c.state === 'approve_failed') ? <DetailStuck card={c} actions={actions} /> : null}
          {c.draft && c.source === 'lesson' ? <DetailLesson card={c} actions={actions} /> : null}
          {c.draft && c.source !== 'lesson' ? <DetailDraft card={c} actions={actions} /> : null}
          {actions.feedbackOpenFor === c.id ? (
            <FeedbackField key={c.id} cardId={c.id} onSave={t => actions.onFeedbackSave(c, t)} onClose={actions.onFeedbackClose} />
          ) : (
            <div className="ad-acts">
              {canFocus ? <FocusButton card={c} actions={actions} /> : null}
              <button type="button" className="ad-btn ghost" data-key="F" onClick={() => actions.onFeedback(c)}>Feedback on the card</button>
            </div>
          )}
        </div>
        <PropsColumn card={c} folder={folderTail(c.folder)} />
      </div>
    </section>
  );
}
