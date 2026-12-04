import type { FloorMaterial, PartRole } from '../../vendor/home-layout';

/**
 * Colours of the 3D scene, from the active theme. The theme tokens are
 * OKLCH, which three.js cannot read: they are turned into sRGB hex here.
 */

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const toHex = (rgb: number[]) =>
  `#${rgb
    .map((c) =>
      Math.round(clamp01(c) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** Linear-light sRGB channel to gamma-encoded. */
const encode = (x: number) =>
  x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;

function oklchToRgb(l: number, c: number, hDeg: number): number[] {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ].map((x) => encode(clamp01(x)));
}

const NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
const OKLCH = new RegExp(
  String.raw`^oklch\(\s*(${NUMBER})(%?)\s+(${NUMBER})\s+(${NUMBER})(?:deg)?\s*(?:\/\s*${NUMBER}%?\s*)?\)$`,
  'i',
);
const RGB = new RegExp(
  String.raw`^rgba?\(\s*(${NUMBER})\s*[, ]\s*(${NUMBER})\s*[, ]\s*(${NUMBER})\s*(?:[,/]\s*${NUMBER}%?\s*)?\)$`,
  'i',
);

/** `#rrggbb` from an OKLCH, hex or rgb() CSS colour; null for others. */
export function parseCssColor(value: string): string | null {
  const v = value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const h = hex[1].toLowerCase();
    return h.length === 3
      ? `#${[...h].map((ch) => ch + ch).join('')}`
      : `#${h}`;
  }
  const ok = OKLCH.exec(v);
  if (ok) {
    const l = Number(ok[1]) / (ok[2] ? 100 : 1);
    return toHex(oklchToRgb(l, Number(ok[3]), Number(ok[4])));
  }
  const rgb = RGB.exec(v);
  if (rgb) return toHex([rgb[1], rgb[2], rgb[3]].map((x) => Number(x) / 255));
  return null;
}

/** `a` → `b` by t (0–1), both `#rrggbb`. */
export function mixHex(a: string, b: string, t: number): string {
  const ch = (hex: string, i: number) =>
    parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return toHex([0, 1, 2].map((i) => ch(a, i) + (ch(b, i) - ch(a, i)) * t));
}

/**
 * A room's floor colour: an alert first (a leak must show under any lens),
 * then the lens, the selection, and the editor's tint.
 */
export function roomFloorColor(
  base: string,
  palette: Pick<ScenePalette, 'alert' | 'accent'>,
  marks: { alert?: boolean; lens?: string; selected?: boolean; tint?: string },
): string {
  if (marks.alert) return mixHex(base, palette.alert, 0.55);
  if (marks.lens) return mixHex(base, marks.lens, 0.7);
  if (marks.selected) return mixHex(base, palette.accent, 0.35);
  if (marks.tint) return mixHex(base, marks.tint, 0.3);
  return base;
}

export interface ScenePalette {
  dark: boolean;
  background: string;
  accent: string;
  wall: string;
  wallTop: string;
  ground: string;
  sky: string;
  glass: string;
  alert: string;
  /** How far a lower (faded) level mixes towards the background. */
  dimMix: number;
  floors: Record<FloorMaterial, string>;
  parts: Record<PartRole, string>;
}

/** Materials keep their own colour; the theme only nudges them. */
const FLOORS: Record<FloorMaterial, string> = {
  wood: '#c8a27a',
  tile: '#dcdad4',
  stone: '#b9b4aa',
  carpet: '#a9b4c2',
  concrete: '#a7a7a2',
  grass: '#8db37a',
};
const PARTS: Record<Exclude<PartRole, 'accent'>, string> = {
  body: '#e9e5de',
  fabric: '#8e9aaf',
  wood: '#a87c55',
  metal: '#a3a8ae',
  stone: '#c9c4ba',
  ceramic: '#f4f4f1',
  glass: '#bcd9e6',
  screen: '#22252b',
  leaf: '#5f9e5a',
};

const LIGHT_DEFAULTS = {
  background: '#f6f8fa',
  card: '#ffffff',
  foreground: '#0f172a',
  primary: '#0f6fae',
  destructive: '#dc2626',
};
const DARK_DEFAULTS = {
  background: '#0b1220',
  card: '#111a2b',
  foreground: '#e5e7eb',
  primary: '#38a3e0',
  destructive: '#ef4444',
};

/**
 * The scene's colours from the theme tokens (`read('--primary')`). Dark
 * themes darken the materials a little towards the background so the scene
 * sits in the page instead of glowing out of it, but stays readable.
 */
export function scenePalette(
  read: (token: string) => string,
  dark: boolean,
): ScenePalette {
  const defaults = dark ? DARK_DEFAULTS : LIGHT_DEFAULTS;
  const token = (name: keyof typeof LIGHT_DEFAULTS) =>
    parseCssColor(read(`--${name}`)) ?? defaults[name];
  const background = token('background');
  // Softened: a full-strength brand colour shouts on cushions and beds.
  const accent = mixHex(token('primary'), dark ? background : '#ffffff', 0.25);
  const shade = (hex: string) => mixHex(hex, background, dark ? 0.22 : 0.08);
  const floors = Object.fromEntries(
    Object.entries(FLOORS).map(([k, v]) => [k, shade(v)]),
  ) as Record<FloorMaterial, string>;
  const parts = {
    ...(Object.fromEntries(
      Object.entries(PARTS).map(([k, v]) => [k, shade(v)]),
    ) as Record<Exclude<PartRole, 'accent'>, string>),
    accent,
  };
  const card = token('card');
  return {
    dark,
    background,
    accent,
    wall: dark ? mixHex(card, '#ffffff', 0.42) : mixHex(card, '#e8e4dc', 0.5),
    wallTop: mixHex(token('foreground'), background, 0.35),
    ground: dark ? mixHex(background, '#000000', 0.3) : '#c9c2b5',
    sky: dark ? '#8fa3c7' : '#ffffff',
    glass: dark ? '#4a6b80' : '#bcd9e6',
    alert: token('destructive'),
    dimMix: dark ? 0.4 : 0.55,
    floors,
    parts,
  };
}

/** Paint for walls and furniture: a few calm colours (plus "default"). */
export const PAINT_SWATCHES = [
  '#f4f1ea',
  '#e9dcc9',
  '#d8c3a5',
  '#b9c4b0',
  '#a9bcc8',
  '#8e9aaf',
  '#c98b6b',
  '#6b705c',
  '#3d405b',
  '#2b2d42',
] as const;
