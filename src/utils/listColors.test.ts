import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { LIST_COLORS, DEFAULT_LIST_COLOR, SURFACES, DOT_MIN_CONTRAST, contrastRatio, listDotColors, textOnListColor } from './listColors';

// The eight picker colours plus the purple of the "Meeting Inbox" list created by the Leexi sync (9 in use).
const ALL = [...new Set([...LIST_COLORS, DEFAULT_LIST_COLOR, '#a855f7'])];

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** The surfaces of the window as appTokens.css writes them (`--drip-bg`, `--drip-surface`, `--drip-elevated`), light set then dark set. */
function surfacesFromTokens() {
  const css = readFileSync(resolve(__dirname, '../theme/appTokens.css'), 'utf8');
  const blocks = [...css.matchAll(/:root\s*\{([^}]*)\}/g)].map(m => m[1]);
  const read = (block: string) => ['--drip-bg', '--drip-surface', '--drip-elevated'].map(name => {
    const m = block.match(new RegExp(`${name}:\\s*(\\d+) (\\d+) (\\d+)`));
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  });
  return { light: read(blocks[0]), dark: read(blocks[1]) };
}

describe('list colours', () => {
  it('the surfaces the dots are checked against are the ones in appTokens.css (no second copy that can drift)', () => {
    const tokens = surfacesFromTokens();
    for (const scheme of ['light', 'dark'] as const) {
      expect(tokens[scheme].every(Boolean)).toBe(true);
      const sorted = (list: readonly (readonly number[] | null)[]) => list.map(s => String(s)).sort();
      expect(sorted(SURFACES[scheme])).toEqual(sorted(tokens[scheme]));
    }
  });

  it('covers 9 colours', () => {
    expect(ALL).toHaveLength(9);
  });

  for (const scheme of ['light', 'dark'] as const) {
    it(`every list dot reaches ${DOT_MIN_CONTRAST}:1 on every ${scheme} surface`, () => {
      for (const hex of ALL) {
        const dot = rgb(listDotColors(hex)[scheme]);
        for (const surface of SURFACES[scheme]) {
          expect(contrastRatio(dot, surface), `${hex} on ${surface.join(',')}`).toBeGreaterThanOrEqual(DOT_MIN_CONTRAST);
        }
      }
    });
  }

  it('keeps a colour that already reads, and keeps the hue family of one that does not', () => {
    expect(listDotColors('#3b82f6').light).toBe('#3b82f6');
    const { light } = listDotColors('#eab308'); // yellow, too pale on white
    const [r, g, b] = rgb(light);
    expect(r).toBeGreaterThan(b);
    expect(g).toBeGreaterThan(b);
  });

  it('picks a readable label colour on the stored colour', () => {
    expect(textOnListColor('#eab308')).toBe('text-scrim');
    expect(textOnListColor('#1f2937')).toBe('text-on');
  });
});
