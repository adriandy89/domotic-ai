import type { Device, DeviceExpose } from '../store/useDevicesStore';
import {
  FeatureAccessMode,
  getDeviceExposes,
  isMediaDevice,
} from './device-capabilities';
import { getKeyReadings, getPrimaryToggle } from './device-primary';

/**
 * What a device card shows, and how tall it will be: pure, so the masonry
 * layout and the card agree without rendering anything.
 */

/** Key readings shown in a card's headline (the rest stay in the list). */
export const HEADLINE_READINGS = 3;

/** Plumbing the card never lists: IR learning has its own buttons. */
const HIDDEN = new Set([
  'linkquality',
  'learn_ir_code',
  'learned_ir_code',
  'ir_code_to_send',
]);

/** Wrappers whose sub-features are read and written at the top level. */
const WRAPPERS = new Set(['switch', 'light', 'cover', 'lock', 'climate', 'fan']);

const canSet = (expose: DeviceExpose) =>
  (expose.access & FeatureAccessMode.SET) !== 0;

/** User-facing exposes: no diagnostics, no link quality, no IR plumbing. */
export function cardExposes(exposes: DeviceExpose[]): DeviceExpose[] {
  return exposes.filter(
    (e) => e.category !== 'diagnostic' && !HIDDEN.has(e.name),
  );
}

/** Properties the headline already shows: its switch and its readings. */
export interface Headline {
  toggle: string | null;
  readings: string[];
}

export function headlineOf(
  device: Device,
  data: Record<string, unknown>,
): Headline {
  return {
    toggle: getPrimaryToggle(device, data)?.property ?? null,
    readings: getKeyReadings(device, data, HEADLINE_READINGS).map(
      (r) => r.property,
    ),
  };
}

/**
 * The card's property list without what the headline already shows: the
 * headline switch, and read-only readings (a settable one keeps its control).
 * Only top-level values are matched: a wrapper read under its own property
 * (`light_l1`) and command composites (siren `warning`) are kept whole.
 */
export function listedExposes(
  exposes: DeviceExpose[],
  headline: Headline,
): DeviceExpose[] {
  const shown = (e: DeviceExpose) =>
    e.property === headline.toggle ||
    (headline.readings.includes(e.property) && !canSet(e));

  const out: DeviceExpose[] = [];
  for (const expose of exposes) {
    const features = expose.features ?? [];
    if (features.length === 0) {
      if (!expose.property || !shown(expose)) out.push(expose);
      continue;
    }
    if (!WRAPPERS.has(expose.type) || expose.property) {
      out.push(expose);
      continue;
    }
    const kept = listedExposes(features, headline);
    if (kept.length === features.length) out.push(expose);
    else if (kept.length > 0) out.push({ ...expose, features: kept });
  }
  return out;
}

// ── Height estimate ───────────────────────────────────────────────────────────
// Pixel heights of the card's parts (DeviceCard, DevicePrimary, Feature).
// Only their proportions matter: they balance the masonry columns.

const CARD = {
  header: 76,
  footer: 37,
  toggle: 52,
  readings: 36,
  /** Space between the switch row and the readings row. */
  headlineGap: 12,
  remote: 44,
  ir: 84,
  /** Section border, padding and its collapse button. */
  listChrome: 50,
  /** The list scrolls past this. */
  listMax: 390,
  rowGap: 4,
} as const;

const ROW = {
  readOnly: 24,
  binary: 32,
  numeric: 62,
  segmented: 62,
  select: 36,
  text: 28,
  color: 176,
  schedule: 30,
  compositeChrome: 56,
} as const;

/**
 * Whether a settable enum renders as a segmented control (a few short
 * options) or a dropdown. EnumFeature asks with the translated labels; the
 * height estimate only has the raw values, so in some languages the two can
 * disagree — that only skews the column balance a little.
 */
export function enumUsesSegments(values: readonly unknown[]): boolean {
  if (values.length === 0 || values.length > 4) return false;
  const chars = values.reduce<number>((n, v) => n + String(v).length, 0);
  return chars <= 32;
}

function featureHeight(expose: DeviceExpose): number {
  const features = expose.features ?? [];
  if (features.length > 0) {
    if (['color_xy', 'color_hs', 'color_rgb'].includes(expose.name))
      return ROW.color;
    const inner = features.reduce(
      (n, f) => n + featureHeight(f) + 2,
      0,
    );
    return expose.type === 'composite' ? ROW.compositeChrome + inner : inner;
  }
  const settable = canSet(expose);
  switch (expose.type) {
    case 'binary':
      return settable ? ROW.binary : ROW.readOnly;
    case 'numeric':
      return settable ? ROW.numeric : ROW.readOnly;
    case 'enum':
      if (!settable) return ROW.readOnly;
      return enumUsesSegments(expose.values ?? []) ? ROW.segmented : ROW.select;
    case 'text':
      return settable ? ROW.text : ROW.readOnly;
    case 'schedule':
      return ROW.schedule;
    default:
      return ROW.readOnly;
  }
}

/**
 * A value for every binary and numeric leaf, nested the way `leaves` reads
 * them (under a wrapper's own property), as if the device had reported all.
 */
function assumedData(
  exposes: DeviceExpose[],
  out: Record<string, unknown> = {},
): Record<string, unknown> {
  for (const expose of exposes) {
    const features = expose.features ?? [];
    if (features.length > 0) {
      if (expose.type === 'composite') continue;
      if (expose.property) out[expose.property] = assumedData(features);
      else assumedData(features, out);
    } else if (expose.property) {
      if (expose.type === 'binary') out[expose.property] = expose.value_on ?? true;
      else if (expose.type === 'numeric') out[expose.property] = 0;
    }
  }
  return out;
}

/**
 * Approximate rendered height (px) of a device card with its property list
 * expanded, for balancing masonry columns. It depends on the device alone,
 * never on its live values (every reading is assumed reported): devices that
 * publish one property per message (HA per-entity discovery) would otherwise
 * re-deal — and remount — cards on every message.
 */
export function estimateDeviceCardHeight(device: Device): number {
  const exposes = getDeviceExposes(device);
  const headline = headlineOf(device, assumedData(exposes));
  const listed = listedExposes(cardExposes(exposes), headline);

  let height = CARD.header + CARD.footer;
  if (headline.toggle) height += CARD.toggle;
  if (headline.readings.length > 0) {
    height += CARD.readings;
    if (headline.toggle) height += CARD.headlineGap;
  }
  if (isMediaDevice(device)) height += CARD.remote;
  if (exposes.some((e) => e.name === 'learn_ir_code')) height += CARD.ir;
  if (listed.length > 0) {
    const rows = listed.reduce(
      (n, e, i) => n + featureHeight(e) + (i > 0 ? CARD.rowGap : 0),
      0,
    );
    height += CARD.listChrome + Math.min(rows, CARD.listMax);
  }
  return height;
}
