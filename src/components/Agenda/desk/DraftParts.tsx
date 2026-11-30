import { useEffect, useState } from 'react';
import type { AgendaCard } from './agendaApi';
import { ACT, LABEL } from './deskActions';
import { canApprove, elapsedText, hasOpenDraft, minutesText } from './deskLogic';
import type { DetailActions } from './CardDetail';
import Markdown from './markdown';
import { FocusButton } from './DetailParts';

/** Work in a session and the draft (B6–B8, B18–B24): running, the session's question, stuck, the draft document with its answers, posting. */

const wide = { color: 'var(--b-fg)' } as const;

function Ignore({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  return <button type="button" className="ad-btn ghost" disabled={actions.busy} onClick={() => actions.onAct(card, 'ignore')}>{LABEL.ignore}</button>;
}

function Chat({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  return card.session_id ? <button type="button" className="ad-btn ghost" data-key="C" onClick={() => actions.onChat(card)}>{LABEL.openChat}</button> : null;
}

/** What the session said last, as 2 or 3 short lines, so the card needs no Open chat for the gist (B check 4). */
export function SessionSummary({ card }: { card: AgendaCard }) {
  const lines = card.session?.summary ?? [];
  if (!lines.length) return null;
  return (
    <div className="ad-sessum" data-testid="session-summary">
      <span className="k">Session said</span>
      <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
    </div>
  );
}

/** Running (live time since the state began) and posting; a session that handed its turn back can be answered here. */
export function DetailRunning({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const approving = card.state === 'approving';
  const base = approving
    ? (card.source === 'mail' ? 'Creating a draft in Outlook…' : 'Posting to Easy8…')
    : 'Running';
  const time = approving ? elapsedText(card.state_since, tick) : minutesText(card.state_since, tick);
  const key = `reply-${card.id}`;
  const value = actions.textOf(key) ?? '';
  const quiet = !!card.session?.quiet;
  return (
    <>
      <div className="ad-note or" style={wide}>{base}{time ? <> · <span className="ad-id" data-testid="elapsed">{time}</span></> : null}</div>
      {approving ? null : <SessionSummary card={card} />}
      {approving || !card.session ? null : (
        <Field id={key} value={value} placeholder={quiet ? 'Reply to the session ↵' : 'The session is working; you can reply when it hands over'} label="Reply to the session"
          button="Reply" primary busy={actions.busy || !quiet} locked={!quiet} max={500}
          onChange={v => actions.setText(key, v)} onSend={() => { if (value.trim() && quiet) actions.onReply(card, value, true); }} onEscape={() => undefined} />
      )}
      {approving || quiet ? null : (  // a session that handed over has the finish screen below, with its own Open chat
        <div className="ad-acts"><button type="button" className="ad-btn" disabled title="The chat can be opened once the session hands over the result">{LABEL.openChat}</button></div>
      )}
    </>
  );
}

function Field({ id, value, placeholder, label, button, primary, busy, focus, max, locked, onChange, onSend, onEscape }: {
  id: string; focus?: boolean; /** Longest text (the session gets only Marek's words, kept short). */ max?: number; /** The field cannot be used now (the session is still working). */ locked?: boolean; value: string; placeholder: string; label: string; button: string; primary?: boolean; busy: boolean;
  onChange: (v: string) => void; onSend: () => void; onEscape: () => void;
}) {
  return (
    <div className="ad-reply">
      <input
        id={id}
        type="text"
        aria-label={label}
        autoFocus={focus}
        maxLength={max}
        disabled={locked}
        value={value}
        placeholder={placeholder}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
            e.preventDefault();
            if (!e.repeat && !e.nativeEvent.isComposing) onSend();
          } else if (e.key === 'Escape') { e.preventDefault(); onEscape(); }
        }}
      />
      <button type="button" className={`ad-btn${primary ? ' pri' : ''}`} data-key="↵" disabled={busy || !value.trim()} onClick={onSend}>{button}</button>
    </div>
  );
}

