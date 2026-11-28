import { useEffect, useRef } from 'react';
import type { StepRule, StepRuleStep, StepRules } from './agendaApi';
import { LABEL } from './deskActions';

interface Props {
  rules: StepRules;
  onClose: () => void;
}

const stepText = (s: StepRuleStep | null | undefined): string =>
  s ? `${s.label}${s.skill && s.skill !== s.label ? ` (${s.skill})` : ''}${s.note ? ` · ${s.note}` : ''}` : '';

/**
 * Step rules (R47, point 3): the read-only list from the rules file, the same content as the classic page's section.
 * A dialog, so the desk keys stand still while it is open; Esc closes it. It changes nothing and sends nothing.
 */
export default function StepRulesPanel({ rules, onClose }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => { rootRef.current?.focus(); }, []);
  const list: StepRule[] = Array.isArray(rules.rules) ? rules.rules : [];
  return (
    <div className="ad-stage">
      <div className="ad-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={rootRef}
        className="ad-pal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ad-rules-title"
        tabIndex={-1}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); if (!e.repeat) onClose(); }
          else if (e.key === 'Tab') { e.preventDefault(); rootRef.current?.querySelector<HTMLElement>('button')?.focus(); }
        }}
      >
        <div className="ad-palhead">
          <h2 id="ad-rules-title" className="big">{LABEL.stepRules} <span className="ad-step">{list.length}</span></h2>
        </div>
        <div className="ad-rules">
          {list.map(r => (
            <div className="ad-rrow" key={r.id}>
              <span className="ad-id">{r.id}</span>
              <span className="when">{(r.when ?? []).join('; ')}</span>
              <span className="arrow" aria-hidden="true">→</span>
              <b>{stepText(r.step)}</b>
              {r.alt ? <div className="alt">Other step: {stepText(r.alt)}</div> : null}
            </div>
          ))}
          <p className="ad-sub">
            Read-only{rules.file ? `, from the file ${rules.file}` : ''}. The agent suggests the step; these rules apply when the agent does not answer within 60 s. The first rule from the top that fits applies.
          </p>
        </div>
        <div className="ad-palfoot">
          <span className="sp" />
          <button type="button" className="ad-btn ghost" data-key="Esc" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
