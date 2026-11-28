import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, 'appTokens.css'), 'utf8');
const config = readFileSync(resolve(__dirname, '../../tailwind.config.js'), 'utf8');

/** The `:root` blocks of appTokens.css: the light set first, the dark one inside the media query. */
function sets() {
  const blocks = [...css.matchAll(/:root\s*\{([^}]*)\}/g)].map(m => m[1]);
  const read = (block: string) => {
    const out: Record<string, [number, number, number]> = {};
    for (const m of block.matchAll(/(--(?:drip|txt)-[\w-]+):\s*(\d+) (\d+) (\d+)\s*;/g)) out[m[1]] = [Number(m[2]), Number(m[3]), Number(m[4])];
    return out;
  };
  return { light: read(blocks[0]), dark: read(blocks[1]) };
}

const lum = ([r, g, b]: [number, number, number]) => {
  const [lr, lg, lb] = [r, g, b].map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};
const contrast = (a: [number, number, number], b: [number, number, number]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('app tokens: contrast in both sets', () => {
  for (const set of ['light', 'dark'] as const) {
    it(`${set}: main and secondary text against background, panel and raised surface is at least 4.5 : 1`, () => {
      const t = sets()[set];
      expect(Object.keys(t).length).toBeGreaterThan(20);
      for (const bg of ['--drip-bg', '--drip-surface', '--drip-elevated']) {
        for (const fg of ['--txt-primary', '--txt-secondary', '--txt-muted']) {
          expect(contrast(t[fg], t[bg]), `${set} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it(`${set}: the countdown colour (focus) against the background is at least 3 : 1`, () => {
      const t = sets()[set];
      for (const bg of ['--drip-bg', '--drip-surface']) expect(contrast(t['--drip-focus'], t[bg]), `${set} focus on ${bg}`).toBeGreaterThanOrEqual(3);
    });

    it(`${set}: text in the accent colour against the background is at least 4.5 : 1`, () => {
      const t = sets()[set];
      for (const bg of ['--drip-bg', '--drip-surface']) expect(contrast(t['--drip-accent-tx'], t[bg]), `${set} accent-tx on ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t['--drip-on'], t['--drip-accent']), `${set} text on accent`).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('the sets differ and Tailwind reads the colours from the variables', () => {
    const { light, dark } = sets();
    expect(light['--drip-bg']).not.toEqual(dark['--drip-bg']);
    expect(config).toMatch(/rgb\(var\(--drip-bg\) \/ <alpha-value>\)/);
    expect(config).toMatch(/rgb\(var\(--txt-primary\) \/ <alpha-value>\)/);
    expect(config).toMatch(/accent:/);
  });

  it('every variable Tailwind uses is defined in both sets', () => {
    const { light, dark } = sets();
    for (const name of new Set([...config.matchAll(/var\((--(?:drip|txt)-[\w-]+)\)/g)].map(m => m[1]))) {
      expect(light[name], `light ${name}`).toBeDefined();
      expect(dark[name], `dark ${name}`).toBeDefined();
    }
  });
});
