import type { TFunction } from 'i18next';
import {
  Activity,
  DoorClosed,
  DoorOpen,
  Droplets,
  Eye,
  Flame,
  Gauge,
  Sun,
  Thermometer,
  Wind,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { formatWithUnit } from '../../lib/format';
import type { KeyReading, ReadingKey } from '../../lib/device-primary';

export type ReadingTone =
  'default' | 'success' | 'warning' | 'destructive' | 'info';

export interface FormattedReading {
  /** A measured number, or an on/off state. */
  kind: KeyReading['kind'];
  /** Translated name of the reading ("Temperature"). */
  name: string;
  /** Display value ("21.6 °C", "Open"). */
  text: string;
  tone: ReadingTone;
  Icon: LucideIcon;
}

const ICONS: Record<ReadingKey, LucideIcon> = {
  temperature: Thermometer,
  contact: DoorClosed,
  occupancy: Eye,
  presence: Eye,
  water_leak: Droplets,
  smoke: Flame,
  gas: Flame,
  power: Zap,
  humidity: Droplets,
  illuminance: Sun,
  co2: Wind,
  pm25: Wind,
  voc: Wind,
  pressure: Gauge,
  energy: Activity,
};

/** Fixed decimals where a unit has a natural precision; auto otherwise. */
const DIGITS: Partial<Record<ReadingKey, number>> = {
  temperature: 1,
  humidity: 0,
  co2: 0,
  illuminance: 0,
};

/** Binary readings: [active label, idle label, tone when active]. */
const BINARY: Partial<Record<ReadingKey, [string, string, ReadingTone]>> = {
  contact: ['devices.features.open', 'devices.features.closed', 'warning'],
  occupancy: ['devices.reading.detected', 'devices.reading.clear', 'info'],
  presence: ['devices.reading.detected', 'devices.reading.clear', 'info'],
  water_leak: ['devices.reading.leak', 'devices.reading.dry', 'destructive'],
  smoke: ['devices.reading.alarm', 'devices.reading.ok', 'destructive'],
  gas: ['devices.reading.alarm', 'devices.reading.ok', 'destructive'],
};

/**
 * Labels and alert tone for a binary sensor known by name (contact,
 * occupancy, leak…), or null for a generic on/off.
 */
export function binaryReadingLabels(
  name: string,
): { on: string; off: string; activeTone: ReadingTone } | null {
  const entry = BINARY[name as ReadingKey];
  return entry ? { on: entry[0], off: entry[1], activeTone: entry[2] } : null;
}

export function formatReading(
  t: TFunction,
  reading: KeyReading,
): FormattedReading {
  const name = t(`devices.readingName.${reading.key}`);
  if (reading.kind === 'numeric') {
    return {
      kind: 'numeric',
      name,
      text: formatWithUnit(reading.value, reading.unit, DIGITS[reading.key]),
      tone: 'default',
      Icon: ICONS[reading.key],
    };
  }
  const [on, off, activeTone] = BINARY[reading.key] ?? [
    'devices.reading.on',
    'devices.reading.off',
    'info' as ReadingTone,
  ];
  const Icon =
    reading.key === 'contact' && reading.active ? DoorOpen : ICONS[reading.key];
  return {
    kind: 'binary',
    name,
    text: t(reading.active ? on : off),
    tone: reading.active ? activeTone : 'success',
    Icon,
  };
}

export const TONE_TEXT: Record<ReadingTone, string> = {
  default: 'text-foreground',
  success: 'text-success',
  warning: 'text-warning',
  destructive: 'text-destructive',
  info: 'text-info',
};

/** Tinted pill for a state reading ("Open", "Dry", "Detected"). */
export const TONE_PILL: Record<ReadingTone, string> = {
  default: 'bg-muted/60 text-foreground',
  success: 'bg-success/10 text-success',
  warning: 'bg-warning/10 text-warning',
  destructive: 'bg-destructive/10 text-destructive',
  info: 'bg-info/10 text-info',
};
