import { describe, expect, it } from 'vitest';
import { FLOOR_MATERIALS, PART_ROLES } from '../../vendor/home-layout';
import { mixHex, parseCssColor, roomFloorColor, scenePalette } from './colors';

describe('parseCssColor', () => {
  it('converts OKLCH to sRGB hex', () => {
    expect(parseCssColor('oklch(1 0 0)')).toBe('#ffffff');
    expect(parseCssColor('oklch(0 0 0)')).toBe('#000000');
    // Pure red is oklch(0.628 0.2577 29.23).
    expect(parseCssColor('oklch(0.62796 0.25768 29.2339)')).toBe('#ff0000');
    expect(parseCssColor('oklch(62.796% 0.25768 29.2339)')).toBe('#ff0000');
    // Alpha is ignored.
    expect(parseCssColor('oklch(1 0 0 / 50%)')).toBe('#ffffff');
  });

  it('clips colours outside sRGB instead of failing', () => {
    expect(parseCssColor('oklch(0.9 0.4 150)')).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('reads hex and rgb()', () => {
    expect(parseCssColor('#ABCDEF')).toBe('#abcdef');
    expect(parseCssColor('#abc')).toBe('#aabbcc');
    expect(parseCssColor(' rgb(255, 0, 128) ')).toBe('#ff0080');
    expect(parseCssColor('rgb(255 0 128 / 0.5)')).toBe('#ff0080');
  });

  it('returns null for anything else', () => {
    expect(parseCssColor('')).toBeNull();
    expect(parseCssColor('red')).toBeNull();
    expect(parseCssColor('oklch(a b c)')).toBeNull();
    expect(parseCssColor('#12')).toBeNull();
    expect(parseCssColor('url(x)')).toBeNull();
  });
});

describe('mixHex', () => {
  it('mixes two colours', () => {
    expect(mixHex('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mixHex('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
  });
});

describe('scenePalette', () => {
  const tokens: Record<string, string> = {
    '--background': 'oklch(0.977 0.006 239.8)',
    '--foreground': 'oklch(0.183 0.031 263.4)',
    '--card': 'oklch(1 0 0)',
    '--muted': 'oklch(0.959 0.009 247.9)',
    '--border': 'oklch(0.921 0.016 248)',
    '--primary': 'oklch(0.543 0.118 237.1)',
    '--destructive': 'oklch(0.577 0.215 27.3)',
  };

  it('gives a hex colour for every floor and part, light and dark', () => {
    for (const dark of [false, true]) {
      const p = scenePalette((name) => tokens[name] ?? '', dark);
      for (const m of FLOOR_MATERIALS)
        expect(p.floors[m]).toMatch(/^#[0-9a-f]{6}$/);
      for (const r of PART_ROLES) expect(p.parts[r]).toMatch(/^#[0-9a-f]{6}$/);
      expect(p.wall).toMatch(/^#[0-9a-f]{6}$/);
      expect(p.alert).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('falls back to defaults when tokens are missing or junk', () => {
    const p = scenePalette(() => 'nonsense', false);
    expect(p.background).toMatch(/^#[0-9a-f]{6}$/);
    expect(p.accent).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('takes the accent from the theme, softened', () => {
    const p = scenePalette((name) => tokens[name] ?? '', false);
    const primary = parseCssColor(tokens['--primary'])!;
    expect(p.accent).toBe(mixHex(primary, '#ffffff', 0.25));
  });
});

describe('roomFloorColor', () => {
  const palette = { alert: '#ff0000', accent: '#0000ff' };
  const base = '#808080';

  it('keeps the floor as it is with nothing to show', () => {
    expect(roomFloorColor(base, palette, {})).toBe(base);
  });

  it('shows an alert over a lens, the lens over the selection', () => {
    expect(
      roomFloorColor(base, palette, {
        alert: true,
        lens: '#00ff00',
        selected: true,
      }),
    ).toBe(mixHex(base, '#ff0000', 0.55));
    expect(
      roomFloorColor(base, palette, { lens: '#00ff00', selected: true }),
    ).toBe(mixHex(base, '#00ff00', 0.7));
    expect(roomFloorColor(base, palette, { selected: true })).toBe(
      mixHex(base, '#0000ff', 0.35),
    );
    expect(roomFloorColor(base, palette, { tint: '#00ffff' })).toBe(
      mixHex(base, '#00ffff', 0.3),
    );
  });
});
