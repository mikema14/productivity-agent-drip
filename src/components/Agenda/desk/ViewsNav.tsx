import type { AgendaNow, StepRules } from './agendaApi';
import type { DeskView } from './agendaStore';
import { VIEW_LABEL, agoText, viewCounts, type DotKind } from './deskLogic';

const VIEWS: Array<{ id: DeskView; dot: DotKind }> = [
  { id: 'waiting', dot: 'new' },
  { id: 'running', dot: 'run' },
  { id: 'log', dot: 'done' },
  { id: 'info', dot: 'info' },
];

interface Props {
  now: AgendaNow | null;
  view: DeskView;
  error: string | null;
  onView: (view: DeskView) => void;
  onClassic: () => void;
  onRefresh: () => void;
  onFeedback: () => void;
  rules?: StepRules | null;
  onRules?: () => void;
}

/** Left column (B2, B3): the views with counts, freshness of the three sources, the week's suggestions, Classic. */
export default function ViewsNav({ now, view, error, onView, onClassic, onRefresh, onFeedback, rules, onRules }: Props) {
  const counts = viewCounts(now);
  const srv = now?.server;
  const sc = (now?.scores ?? {}) as { good?: number; total?: number };
  const problems = srv?.last_errors?.length ? `Loading: ${srv.last_errors.join(' · ')}` : srv?.notice || '';
  return (
    <aside className="ad-side" aria-label="Agenda views">
      <div className="ad-side-grp">Agenda</div>
      <nav style={{ display: 'contents' }}>
        {VIEWS.map(v => (
          <button key={v.id} type="button" className="ad-nav" aria-current={view === v.id} onClick={() => onView(v.id)}>
            <span className={`ad-st ${v.dot}`} aria-hidden="true" />
            {VIEW_LABEL[v.id]}
            <span className="c">{counts[v.id]}</span>
          </button>
        ))}
      </nav>
      <div className="ad-sidefoot">
        {(['easy8', 'teams', 'mail'] as const).map(s => (
          <div key={s}>
            {s === 'easy8' ? 'Easy8' : s === 'teams' ? 'Teams' : 'Mail'} {agoText(now?.sources?.[s]?.fetched_at)}
          </div>
        ))}
        {sc.total ? <div>Suggestions this week: {sc.good ?? 0} of {sc.total}</div> : null}
        {rules?.ok && rules.rules?.length && onRules ? (
          <button type="button" className="ad-linkbtn" onClick={onRules} title="How the suggested step is chosen when the agent does not answer">Step rules · {rules.rules.length}</button>
        ) : null}
        {problems && <div className="ad-foot-line">{problems}</div>}
        {error && <div className="ad-foot-line" role="alert" style={{ color: 'var(--b-red)' }}>{error}</div>}
      </div>
      <div className="ad-row-btns">
        <button type="button" className="ad-btn" data-key="⌘R" disabled={!!srv?.collecting} onClick={onRefresh} title="Read Easy8, Teams and mail again">{srv?.collecting ? 'Loading…' : 'Refresh'}</button>
        <button type="button" className="ad-btn ghost" onClick={onFeedback} title="Feedback on Drip v2">Feedback</button>
      </div>
      <button type="button" className="ad-btn ghost" onClick={onClassic} title="Back to the classic Agenda page">Classic</button>
    </aside>
  );
}
