import type { AgendaNow } from './agendaApi';
import { SOURCE_LABEL, VIEW_LABEL, cardStatus, folderTail, type DeskItem } from './deskLogic';
import type { DeskView } from './agendaStore';
import { DetailDraft, DetailLogTime, DetailLogged, DetailNew, DetailQuestion, DetailRunning, DetailStuck, Message, PropsColumn } from './DetailParts';
import Kbd from './Kbd';

interface CardDetailProps {
  item: DeskItem | null;
  view: DeskView;
  now: AgendaNow | null;
  onBack: () => void;
  onPrev: () => void;
  onNext: () => void;
}

/** Right panel (B9–B12, read-only in M2): head with J / K, title, status, message and the part for the card's state. */
export default function CardDetail({ item, view, now, onBack, onPrev, onNext }: CardDetailProps) {
  const back = (
    <button type="button" className="ad-back" onClick={onBack}>‹ {VIEW_LABEL[view]}</button>
  );
  if (!item) {
    return <section className="ad-detail" aria-label="Detail">{back}<div className="ad-pad">{now ? 'Select a card to see it here.' : 'Loading…'}</div></section>;
  }

  const nav = (
    <span className="nav">
      <button type="button" className="ad-btn ghost" aria-label="Previous card" onClick={onPrev}><Kbd>K</Kbd></button>
      <button type="button" className="ad-btn ghost" aria-label="Next card" onClick={onNext}><Kbd>J</Kbd></button>
    </span>
  );

  if (item.kind === 'logged') {
    const l = item.logged;
    return (
      <section className="ad-detail" aria-label="Detail">
        {back}
        <div className="ad-dhead"><b>{SOURCE_LABEL[l.source as keyof typeof SOURCE_LABEL] ?? l.source}</b>{nav}</div>
        <div className="ad-dbody" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div className="ad-main"><h3 className="ad-h">{l.title}</h3><DetailLogged logged={l} /></div>
        </div>
      </section>
    );
  }

  const c = item.card;
  const st = cardStatus(c);
  const inLog = view === 'log';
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
            {c.url ? <a href={c.url} target="_blank" rel="noopener noreferrer">{c.title}</a> : c.title}
            {c.is_test ? <> <span className="ad-tag">Test</span></> : null}
          </h3>
          <div className="ad-status"><span className={`ad-st ${st.dot}`} aria-hidden="true" />{st.label}</div>
          <Message card={c} />
          {inLog ? <DetailLogTime card={c} /> : null}
          {!inLog && c.state === 'new' ? <DetailNew card={c} /> : null}
          {!inLog && (c.state === 'running' || c.state === 'approving') ? <DetailRunning card={c} /> : null}
          {!inLog && c.state === 'waiting' && !c.draft ? <DetailQuestion card={c} /> : null}
          {!inLog && (c.state === 'stuck' || c.state === 'approve_failed') ? <DetailStuck card={c} /> : null}
          {c.draft ? <DetailDraft card={c} /> : null}
        </div>
        <PropsColumn card={c} folder={folderTail(c.folder)} />
      </div>
    </section>
  );
}
