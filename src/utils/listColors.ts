import type { CSSProperties } from 'react';

export const LIST_COLORS = [
  '#f59e0b', '#3b82f6', '#84cc16', '#ec4899',
  '#10b981', '#06b6d4', '#eab308', '#1f2937'
];

export const DEFAULT_LIST_COLOR = '#10b981';

/**
 * The window's surfaces per colour set, the dimmest one first (a list dot may sit on any of them).
 * Same values as `--drip-bg`, `--drip-surface`, `--drip-elevated` in `src/theme/appTokens.css`.
 */
export const SURFACES = {
  light: [[236, 236, 241], [247, 247, 248], [255, 255, 255]],
  dark: [[30, 30, 36], [13, 13, 15], [20, 20, 23]],
} as const;

/** A dot must stand out from the surface at least this much (WCAG non-text contrast). */
export const DOT_MIN_CONTRAST = 3;

type Rgb = readonly [number, number, number];

function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance([r, g, b]: Rgb): number {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The colour moved towards black (light set) or white (dark set) in small steps, hue kept, until it clears every surface. */
function shift(rgb: Rgb, scheme: 'light' | 'dark'): string {
  const target = scheme === 'light' ? 0 : 255;
  const surfaces = SURFACES[scheme];
  const ok = (c: Rgb) => surfaces.every(s => contrastRatio(c, s) >= DOT_MIN_CONTRAST + 0.05);
  let t = 0;
  let cur: Rgb = rgb;
  while (!ok(cur) && t < 1) {
    t = Math.min(1, t + 0.02);
    cur = rgb.map(v => Math.round(v + (target - v) * t)) as unknown as Rgb;
  }
  return `#${cur.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

/** The colour to draw a list dot in, per colour set: the stored colour, darkened or lightened only as far as needed. */
export function listDotColors(hex: string): { light: string; dark: string } {
  const rgb = parseHex(hex);
  if (!rgb) return { light: hex, dark: hex };
  return { light: shift(rgb, 'light'), dark: shift(rgb, 'dark') };
}

/** Inline style for an element with class `list-color-bg` / `list-color-text`: both colour sets as variables (see index.css). */
export function listColorVars(hex: string): CSSProperties {
  const { light, dark } = listDotColors(hex);
  return { '--lc-light': light, '--lc-dark': dark } as CSSProperties;
}

/** Text class for a label sitting on the stored list colour (the create-list preview and button): white or the dark scrim, whichever reads better. */
export function textOnListColor(hex: string): 'text-on' | 'text-scrim' {
  const rgb = parseHex(hex);
  if (!rgb) return 'text-on';
  return contrastRatio(rgb, [255, 255, 255]) >= contrastRatio(rgb, [20, 20, 30]) ? 'text-on' : 'text-scrim';
}
