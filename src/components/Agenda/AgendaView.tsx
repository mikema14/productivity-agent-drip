import { useCallback, useEffect, useState } from 'react';
import type { AgendaStatus } from '../../types';
import type { ViewId } from '../Layout/views';
import KeyButton from '../Timer/KeyButton';
import { useAgendaStore } from './desk/agendaStore';
import { useLogStore } from '../../stores/logStore';
import { todayString } from '../DailyLog/reviewLogic';
import AgendaDesk from './desk/AgendaDesk';

const POLL_MS = 1000;
export const AGENDA_ORIGIN = 'http://127.0.0.1:8766';

interface Props {
  onNavigate: (view: ViewId) => void;
  /** Overview's Board is Plan's board: its "new list" opens the window the app holds. */
  onCreateList?: () => void;
}

/** Which look of the Agenda opens: the new desk (default since M6) or the classic page in the iframe (frozen, behind a link until Marek's verdict). */
const LOOK_KEY = 'drip.agenda.look';
type Look = 'classic' | 'desk';
const readLook = (): Look => {
  try { return localStorage.getItem(LOOK_KEY) === 'classic' ? 'classic' : 'desk'; } catch { return 'desk'; }
};
const writeLook = (look: Look) => {
  try { localStorage.setItem(LOOK_KEY, look); } catch { /* not remembered, still switches */ }
};

/**
 * Agenda (Drip v2, R38): the new desk (variant B) by default; Classic, the finished MVP v2 page shown as it is, stays behind a link. Drip's main process runs its server
 * (electron/agendaServer.ts); the page is mounted only while Agenda is open, so each visit loads it fresh
 * and the page logs the visit (R37 „používáš to“).
 */
export default function AgendaView({ onNavigate, onCreateList }: Props) {
  const [status, setStatus] = useState<AgendaStatus | null>(null);
  const [look, setLook] = useState<Look>(readLook);
  const chooseLook = (next: Look) => { writeLook(next); setLook(next); };

  // The sidebar's Classic link, and its views / Step rules / Feedback (which need the desk): switch the look, once.
  const command = useAgendaStore(s => s.command);
  useEffect(() => {
    if (!command) return;
    if (command.kind === 'classic') { useAgendaStore.getState().clearCommand(); chooseLook('classic'); } else if (look === 'classic') chooseLook('desk');
  }, [command, look]);

  // Review on today (R1), like Now's „Review day →“: used by the classic page's message and the new desk's Open Review.
  const openReview = useCallback(() => {
    useLogStore.getState().setSelectedDate(todayString());
    onNavigate('daily-log');
  }, [onNavigate]);

  // A logged card's „Review“ asks Drip to open Review on today (R1).
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== AGENDA_ORIGIN) return;
      const data = e.data as { type?: string; view?: string } | null;
      if (data?.type !== 'drip:navigate' || data.view !== 'review') return;
      openReview();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [openReview]);

  useEffect(() => {
    const api = window.agendaAPI;
    if (!api) {
      setStatus({ state: 'off', url: '' });
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const s = await api.status().catch((e: Error): AgendaStatus => ({ state: 'failed', url: '', error: e.message }));
      if (!alive) return;
      setStatus(s);
      if (s.state === 'starting') timer = setTimeout(poll, POLL_MS);
    };
    poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  const restart = async () => {
    const api = window.agendaAPI;
    if (!api) return;
    setStatus(await api.restart());
    // the restarted server needs a moment; poll until it answers
    const wait = async () => {
      const s = await api.status();
      setStatus(s);
      if (s.state === 'starting') setTimeout(wait, POLL_MS);
    };
    setTimeout(wait, POLL_MS);
  };

  // Today, Later and Overview (with its Board) are made of the plan too, which never needed the Agenda server: they open whatever the server is doing and show the plan items, and the cards when the server answers.
  const planViewOpen = useAgendaStore(s => s.view === 'overview' || s.view === 'later' || s.view === 'today');
  if ((status?.state === 'ready' || planViewOpen) && look === 'desk') {
    return <AgendaDesk onReview={openReview} onNavigate={onNavigate} onCreateList={onCreateList} />;
  }

  if (status?.state === 'ready') {
    return (
      <div className="flex flex-col w-full h-full">
        <div className="flex items-center justify-end px-3 py-1 border-b border-drip-border bg-drip-surface">
          <button type="button" className="text-xs text-txt-secondary hover:text-txt-primary" onClick={() => chooseLook('desk')}>New desk</button>
        </div>
        <iframe title="Agenda" src={status.url} allow="clipboard-write" className="block w-full flex-1 min-h-0 border-0 bg-drip-bg" />
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col items-center justify-center gap-4 px-8 text-center">
      <span className="now-label text-txt-muted">Agenda</span>
      {(!status || status.state === 'starting') && <p className="text-sm text-txt-secondary">Starting the Agenda…</p>}
      {status?.state === 'off' && (
        <p className="text-sm text-txt-secondary">The Agenda runs in the installed Drip (in dev: DRIP_AGENDA=1, or DRIP_AGENDA_FIXTURE=1 together with it for fixture data).</p>
      )}
      {status?.state === 'failed' && (
        <>
          <p className="text-sm text-alert" role="alert">{status.error || 'The Agenda server stopped.'}</p>
          <KeyButton variant="outline" size="sm" onClick={restart}>Restart Agenda</KeyButton>
        </>
      )}
    </div>
  );
}
