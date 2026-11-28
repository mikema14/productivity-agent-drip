import type { AgendaCard, AgendaLogged } from './agendaApi';
import { SOURCE_LABEL, SOURCE_LETTER, ageText, lastTimeText, messageText, sessionText } from './deskLogic';
import { ACT, LABEL, newCardButtons } from './deskActions';
import type { DetailActions } from './CardDetail';

/** Parts of the detail: the message, the suggested step (with the new card's buttons, M3), the session, the draft, the problem. */

export function Message({ card }: { card: AgendaCard }) {
  const text = messageText(card);
  if (!text && !card.who) return null;
  return (
    <div className="ad-msg">
      <div className="ad-who">
        <span className={`ad-src ${card.source}`}>{SOURCE_LETTER[card.source]}</span>
        {card.who ? <b style={{ color: 'var(--b-fg)', fontWeight: 500 }}>{card.who}</b> : null}
        <span>{SOURCE_LABEL[card.source]}{card.created_at ? ` · ${ageText(card.created_at)} ago` : ''}</span>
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

export function DetailRunning({ card }: { card: AgendaCard }) {
  const s = card.session;
  const text = card.state === 'approving'
    ? (card.source === 'mail' ? 'Creating a draft in Outlook…' : 'Posting to Easy8…')
    : sessionText(s);
  return <div className="ad-note or" style={{ color: 'var(--b-fg)' }}>{text}</div>;
}

export function DetailQuestion({ card }: { card: AgendaCard }) {
  return <div className="ad-note or"><b>The session needs your decision:</b> {card.reason || ''}</div>;
}

export function DetailStuck({ card }: { card: AgendaCard }) {
  return <div className="ad-note red">{card.state === 'approve_failed' && card.reason && card.source !== 'mail' ? 'Posting failed: ' : ''}{card.reason || 'It got stuck.'}</div>;
}

export function DetailDraft({ card }: { card: AgendaCard }) {
  const d = card.draft;
  if (!d) return null;
  const extra = [d.assignee_name && `assignee → ${d.assignee_name}`, d.status_name && `status → ${d.status_name}`].filter(Boolean);
  const meta = card.source === 'mail' ? 'Reply to the mail · Approve turns it into a draft in Outlook, nothing is sent'
    : card.source === 'idea' ? 'Result of your idea · nothing goes anywhere from Drip'
    : card.source === 'teams' ? 'Reply for Teams · Drip sends nothing: copy the text and send it in Teams yourself'
    : `Comment for Easy8${card.task_id ? ` ${card.task_id}` : ''}${extra.length ? ` · ${extra.join(' · ')}` : ' · assignee and status stay as they are'}`;
  return (
    <div className="ad-doc">
      <div className="dh">{meta}{d.version && d.version > 1 ? ` · version ${d.version}` : ''}</div>
      <div className="db">{d.text}</div>
    </div>
  );
}

export function DetailLogged({ logged }: { logged: AgendaLogged }) {
  return (
    <>
      <div className="ad-note" style={{ color: 'var(--b-gr)' }}>Logged{logged.minutes ? ` ${logged.minutes} min` : ''} to Review in Drip. Nothing went to Easy8.</div>
      <p className="ad-sub">{logged.task ? `Task ${logged.task} · ` : ''}{ageText(logged.at)} ago</p>
    </>
  );
}

export function DetailLogTime({ card }: { card: AgendaCard }) {
  const done = card.state !== 'approved' ? '' : card.source === 'mail' ? 'The draft is in Outlook; sending is up to you. ' : 'Posted to Easy8. ';
  return <div className="ad-note">{done}How much time did it take? It goes to Review in Drip, nothing to Easy8.</div>;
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
