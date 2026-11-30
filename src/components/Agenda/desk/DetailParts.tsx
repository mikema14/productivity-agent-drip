import { useState } from 'react';
import type { AgendaCard, AgendaLogged } from './agendaApi';
import WhichProject from './WhichProject';
import { SOURCE_LABEL, SOURCE_LETTER, agoText, lastTimeText, messageText } from './deskLogic';
import { LABEL, LATER_CHOICES, newCardButtons } from './deskActions';
import type { DetailActions } from './CardDetail';
import { clockText, useFocusLook, useRemainingSeconds, useTimerPaused } from './focusLink';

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

/** `Focusing 24:31` counting with the timer; only this small part re-renders every second. */
export function FocusClock() {
  const seconds = useRemainingSeconds();
  const paused = useTimerPaused();
  return <>{paused ? 'Paused' : 'Focusing'} {clockText(seconds)}</>;
}

/** On the card's row: shown only on the card whose focus is running. */
export function FocusTag({ cardId }: { cardId: number }) {
  const look = useFocusLook();
  if (look.cardId !== cardId) return null;
  return <span className="ad-or" data-testid="focus-tag"><FocusClock /></span>;
}

/**
 * Focus in the detail (no key, so a typo cannot start a timer). It starts the timer at once on the length the timer
 * had last. While a focus or a break runs the button is disabled and says why; on the card that owns the focus it
 * shows the clock.
 */
export function FocusButton({ card, actions }: { card: AgendaCard; actions: Pick<DetailActions, 'busy' | 'onFocus'> }) {
  const look = useFocusLook();
  if (look.cardId === card.id) {
    return <button type="button" className="ad-btn" disabled title="The timer is running on this card. Pause or finish it in Now."><FocusClock /></button>;
  }
  const why = look.status === 'focus' ? 'A focus session is already running. Finish it in Now first.'
    : look.status === 'break' ? 'A break is running. Skip it in Now first.' : null;
  const title = why ?? `Start a ${look.minutes}-minute focus timer${card.task_id ? ` on task ${card.task_id}` : ' with no task'}`;
  return <button type="button" className="ad-btn" disabled={!!why || actions.busy} title={title} onClick={() => actions.onFocus(card)}>{LABEL.focus}</button>;
}

export function DetailNew({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  const step = card.suggested_step;
  const b = newCardButtons(card);
  const off = actions.busy;
  const pending = card.step_source === 'pending';
  const seen = step?.agent_step === 'nothing, seen';
  const [more, setMore] = useState(false);
  const closeOpen = actions.closeOpenFor === card.id;
  const box = b.asksFolder ? null : pending ? (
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
      {b.asksFolder ? <WhichProject card={card} busy={off} onPick={actions.onPickFolder} /> : null}
      {box}
      {/* option A: Run step (the only primary) · Other step · Close · More (Later, Focus) */}
      <div className="ad-acts">
        {b.run ? <button type="button" className="ad-btn pri lg" data-key="↵" disabled={off} onClick={() => actions.onRun(card)}>{LABEL.run}</button> : null}
        {b.other ? <button type="button" className="ad-btn lg" data-key="S" disabled={off} onClick={() => actions.onOther(card)}>{LABEL.other}</button> : null}
        {b.close ? <button type="button" className={`ad-btn lg${b.closeIsMain ? ' pri' : ''}`} data-key="E" disabled={off} aria-expanded={closeOpen} title="Nothing to do, or not mine" onClick={() => actions.onCloseOpen(card)}>{LABEL.close}</button> : null}
        {b.later ? (
          <span className="ad-more">
            <button type="button" className="ad-btn ghost lg" aria-haspopup="true" aria-expanded={more} disabled={off} onClick={() => setMore(m => !m)}>{LABEL.more}</button>
            {more ? (
              <span className="ad-moremenu" role="group" aria-label="More">
                <button type="button" className="ad-btn ghost" data-key="H" disabled={off} aria-expanded={actions.laterOpenFor === card.id} title="Put it in your plan: Today, This week or Backlog" onClick={() => { setMore(false); actions.onLaterOpen(card); }}>{LABEL.later}</button>
                <FocusButton card={card} actions={actions} />
              </span>
            ) : null}
          </span>
        ) : null}
      </div>
      {b.close && closeOpen ? (
        <div className="ad-acts sec" role="group" aria-label="Close: why">
          <span className="ad-sub">Close:</span>
          <button type="button" className="ad-btn" data-key="1" disabled={off} onClick={() => actions.onAct(card, 'seen')}>{LABEL.seen}</button>
          <button type="button" className="ad-btn" data-key="2" disabled={off} onClick={() => actions.onAct(card, 'notmine')}>{LABEL.notMine}</button>
          <button type="button" className="ad-btn ghost" data-key="Esc" onClick={actions.onCloseClose}>{LABEL.cancel}</button>
        </div>
      ) : null}
      {b.later && actions.laterOpenFor === card.id ? (
        <div className="ad-acts sec" role="group" aria-label="Later: where in your plan">
          <span className="ad-sub">Later, in Plan:</span>
          {LATER_CHOICES.map(c => (
            <button key={c.to} type="button" className="ad-btn" data-key={c.key} disabled={off} onClick={() => actions.onLater(card, c.to)}>{c.label}</button>
          ))}
          <button type="button" className="ad-btn ghost" data-key="Esc" onClick={actions.onLaterClose}>{LABEL.cancel}</button>
        </div>
      ) : null}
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
      {card.plan ? <div><div className="k">In your plan</div><div className="v">{LATER_CHOICES.find(c => c.to === card.plan?.column)?.label ?? card.plan.column}{card.plan.list ? ` · ${card.plan.list}` : ''}</div></div> : null}
      {card.focus_minutes_today ? <div><div className="k">Focus today</div><div className="v">{card.focus_minutes_today} min{card.focus_sessions_today && card.focus_sessions_today > 1 ? ` · ${card.focus_sessions_today} sessions` : ''}</div></div> : null}
      {card.shadow_line ? <div data-testid="shadow-line"><div className="k">Shadow</div><div className="v">{card.shadow_line}</div></div> : null}
      {card.url ? <div><div className="k">Link</div><div className="v"><a href={card.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--b-acc-tx)' }}>Open the source</a></div></div> : null}
    </aside>
  );
}
