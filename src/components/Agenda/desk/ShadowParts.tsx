import { useEffect } from 'react';
import type { AgendaCard } from './agendaApi';
import { LABEL } from './deskActions';
import type { DetailActions } from './CardDetail';
import Markdown from './markdown';

/**
 * The shadow's prepared draft inside a card that waits (decision 7): drawn only when a draft exists, quiet, with three keys.
 * Use and Edit put the draft on the card (Approve still needs your click, nothing is sent); Ignore hides it. Each key is
 * counted once on the server. The draft itself is the large part; the meta line is one short sentence.
 */
export function ShadowDraft({ card, actions }: { card: AgendaCard; actions: Pick<DetailActions, 'busy' | 'onShadow' | 'onShadowShown'> }) {
  const d = card.shadow?.draft;
  const { onShadowShown } = actions;
  useEffect(() => { if (d) onShadowShown(card); }, [d?.at, card.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  return (
    <section className="ad-doc" aria-label="Prepared draft" data-testid="shadow-draft">
      <div className="dh">Prepared draft · written in the background, nothing is sent</div>
      <div className="db"><Markdown text={d.text} /></div>
      <div className="ad-acts">
        <button type="button" className="ad-btn pri" disabled={actions.busy} title="Put the draft on the card as it is" onClick={() => actions.onShadow(card, 'use')}>Use</button>
        <button type="button" className="ad-btn" disabled={actions.busy} title="Put the draft on the card and edit it" onClick={() => actions.onShadow(card, 'edit')}>{LABEL.edit}</button>
        <span className="sp" />
        <button type="button" className="ad-btn ghost" disabled={actions.busy} title="Hide the draft" onClick={() => actions.onShadow(card, 'ignore')}>{LABEL.ignore}</button>
      </div>
    </section>
  );
}

/** A card the shadow left alone because its text looked like it steers an assistant: one quiet line, the reason. */
export function ShadowFlag({ reason }: { reason: string }) {
  return <div className="ad-note" data-testid="shadow-flag">Not pre-worked. The text {reason}. Your click decides.</div>;
}
