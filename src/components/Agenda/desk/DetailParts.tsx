import type { AgendaCard, AgendaLogged } from './agendaApi';
import { SOURCE_LABEL, SOURCE_LETTER, agoText, lastTimeText, messageText } from './deskLogic';
import { ACT, LABEL, newCardButtons } from './deskActions';
import type { DetailActions } from './CardDetail';

/** Parts of the detail: the message, the suggested step (with the new card's buttons, M3), time. Session work and drafts are in DraftParts. */

export function Message({ card }: { card: AgendaCard }) {
  const text = messageText(card);
  if (!text && !card.who) return null;
  return (
    <div className="ad-msg">
      <div className="ad-who">
        <span className={`ad-src ${card.source}`}>{SOURCE_LETTER[card.source]}</span>
        {card.who ? <b style={{ color: 'var(--b-fg)', fontWeight: 500 }}>{card.who}</b> : null}
        <span>{SOURCE_LABEL[card.source]}{card.created_at ? ` · ${agoText(card.created_at)}` : ''}</span>
      </div>
      {text}
    </div>
  );
}

export function DetailNew({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  const step = card.suggested_step;
  const b = newCardButtons(card);
  const off = actions.busy;
  const pending = card.step_source === 'pending';
  const seen = step?.agent_step === 'nothing, seen';
  const seenBtn = (main: boolean) => (
    <button type="button" className={`ad-btn${main ? ' pri' : ' ghost'}`} data-key="E" disabled={off} title="The card disappears with no work" onClick={() => actions.onAct(card, 'seen')}>{ACT.seen.label}</button>
  );
  const box = pending ? (
    <div className="ad-box"><span className="lbl">Suggested step</span><span>The agent is suggesting a step…</span></div>
  ) : !step ? (
    <div className="ad-box"><span className="lbl">Suggested step</span><span>No sure step. Write your own.</span></div>
  ) : (
    <div className="ad-box">
      <span className="lbl">{seen ? 'The agent says' : 'Suggested step'}</span>
      <span className="nm">{step.label}</span>
      {step.note ? <span className="why">{step.note}</span> : null}
      {step.why ? <span className="why">{step.rule === 'agent' ? 'Suggested by the agent: ' : step.rule ? `Rule ${step.rule}: ` : ''}{step.why}</span> : null}
      {card.alt_step ? <span className="why">Other step: {card.alt_step.label}</span> : null}
    </div>
  );
  return (
    <>
      {box}
      <div className="ad-acts">
        {b.run ? <button type="button" className="ad-btn pri lg" data-key="↵" disabled={off} onClick={() => actions.onRun(card)}>{LABEL.run}</button> : null}
        {b.seenIsMain ? seenBtn(true) : null}
        {b.other ? <button type="button" className="ad-btn lg" data-key="S" disabled={off} onClick={() => actions.onOther(card)}>{LABEL.other}</button> : null}
      </div>
      <div className="ad-acts sec">
        {b.seen && !b.seenIsMain ? seenBtn(false) : null}
        {b.snooze ? <button type="button" className="ad-btn ghost" data-key="H" disabled={off} onClick={() => actions.onAct(card, 'snooze')}>{ACT.snooze.label}</button> : null}
        {b.dismiss ? <button type="button" className="ad-btn ghost" data-key="⌫" disabled={off} onClick={() => actions.onAct(card, 'dismiss')}>{ACT.dismiss.label}</button> : null}
      </div>
    </>
  );
}

/** A "For info" item (B13): it needs nothing from you; "To card" turns it into a card in Waiting on you (the server's `promote`). */
export function DetailInfo({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  return (
    <div className="ad-acts">
      <button type="button" className="ad-btn" disabled={actions.busy} title="Make it a card in Waiting on you" onClick={() => actions.onAct(card, 'promote')}>{LABEL.toCard}</button>
    </div>
  );
}

export function DetailLogged({ logged, onReview }: { logged: AgendaLogged; onReview: (id: number) => void }) {
  return (
    <>
      <div className="ad-note" style={{ color: 'var(--b-gr)' }}>Logged{logged.minutes ? ` ${logged.minutes} min` : ''} to Review in Drip. Nothing went to Easy8.</div>
      <p className="ad-sub">{logged.task ? `Task ${logged.task} · ` : ''}{agoText(logged.at)}</p>
      <div className="ad-acts"><button type="button" className="ad-btn ghost" data-key="G R" onClick={() => onReview(logged.id)}>{LABEL.openReview}</button></div>
    </>
  );
}

/** Right column of the detail (B10): source, client, folder, task, last time. */
export function PropsColumn({ card, folder }: { card: AgendaCard; folder: string | null }) {
  const last = lastTimeText(card.last_time);
  return (
    <aside className="ad-props" aria-label="Properties">
      <div><div className="k">Source</div><div className="v"><span className={`ad-src ${card.source}`}>{SOURCE_LETTER[card.source]}</span>{SOURCE_LABEL[card.source]}{card.trigger ? ` · ${card.trigger}` : ''}</div></div>
      {card.task_id ? <div><div className="k">Task</div><div className="v ad-id">{card.task_id}</div></div> : null}
      {card.client && card.folder_label ? <div><div className="k">Client</div><div className="v"><span className="ad-tag cl">{card.folder_label}</span></div></div> : null}
      {folder ? <div><div className="k">Folder</div><div className="v ad-id">{folder}</div></div> : null}
      {last ? <div><div className="k">Last time on this task</div><div className="v">{last}</div></div> : null}
      {card.url ? <div><div className="k">Link</div><div className="v"><a href={card.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--b-acc-tx)' }}>Open the source</a></div></div> : null}
    </aside>
  );
}
