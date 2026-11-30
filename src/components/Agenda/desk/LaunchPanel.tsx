import { useEffect, useMemo, useRef, useState } from 'react';
import { checkFolder, type AgendaCard, type LaunchPreview } from './agendaApi';
import { LABEL } from './deskActions';
import { SOURCE_LETTER, rankFolders, titleOf } from './deskLogic';
import Kbd from './Kbd';

interface Props {
  card: AgendaCard;
  preview: LaunchPreview;
  busy: boolean;
  onClose: () => void;
  /** `plan`: the session proposes a plan first (the default for a session from a Backlog item); `auto` is how a card's step has always run. */
  defaultMode?: SessionMode;
  onRun: (text: string, folder: string, reason?: string, mode?: SessionMode) => void;
}

export type SessionMode = 'plan' | 'auto';

const list = (v: string[] | string | undefined): string => (Array.isArray(v) ? v.join('; ') : v ?? '');

/**
 * The launch panel (B14-B17): the whole prompt the session gets (editable), Drip's fixed rules, folder, tools. Enter in
 * the prompt runs it (only with a folder), Shift+Enter is a new line, ⌘E jumps to the prompt, Esc closes. The text you
 * type lives here, so a data refresh under it never overwrites it. A held key (auto-repeat) never runs anything.
 */
