import { useCallback, useState } from 'react';
import { agendaPost, logClick, type AgendaCard } from './agendaApi';
import { EMPTY_TIME, canLog, minutesOf, needsTask, taskOf, type TimeDraft } from './deskTime';
import { titleOf } from './deskLogic';

interface Deps {
  once: (key: string, id: number | null, fn: () => Promise<void>) => Promise<void>;
  say: (message: string, opts?: { error?: boolean; undoId?: number; review?: boolean }) => void;
  reload: () => Promise<void> | void;
}

type TimeReply = { ok?: boolean; error?: string; message?: string };

/**
 * Time of the Log time view: what is chosen or typed per card (kept per card id, so a refresh or a card switch loses nothing)
 * and the one write, `/api/time`. Time goes to Drip's Review only; nothing here calls Easy8. Log sends one `/api/click` ("Log")
 * and one `/api/time {id, minutes[, task]}`, and nothing at all unless the length and (for a card without a task) the task is valid: typed, picked by name or number, or filled in from the project folder's Connections block.
 */
export function useDeskTime({ once, say, reload }: Deps) {
  const [drafts, setDrafts] = useState<Record<number, TimeDraft>>({});
  const timeOf = useCallback((id: number): TimeDraft => drafts[id] ?? EMPTY_TIME, [drafts]);
  const setTime = useCallback((id: number, patch: Partial<TimeDraft>) => setDrafts(x => ({ ...x, [id]: { ...(x[id] ?? EMPTY_TIME), ...patch } })), []);

  const logTime = useCallback((card: AgendaCard) => {
    const d = drafts[card.id] ?? EMPTY_TIME;
    const minutes = minutesOf(d);
    if (minutes === null || !canLog(card, d)) return Promise.resolve();
    return once(`time${card.id}`, card.id, async () => {
      await logClick(card.id, 'Log');
      const body: Record<string, unknown> = needsTask(card) ? { id: card.id, minutes, task: taskOf(card, d) } : { id: card.id, minutes };
      const r = await agendaPost<TimeReply>('/api/time', body);
      const err = !r.ok ? r.error : r.data && r.data.ok === false ? r.data.message || r.data.error || 'The time was not logged.' : null;
      if (err) { say(err, { error: true }); return; }
      setDrafts(x => { const n = { ...x }; delete n[card.id]; return n; });
      say(`Logged ${minutes} min · ${titleOf(card)} · in Review. Nothing went to Easy8.`, { review: true });
      await reload();
    });
  }, [drafts, once, say, reload]);

  return { timeOf, setTime, logTime };
}
