import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, '../../../theme/appTokens.css'), 'utf8');

/** Variables of the `:root { ... }` block that holds `--b-panel` and `--b-fg`: the light set is the first, the dark one sits in the media block. */
function tokenSets() {
  const blocks = [...css.matchAll(/:root\s*\{([^}]*)\}/g)].map(m => m[1]).filter(b => b.includes('--b-panel'));
  const read = (block: string) => Object.fromEntries([...block.matchAll(/(--b-[\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map(m => [m[1], m[2]]));
  return { light: read(blocks[0]), dark: read(blocks[1]) };
}

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('agenda tokens: contrast', () => {
  const TEXT = ['--b-fg', '--b-2', '--b-3', '--b-acc-tx', '--b-or', '--b-red', '--b-gr', '--b-cl'];
  for (const set of ['light', 'dark'] as const) {
    it(`${set}: every text colour against the panel (and the selected / hover row) is at least 4.5 : 1`, () => {
      const t = tokenSets()[set];
      expect(Object.keys(t).length).toBeGreaterThan(15);
      for (const bg of ['--b-panel', '--b-sel', '--b-hover']) {
        for (const fg of TEXT) expect(contrast(t[fg], t[bg]), `${set} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(t['--b-on'], t['--b-acc']), `${set} text on accent`).toBeGreaterThanOrEqual(4.5);
    });
  }

  for (const set of ['light', 'dark'] as const) {
    it(`${set}: the done tick and the source badges are at least 3 : 1`, () => {
      const t = tokenSets()[set];
      const all = { ...tokenSets().light, ...t };
      expect(contrast(all['--b-on-gr'], all['--b-gr']), 'tick on the green done dot').toBeGreaterThanOrEqual(3);
      for (const bg of ['--b-src-e8', '--b-src-tm', '--b-src-ml', '--b-src-id']) expect(contrast(all['--b-on'], all[bg]), bg).toBeGreaterThanOrEqual(3);
      expect(contrast(all['--b-panel'], all['--b-red']), 'the ! on the stuck dot').toBeGreaterThanOrEqual(3);
    });
  }

  it('both sets exist and differ', () => {
    const { light, dark } = tokenSets();
    expect(light['--b-panel']).not.toBe(dark['--b-panel']);
  });

  it('components carry no hex colour', () => {
    const dir = __dirname;
    const files = ['AgendaDesk', 'CardList', 'CardRow', 'CardDetail', 'DetailParts', 'Kbd', 'LaunchPanel', 'Toast', 'IdeaLine', 'FeedbackField'].map(f => readFileSync(resolve(dir, `${f}.tsx`), 'utf8'));
    files.push(readFileSync(resolve(dir, '../../Layout/Sidebar.tsx'), 'utf8'));
    for (const f of files) expect(f).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
