import { useEffect, useState } from 'react';
import type { AgendaStatus } from '../../types';
import KeyButton from '../Timer/KeyButton';

const POLL_MS = 1000;

/**
 * Agenda (Drip v2, R38): the finished MVP v2 page, shown as it is. Drip's main process runs its server
 * (electron/agendaServer.ts); the page is mounted only while Agenda is open, so each visit loads it fresh
 * and the page logs the visit (R37 „používáš to“).
 */
export default function AgendaView() {
  const [status, setStatus] = useState<AgendaStatus | null>(null);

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

  if (status?.state === 'ready') {
    return <iframe title="Agenda" src={status.url} className="block w-full h-full border-0 bg-drip-bg" />;
  }

  return (
    <div className="h-full flex flex-col items-center justify-center gap-4 px-8 text-center">
      <span className="now-label text-txt-muted">Agenda</span>
      {(!status || status.state === 'starting') && <p className="text-sm text-txt-secondary">Starting the Agenda…</p>}
      {status?.state === 'off' && (
        <p className="text-sm text-txt-secondary">The Agenda runs in the installed Drip (in dev: DRIP_AGENDA=1).</p>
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
