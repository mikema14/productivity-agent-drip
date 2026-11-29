import { describe, expect, it } from 'vitest';
import { buildGroups, ensureSelection, flatItems, stepSelection, viewCounts, ageText, lastTimeText, cardStatus, headerCount, sessionText, titleOf, waitingCount, replyPrompt } from './deskLogic';
import { card, fixtureNow, nowOf } from './testData';

const ids = (g: ReturnType<typeof buildGroups>) => g.map(x => ({ [x.key]: x.items.map(i => i.id) }));

describe('deskLogic', () => {
  it('sorts the Waiting view into Client, Other, Running and keeps the server order inside each group', () => {
    const now = nowOf([
      card(1, { client: true }), card(2, { client: false }), card(3, { state: 'running' }),
      card(4, { client: true, state: 'waiting' }), card(5, { state: 'stuck' }), card(6, { state: 'approving' }),
    ]);
    expect(ids(buildGroups(now, 'waiting'))).toEqual([{ client: [1, 4] }, { other: [2, 5] }, { running: [3, 6] }]);
    expect(viewCounts(now)).toEqual({ waiting: 4, running: 2, log: 0, info: 0 });
  });

  it('the fixture cards: 6 client/other waiting groups then the running ones, nothing lost', () => {
    const now = fixtureNow();
    const flat = flatItems(buildGroups(now, 'waiting'));
    expect(flat).toHaveLength(now.cards.length);
    expect(buildGroups(now, 'waiting').map(g => g.key)).toEqual(['client', 'other', 'running']);
    expect(buildGroups(now, 'running').map(g => g.key)).toEqual(['running']);
    expect(buildGroups(now, 'log').map(g => g.key)).toEqual(['log', 'logged']);
    expect(buildGroups(now, 'info')[0].items).toHaveLength(3);
  });

  it('a number in the search leaves exactly the cards with that task number', () => {
    const now = nowOf([
      card(1, { task_id: 704221, title: 'Estimate' }),
      card(2, { task_id: 704212, title: 'Import' }),
      card(3, { task_id: null, title: 'Mail', facts: { task: { id: '704221' } } }),
      card(4, { task_id: null, title: 'Re: #704221 follow-up' }),
      card(5, { task_id: 7042210 + 1, title: 'Other' }),
    ]);
    expect(flatItems(buildGroups(now, 'waiting', '704221')).map(i => i.id)).toEqual([1, 3, 4]);
    expect(flatItems(buildGroups(now, 'waiting', '#704221')).map(i => i.id)).toEqual([1, 3, 4]);
    expect(flatItems(buildGroups(now, 'waiting', 'import')).map(i => i.id)).toEqual([2]);
    expect(buildGroups(now, 'waiting', 'zzz')).toEqual([]);
  });

  it('J / K step inside the list and stop at its ends; a hidden selection starts at the first row', () => {
    const items = flatItems(buildGroups(nowOf([card(1), card(2), card(3)]), 'waiting'));
    expect(stepSelection(items, 1, 1)).toBe(2);
    expect(stepSelection(items, 3, 1)).toBe(3);
    expect(stepSelection(items, 1, -1)).toBe(1);
    expect(stepSelection(items, 99, 1)).toBe(1);
    expect(stepSelection(items, null, -1)).toBe(1);
    expect(stepSelection([], 5, 1)).toBe(5);
    expect(ensureSelection(items, 2)).toBe(2);
    expect(ensureSelection(items, 99)).toBe(1);
    expect(ensureSelection([], 99)).toBeNull();
  });

  it('wording helpers', () => {
    const t0 = Date.parse('2026-11-28T12:00:00Z');
    expect(ageText('2026-11-28T11:48:00Z', t0)).toBe('12 min');
    expect(ageText('2026-11-28T10:00:00Z', t0)).toBe('2 h');
    expect(ageText('2026-11-25T12:00:00Z', t0)).toBe('3 d');
    expect(ageText('2026-11-28T12:00:00Z', t0)).toBe('now');
    expect(ageText(null, t0)).toBe('');
    expect(lastTimeText('1 h 15 min, naposledy 24. 11.')).toBe('1 h 15 min, last on 24. 11.');
  });

  it('count rule: waiting = new, waiting, stuck, not posted on the fixture (11); the header leaves out Running and Logged', () => {
    const now = fixtureNow();
    expect(waitingCount(now)).toBe(11);
    expect(viewCounts(now).waiting).toBe(11);
    expect(headerCount('waiting', buildGroups(now, 'waiting'))).toBe(11);
    expect(headerCount('running', buildGroups(now, 'running'))).toBe(3);
    expect(headerCount('log', buildGroups(now, 'log'))).toBe(2);
  });

  it('no title gets a fallback; a null session label never reads "Session null"', () => {
    expect(titleOf(card(1, { title: '' }))).toBe('(no subject)');
    expect(titleOf({ title: null })).toBe('(no subject)');
    expect(titleOf(card(1, { title: 'Real' }))).toBe('Real');
    expect(sessionText({ id: 's', state: null, label: null })).toBe('Session');
    expect(sessionText({ id: 's', state: null, label: null, name: null })).not.toMatch(/null/);
    expect(sessionText({ id: 's', state: null, label: '3', name: 'check' })).toBe('Session 3 · check');
    expect(sessionText(null)).toBe('Session starting');
  });

  it('raw state words become the labels of today\'s buttons; a draft dot differs from a done dot', () => {
    expect(cardStatus(card(1, { state: 'done', source: 'idea' })).label).toBe('Done');
    expect(cardStatus(card(1, { state: 'done', source: 'teams' })).label).toBe('Sent in Teams');
    expect(cardStatus(card(1, { state: 'dismissed' })).label).toBe('Not for me');
    expect(cardStatus(card(1, { state: 'snoozed', plan: { item_id: 'x', column: 'this_week', title: 't', task_id: null } })).label).toBe('Later, in This week');
    for (const st of ['done', 'answered', 'dismissed', 'snoozed'] as const) expect(cardStatus(card(1, { state: st })).label).not.toBe(st);
    const draft = cardStatus(card(1, { state: 'waiting', draft: { text: 'x', hash: 'h', assignee_id: null, assignee_name: null, status_id: null, status_name: null } }));
    expect(draft.dot).toBe('draft');
    expect(draft.dot).not.toBe(cardStatus(card(1, { state: 'approved' })).dot);
  });
});