/** The session asks Marek something: the question, a field for the answer (Enter sends), Open chat, Ignore. */
export function DetailQuestion({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  const key = `reply-${card.id}`;
  const value = actions.textOf(key) ?? '';
  const send = () => { if (value.trim()) actions.onReply(card, value, true); };
  return (
    <>
      <div className="ad-note or"><b>The session needs your decision:</b> {card.reason ? <Markdown text={card.reason} className="md inline" /> : null}</div>
      <SessionSummary card={card} />
      <Field id={`reply-${card.id}`} value={value} placeholder="Your answer… (Enter sends)" label="Your answer" button={LABEL.answer} primary busy={actions.busy}
        onChange={v => actions.setText(key, v)} onSend={send} onEscape={() => undefined} />
      <div className="ad-acts"><Chat card={card} actions={actions} /><span className="sp" /><Ignore card={card} actions={actions} /></div>
    </>
  );
}

/** Stuck (Try again goes through the launch panel) and a failed posting (the reason; the draft below has Approve again). */
export function DetailStuck({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  const failed = card.state === 'approve_failed';
  return (
    <>
      <div className="ad-note red" role={failed ? undefined : 'status'}>{failed && card.reason && card.source !== 'mail' ? 'Posting failed: ' : ''}{card.reason || 'It got stuck.'}</div>
      {failed ? null : <SessionSummary card={card} />}
      {failed ? null : (
        <div className="ad-acts">
          <button type="button" className="ad-btn pri lg" data-key="↵" disabled={actions.busy} onClick={() => actions.onTryAgain(card)}>{actions.busy ? 'Preparing…' : LABEL.tryAgain}</button>
          <Chat card={card} actions={actions} />
          <span className="sp" />
          <Ignore card={card} actions={actions} />
        </div>
      )}
    </>
  );
}

function metaOf(card: AgendaCard): string {
  const d = card.draft;
  if (!d) return '';
  const extra = [d.assignee_name && `assignee → ${d.assignee_name}`, d.status_name && `status → ${d.status_name}`].filter(Boolean);
  return card.source === 'mail' ? 'Reply to the mail · Approve turns it into a draft in Outlook, nothing is sent'
    : card.source === 'idea' ? 'Result of your idea · nothing goes anywhere from Drip'
    : card.source === 'teams' ? 'Reply for Teams · Drip sends nothing: copy the text and send it in Teams yourself'
    : `Comment for Easy8${card.task_id ? ` ${card.task_id}` : ''}${extra.length ? ` · ${extra.join(' · ')}` : ' · assignee and status stay as they are'}`;
}

/** The draft as a formatted document, its Edit field, the instruction field, and the answers for the card's source. */
/** The daily "Lessons for the agent" card: at most 3 rules and the cards they came from. ⌘↵ approves all, "Not for me" drops all. */
export function DetailLesson({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  const d = card.draft;
  if (!d) return null;
  const open = hasOpenDraft(card);
  const note = actions.noticeOf(card.id);
  return (
    <>
      <div className="ad-doc">
        <div className="dh">Proposed from Marek's reasons on cards</div>
        <div className="db"><Markdown text={d.text} /></div>
        {card.lesson_cards?.length ? (
          <div className="ad-lessonsrc"><span className="k">From cards</span>
            {card.lesson_cards.map(c => <span key={c.id} className="ad-id" title={c.title}>{c.id} {c.title}</span>)}
          </div>
        ) : null}
        {open ? (
          <div className="ad-acts">
            <button type="button" className="ad-btn pri lg" data-key="⌘↵" disabled={actions.busy} onClick={() => actions.onApprove(card)}>{LABEL.approveLessons}</button>
            <button type="button" className="ad-btn lg" disabled={actions.busy} onClick={() => actions.onAct(card, 'ignore')}>{LABEL.lessonsDrop}</button>
          </div>
        ) : null}
      </div>
      {note && note !== card.reason ? <div className="ad-note red" role="alert">Not approved: {note}</div> : null}
    </>
  );
}

export function DetailDraft({ card, actions }: { card: AgendaCard; actions: DetailActions }) {
  const [more, setMore] = useState(false);
  const d = card.draft;
  if (!d) return null;
  const open = hasOpenDraft(card);
  const mode = actions.modeOf(card.id);
  const editKey = `edit-${card.id}`;
  const replyKey = `reply-${card.id}`;
  const editText = actions.textOf(editKey) ?? d.text;
  const replyText = actions.textOf(replyKey) ?? '';
  const mail = card.source === 'mail';
  const tt = card.source === 'teams' || card.source === 'idea';
  const note = actions.noticeOf(card.id);
  return (
    <>
      <SessionSummary card={card} />
      <div className="ad-doc">
        <div className="dh">{metaOf(card)}{d.version && d.version > 1 ? ` · version ${d.version}` : ''}</div>
        {mode === 'edit' && open ? (
          <textarea
            className="ad-edit"
            aria-label="Edit the draft"
            autoFocus
            value={editText}
            spellCheck
            onChange={e => actions.setText(editKey, e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); actions.onCancelEdit(card); } }}
          />
        ) : <div className="db"><Markdown text={d.text} /></div>}
      </div>
      {open && mode === 'reply' ? (
        <Field id={`reply-${card.id}`} value={replyText} placeholder="What should the session change… (Enter sends)" label="What should the session change" button={LABEL.redo} busy={actions.busy} focus
          onChange={v => actions.setText(replyKey, v)} onSend={() => actions.onReply(card, replyText, false)} onEscape={() => actions.setMode(card.id, undefined)} />
      ) : null}
      {open ? (
        <div className="ad-acts">
          {mode === 'edit' ? (
            <>
              <button type="button" className="ad-btn pri" disabled={actions.busy} onClick={() => actions.onSave(card, editText)}>{LABEL.saveEdit}</button>
              <button type="button" className="ad-btn ghost" onClick={() => actions.onCancelEdit(card)}>{LABEL.cancel}</button>
            </>
          ) : (
            <>
              {tt ? (
                <>
                  <button type="button" className="ad-btn pri lg" onClick={() => actions.onCopy(card)}>{card.source === 'teams' ? LABEL.copyReply : LABEL.copy}</button>
                  {card.source === 'teams'
                    ? <button type="button" className="ad-btn lg" disabled={actions.busy} title="Closes the card. Drip sends nothing to Teams" onClick={() => actions.onAct(card, 'sent')}>{LABEL.close}</button>
                    : <button type="button" className="ad-btn lg" disabled={actions.busy} onClick={() => actions.onAct(card, 'done')}>{ACT.done.label}</button>}
                </>
              ) : canApprove(card) ? (
                <>
                  <button type="button" className="ad-btn pri lg" data-key="⌘↵" disabled={actions.busy} onClick={() => actions.onApprove(card)}>
                    {actions.busy ? (mail ? 'Creating draft…' : 'Posting…') : (mail ? LABEL.approveMail : LABEL.approveEasy8)}
                  </button>
                  {mail ? (
                    <>
                      <button type="button" className="ad-btn lg" onClick={() => actions.onCopy(card)}>{LABEL.copyReply}</button>
                      <button type="button" className="ad-btn lg" disabled={actions.busy} title="Closes the card. Drip sends no mail" onClick={() => actions.onAct(card, 'sent')}>{LABEL.close}</button>
                    </>
                  ) : null}
                </>
              ) : null}
              <button type="button" className="ad-btn lg" data-key="E" onClick={() => actions.setMode(card.id, 'edit')}>{LABEL.edit}</button>
              <button type="button" className="ad-btn lg" data-key="R" onClick={() => actions.setMode(card.id, mode === 'reply' ? undefined : 'reply')}>{LABEL.reply}</button>
            </>
          )}
          <span className="sp" />
          <Chat card={card} actions={actions} />
          <button type="button" className="ad-btn ghost" aria-haspopup="true" aria-expanded={more} disabled={actions.busy} onClick={() => setMore(m => !m)}>{LABEL.more}</button>
          <Ignore card={card} actions={actions} />
        </div>
      ) : null}
      {open && more ? (
        <div className="ad-acts sec" role="group" aria-label="More">
          <button type="button" className="ad-btn" disabled={actions.busy} title="Open the launch panel to work on this card in a Claude session" onClick={() => { setMore(false); actions.onSession(card); }}>{LABEL.startSession}</button>
          <FocusButton card={card} actions={actions} />
        </div>
      ) : null}
      {note && note !== card.reason ? <div className="ad-note red" role="alert">Not approved: {note}</div> : null}
    </>
  );
}
