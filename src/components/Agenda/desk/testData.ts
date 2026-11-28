import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AgendaCard, AgendaNow } from './agendaApi';

/** Test helpers: the fixture server's made-up cards, ordered the way its /api/now orders them. */
export function card(id: number, extra: Partial<AgendaCard> = {}): AgendaCard {
  return {
    id, source: 'easy8', title: `Card ${id}`, who: null, snippet: null, url: null, folder: null, folder_label: null,
    client: false, urgency: 0, trigger: null, suggested_step: null, alt_step: null, state: 'new', session_id: null,
    task_id: null, reason: null, draft: null, created_at: '2026-11-28T08:00:00Z', mail_id: null, out_link: null,
    step_source: 'rules', facts: null, last_time: null, ...extra,
  };
}

export function nowOf(cards: AgendaCard[], extra: Partial<AgendaNow> = {}): AgendaNow {
  return {
    cards, info: [], to_log: [], logged: [], cursor: null, scores: null, server: {},
    counts: { waiting: cards.filter(c => c.state === 'new' || c.state === 'waiting').length, cards: cards.length, info: 0, to_log: 0 },
    sources: { easy8: { fetched_at: null }, teams: { fetched_at: null }, mail: { fetched_at: null } },
    ...extra,
  };
}

export function fixtureNow(): AgendaNow {
  const raw = JSON.parse(readFileSync(resolve(__dirname, '../../../../agenda/tests/fixtures/fixture_agenda.json'), 'utf8')) as Record<string, Array<Record<string, unknown>>>;
  const stamp = (c: Record<string, unknown>) => {
    const { created_ago_min, ...rest } = c;
    const at = new Date(Date.now() - Number(created_ago_min ?? 0) * 60000).toISOString();
    return { ...rest, created_at: at, state_since: at } as unknown as AgendaCard;
  };
  const cards = raw.cards.map(stamp);
  cards.sort((a, b) => Number(!a.client) - Number(!b.client) || b.urgency - a.urgency || String(a.created_at).localeCompare(String(b.created_at)));
  const logged = raw.logged.map(r => ({ ...r, at: new Date().toISOString() })) as unknown as AgendaNow['logged'];
  return nowOf(cards, { info: raw.info.map(stamp), to_log: raw.to_log.map(stamp), logged, scores: { good: 6, total: 8 } });
}