describe('replyPrompt (the text today\'s page composes in redo())', () => {
  // the template of agenda/index.html redo(), copied as it is
  const old = (c: { draft?: { text: string } | null; reason?: string | null; suggested_step?: { prompt?: string } | null } | undefined, text: string) => {
    const prev = c?.draft ? `\n\nPrevious draft:\n${c.draft.text}` : (c?.reason ? `\n\nYour question was: ${c.reason}` : '');
    return `${(c?.suggested_step || {} as { prompt?: string }).prompt || ''}\n\nMarek's instruction: ${text}${prev}`;
  };
  const step = { kind: 'x', label: 'quick-estimate', prompt: '/quick-estimate Acme: estimate the export.' };

  it('matches a sample string character for character: with a draft, with a question, with neither', () => {
    const withDraft = { draft: { text: 'Hi,\nold **draft**' }, reason: null, suggested_step: step };
    expect(replyPrompt(withDraft as never, 'add the Excel variant')).toBe(
      "/quick-estimate Acme: estimate the export.\n\nMarek's instruction: add the Excel variant\n\nPrevious draft:\nHi,\nold **draft**",
    );
    const question = { draft: null, reason: 'Staging or production?', suggested_step: null };
    expect(replyPrompt(question as never, 'staging')).toBe("\n\nMarek's instruction: staging\n\nYour question was: Staging or production?");
    expect(replyPrompt({ draft: null, reason: null, suggested_step: step } as never, 'x')).toBe("/quick-estimate Acme: estimate the export.\n\nMarek's instruction: x");
    for (const c of [withDraft, question, { draft: null, reason: null, suggested_step: step }]) {
      expect(replyPrompt(c as never, 'ok')).toBe(old(c as never, 'ok'));
    }
  });
});