export default function LaunchPanel({ card, preview, busy, onClose, onRun, defaultMode = 'auto' }: Props) {
  const [text, setText] = useState(preview.text);
  const [folder, setFolder] = useState(preview.folder ?? '');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<SessionMode>(defaultMode);
  const [find, setFind] = useState('');
  // A folder typed or chosen by Marek (checked by the server: it must exist inside Work/) joins the list once it passes.
  const [typed, setTyped] = useState('');
  const [check, setCheck] = useState<{ state: 'idle' | 'checking' | 'ok' | 'bad'; message: string }>({ state: 'idle', message: '' });
  const [extra, setExtra] = useState<Array<{ path: string; label: string }>>([]);
  const suggested = preview.suggested ?? [];
  const all = useMemo(() => {
    const first = new Set(suggested.map(f => f.path));
    const known = new Set([...first, ...preview.folders.map(f => f.path)]);
    return [...suggested, ...extra.filter(f => !known.has(f.path)), ...preview.folders.filter(f => !first.has(f.path))];
  }, [preview.folders, suggested, extra]);
  const ranked = useMemo(() => rankFolders(all, find), [all, find]);
  const whyRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const t = preview.tools ?? {};

  useEffect(() => {
    const el = promptRef.current;
    if (el) { el.focus(); el.setSelectionRange(0, 0); el.scrollTop = 0; }
  }, []);

  const why = check.state === 'bad' ? check.message : check.state === 'checking' ? 'Checking the folder…'
    : !folder ? 'Pick a project folder first' : !text.trim() ? 'The prompt is empty' : 'Runs in the background; the card moves to Running';
  const ready = !!folder && !!text.trim() && check.state !== 'bad' && check.state !== 'checking';

  const verify = async (raw: string) => {
    const path = raw.trim();
    if (!path) { setCheck({ state: 'idle', message: '' }); return; }
    setCheck({ state: 'checking', message: '' });
    const res = await checkFolder(path);
    if (res.ok && res.data.ok && res.data.folder) {
      const f = { path: res.data.folder, label: res.data.label ?? res.data.folder };
      setExtra(x => (x.some(e => e.path === f.path) ? x : [...x, f]));
      setFolder(f.path);
      setCheck({ state: 'ok', message: `Using ${f.label}` });
    } else {
      setCheck({ state: 'bad', message: (res.ok ? res.data.error : res.error) || 'That folder cannot be used.' });
    }
  };
  const choose = async () => {
    const res = await window.agendaAPI?.chooseFolder?.();
    if (res?.path) { setTyped(res.path); await verify(res.path); }
  };
  // Another step or an edited prompt is a choice against the suggestion: one optional line says why (never needed to run)
  const askWhy = !!preview.alt || text.trim() !== preview.text.trim();

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!e.repeat) onClose();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      promptRef.current?.focus();
      return;
    }
    if (e.key === 'Tab') {
      // focus stays inside the panel
      const f = [...(rootRef.current?.querySelectorAll<HTMLElement>('textarea, input, select, button:not(:disabled), summary') ?? [])];
      if (!f.length) return;
      const i = f.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i === f.length - 1 ? 0 : i + 1);
      e.preventDefault();
      f[next].focus();
      return;
    }
    const target = e.target as HTMLElement;
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && (target === promptRef.current || target === rootRef.current)) {
      e.preventDefault();
      if (!e.repeat && !e.nativeEvent.isComposing) onRun(text, folder, askWhy ? reason : undefined, mode);
    }
  };

  return (
    <div className="ad-stage">
      <div className="ad-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={rootRef}
        className="ad-pal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ad-pal-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="ad-palhead">
          <div className="crumb">
            <span className={`ad-src ${card.source}`}>{SOURCE_LETTER[card.source]}</span>
            {card.task_id ? <span className="ad-id">{card.task_id}</span> : null}
            <span>{titleOf(card)}</span>
            {card.folder_label ? <span className={`ad-tag${card.client ? ' cl' : ''}`}>{card.folder_label}</span> : null}
          </div>
          <h2 id="ad-pal-title" className="big">Run step <span className="ad-step">{preview.label}</span></h2>
        </div>
        <div className="ad-palbody">
          <div className="ad-palopts">
            <div className="opt"><span className="k">Step</span><span className="v ad-id">{preview.label}{preview.alt ? ' (other step)' : ''}</span>
              <span className="why">{preview.skill ? `Skill ${preview.skill}` : `No skill${preview.note ? ` (${preview.note})` : ''}; the session gets only the text`}
                {preview.rule === 'agent' ? ` · suggested by the agent${preview.why ? `: ${preview.why}` : ''}` : preview.rule ? ` · rule ${preview.rule}${preview.why ? `: ${preview.why}` : ''}` : ''}</span></div>
            <div className="opt">
              <label className="k" htmlFor="ad-folder">Folder</label>
              <input
                className="ad-palfind"
                type="text"
                aria-label="Search folders"
                placeholder="Type to search folders (Enter picks the first)"
                value={find}
                onChange={e => setFind(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                    e.preventDefault(); e.stopPropagation();
                    if (ranked[0]) { setFolder(ranked[0].path); setFind(''); promptRef.current?.focus(); }
                  }
                }}
              />
              <select id="ad-folder" value={folder} onChange={e => { setFolder(e.target.value); setTyped(''); setCheck({ state: 'idle', message: '' }); }}>
                <option value="">Pick a project folder…</option>
                {ranked.map(f => <option key={f.path} value={f.path}>{f.label}</option>)}
              </select>
              {preview.folder ? <span className="why">found by Drip: {preview.folder_label}</span>
                : <span className="why">Drip could not tell the project from the task; pick, type or choose a folder{suggested.length ? ` (${suggested.length === 1 ? 'a likely match is' : 'likely matches are'} listed first)` : ''}.</span>}
              <span className="ad-palpath">
                <input
                  className="ad-palfind"
                  type="text"
                  aria-label="Folder path"
                  placeholder="Or type a folder inside Work/ (Enter checks it)"
                  value={typed}
                  onChange={e => { setTyped(e.target.value); setCheck({ state: 'idle', message: '' }); }}
                  onBlur={() => { if (typed.trim() && check.state === 'idle') void verify(typed); }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing) {
                      e.preventDefault(); e.stopPropagation();
                      void verify(typed);
                    }
                  }}
                />
                {window.agendaAPI?.chooseFolder ? <button type="button" className="ad-btn" onClick={() => void choose()}>Choose folder…</button> : null}
              </span>
              {check.state === 'bad' || check.state === 'ok' ? <span className="why" role={check.state === 'bad' ? 'alert' : 'status'}>{check.message}</span> : null}
            </div>
            <div className="opt">
              <span className="k" id="ad-mode-k">Mode</span>
              <span className="ad-seg" role="group" aria-labelledby="ad-mode-k">
                <button type="button" className="ad-btn" aria-pressed={mode === 'plan'} onClick={() => setMode('plan')}>Plan</button>
                <button type="button" className="ad-btn" aria-pressed={mode === 'auto'} onClick={() => setMode('auto')}>Auto</button>
              </span>
              <span className="why">{mode === 'plan' ? 'The session proposes a plan and waits for you before it changes anything.' : 'The session works on its own; what auto refuses stays refused.'}</span>
            </div>
            <div className="opt"><span className="k">Tools</span><span className="v">The same as your own session in this folder.</span>
              <span className="why">Only your Approve sends anything out.</span></div>
            <details className="opt">
              <summary className="k">Refused at once</summary>
              <span className="why">
                {(t.deny ?? []).map(g => `${g.label} (${g.tools.join(', ')})`).join('; ')}; every connector tool whose name sends or changes ({(t.verbs ?? []).slice(0, 14).join(', ')} …) or does not clearly only read{(t.allow_back ?? []).length ? `, except ${(t.allow_back ?? []).join(', ')}` : ''};
                in the shell: {list(t.bash)}; no reading or searching: {list(t.files)}.
              </span>
            </details>
          </div>
          <div className="ad-palprompt">
            <label className="k" htmlFor="ad-prompt"><span>Session prompt</span><span>you can edit it here <Kbd>⌘E</Kbd></span></label>
            <textarea id="ad-prompt" ref={promptRef} value={text} onChange={e => setText(e.target.value)} spellCheck={false} />
            {askWhy ? (
              <div className="ad-palwhy">
                <label className="k" htmlFor="ad-why">Why? <span>optional</span></label>
                <input
                  id="ad-why"
                  ref={whyRef}
                  type="text"
                  value={reason}
                  placeholder="A few words: why not the suggested step (Enter saves and runs, Esc skips)"
                  onChange={e => setReason(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setReason(''); promptRef.current?.focus(); return; }
                    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
                      e.preventDefault(); e.stopPropagation();
                      if (!e.repeat && !e.nativeEvent.isComposing && ready) onRun(text, folder, reason);
                    }
                  }}
                />
              </div>
            ) : null}
            <details className="rules"><summary className="k">Drip rules, always added after the prompt, unchanged</summary><pre>{preview.rules}</pre></details>
          </div>
        </div>
        <div className="ad-palfoot">
          <span className="hint">The card moves to Running.</span>
          <span className="sp" />
          <button type="button" className="ad-btn ghost" data-key="Esc" onClick={onClose}>{LABEL.cancel}</button>
          <button type="button" className="ad-btn pri lg" data-key="↵" disabled={busy || !ready} title={busy ? 'Starting…' : why} onClick={() => onRun(text, folder, askWhy ? reason : undefined, mode)}>{LABEL.launch}</button>
        </div>
      </div>
    </div>
  );
}
