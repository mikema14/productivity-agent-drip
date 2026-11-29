import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Design guard (Drip v2). Fails when a component carries its own colour, writes `#` before a task id,
 * or adds a hand-made solid button. Rules and the way out: DESIGN.md ("Before you change UI").
 * Not guarded on purpose: tests, src/theme/, src/overlay/ (own glass language), utils/listColors.ts (list colours are data).
 */

const SRC = resolve(__dirname, '..');

interface Finding { file: string; line: number; rule: Rule; text: string }
type Rule = 'hex' | 'rgb-literal' | 'named-colour' | 'tailwind-palette' | 'hash-before-id' | 'own-fill-button';

const SKIP_DIRS = ['theme', 'overlay', 'test'];
const SKIP_FILES = ['utils/listColors.ts'];
// Primitives that own the solid fills (KeyButton, Pill); the rest of the solid-button check is a ratchet below.
const BUTTON_PRIMITIVES = ['components/Timer/KeyButton.tsx', 'components/shared/Pill.tsx'];

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (dir === SRC && SKIP_DIRS.includes(name)) continue;
      files(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
      const rel = relative(SRC, full).split(sep).join('/');
      if (!SKIP_FILES.includes(rel)) out.push(full);
    }
  }
  return out;
}

const HEX = /(?<![&\w#])#[0-9a-fA-F]{3,8}\b/;
const RGB = /\b(?:rgba?|hsla?)\((?!var\()/;
const PALETTE = /(?<![\w-])(?:[a-z-]+:)*(?:text|bg|border(?:-[trblxy])?|ring|fill|stroke|from|to|via|divide|outline|decoration|placeholder|shadow|caret)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d{2,3})?)(?:\/\d+)?(?![\w-])/;
// `#` straight before an id in screen text: JSX text `#{id}` or a template that starts with it. Error-message prose ("Task #12 not found") is fine.
const NAMED = /(?:color|background|backgroundColor|borderColor|fill|stroke)\s*:\s*['"](?:white|black|red|green|blue|gray|grey|orange|yellow|purple|pink|cyan|magenta|teal|navy|brown|silver|gold)['"]/i;
const HASH_ID = /(?:^|>)\s*#\{[A-Za-z_]|`#\$\{/;
const SOLID_FILL = /(?<![\w-])(?:[a-z-]+:)*bg-(?:accent|focus)(?![\w/-])/;

const isComment = (line: string) => /^\s*(\/\/|\/\*|\*)/.test(line);

/** Every `<button …>` opening tag (JSX-aware: a `>` inside `{…}` does not end it) with its first line number. */
function buttonTags(src: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  for (const m of src.matchAll(/<button\b/g)) {
    let depth = 0;
    let i = (m.index ?? 0) + 7;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    out.push({ line: src.slice(0, m.index).split('\n').length, text: src.slice(m.index, i + 1) });
  }
  return out;
}

export function scan(): Finding[] {
  const found: Finding[] = [];
  for (const full of [...files(SRC), join(SRC, 'index.css')]) {
    const file = relative(SRC, full).split(sep).join('/');
    const src = readFileSync(full, 'utf8');
    src.split('\n').forEach((text, i) => {
      if (isComment(text)) return;
      const add = (rule: Rule) => found.push({ file, line: i + 1, rule, text: text.trim().slice(0, 120) });
      const css = file.endsWith('.css');
      if (HEX.test(text)) add('hex');
      if (RGB.test(text)) add('rgb-literal');
      if (css) return;
      if (PALETTE.test(text)) add('tailwind-palette');
      if (NAMED.test(text)) add('named-colour');
      if (HASH_ID.test(text)) add('hash-before-id');
    });
    if (file.endsWith('.css')) continue;
    if (!BUTTON_PRIMITIVES.includes(file)) {
      for (const tag of buttonTags(src)) {
        // A pressed state (`aria-pressed`) = a segmented switch / toggle: its active segment may carry `bg-accent text-on` (DESIGN.md section 4).
        if (SOLID_FILL.test(tag.text) && !/aria-pressed/.test(tag.text)) found.push({ file, line: tag.line, rule: 'own-fill-button', text: tag.text.replace(/\s+/g, ' ').slice(0, 120) });
      }
    }
  }
  return found;
}

/**
 * Known findings, per file and rule: how many are allowed today, and why. The test fails on a NEW finding and on a stale
 * entry (allowed more than found), so the list only ever shrinks. Do not add an entry to get a change through: use the
 * variables / KeyButton / Pill (DESIGN.md), or fix the entry's reason first.
 */
const EXCEPTIONS: Record<string, Partial<Record<Rule, { count: number; why: string }>>> = {
  'services/db.ts': { hex: { count: 1, why: 'SQL default of lists.color (stored data, main process), not a screen colour' } },
  'index.css': { hex: { count: 2, why: 'the `#000` in the mask-composite trick is a luminance mask, never painted' } },
  'components/shared/TaskIdInput.tsx': { 'hash-before-id': { count: 1, why: 'suggestion row shows #id since v1; removing it would change the look (Marek decides)' } },
  'components/shared/TaskIdBadge.tsx': { 'hash-before-id': { count: 1, why: 'non-plain badge variant prints #id; plain is the v2 look (Marek decides whether to drop the variant)' } },
  // Solid-fill buttons written by hand before the guard existed. Each is a candidate to move to KeyButton / Pill.
  'components/Settings/Settings.tsx': { 'own-fill-button': { count: 1, why: 'Save settings key, legacy' } },
  'components/DailyLog/AddEntryModal.tsx': { 'own-fill-button': { count: 1, why: 'modal submit key, legacy' } },
  'components/DailyLog/TemplateManagerModal.tsx': { 'own-fill-button': { count: 2, why: 'modal submit keys, legacy' } },
  'components/Lists/LogTimeModal.tsx': { 'own-fill-button': { count: 1, why: 'modal submit key, legacy' } },
  'components/Timer/BoundaryConfirmDialog.tsx': { 'own-fill-button': { count: 1, why: 'dialog confirm key, legacy' } },
  'components/Timer/CancelConfirmModal.tsx': { 'own-fill-button': { count: 1, why: 'dialog confirm key, legacy' } },
};

describe('design guard: no colour, #id or hand-made solid button outside the system', () => {
  const all = scan();
  const where = (f: Finding) => `src/${f.file}:${f.line} [${f.rule}] ${f.text}`;

  it('every finding is on the exception list (a new one fails; fix it with the variables, KeyButton or Pill)', () => {
    const fresh: string[] = [];
    const counts = new Map<string, number>();
    for (const f of all) {
      const key = `${f.file}|${f.rule}`;
      const seen = (counts.get(key) ?? 0) + 1;
      counts.set(key, seen);
      if (seen > (EXCEPTIONS[f.file]?.[f.rule]?.count ?? 0)) fresh.push(where(f));
    }
    expect(fresh, `Off-design, see DESIGN.md "Before you change UI":\n${fresh.join('\n')}`).toEqual([]);
  });

  it('no exception is stale (it allows more than the code still has)', () => {
    const stale: string[] = [];
    for (const [file, rules] of Object.entries(EXCEPTIONS)) {
      for (const [rule, e] of Object.entries(rules)) {
        const n = all.filter(f => f.file === file && f.rule === rule).length;
        if (e && n < e.count) stale.push(`${file} [${rule}] allows ${e.count}, found ${n}: lower or remove the entry`);
      }
    }
    expect(stale).toEqual([]);
  });

  it('every exception gives a reason', () => {
    for (const rules of Object.values(EXCEPTIONS)) for (const e of Object.values(rules)) expect(e?.why.length ?? 0).toBeGreaterThan(10);
  });
});
