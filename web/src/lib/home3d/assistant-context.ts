import type { Device } from '../../store/useDevicesStore';
import { checkCoverage } from '../../vendor/home-layout';
import type {
  DeviceKind,
  EntityRef,
  HomeLayoutDoc,
} from '../../vendor/home-layout';

/** The API takes the kinds of up to 300 devices. */
const KINDS_MAX = 300;

/** Device id → kind, as the assistant should place each one. */
export function deviceKindsOf(
  devices: readonly Device[],
  kindOf: (device: Device) => DeviceKind,
): Record<string, string> {
  return Object.fromEntries(
    devices.slice(0, KINDS_MAX).map((d) => [d.id, kindOf(d)]),
  );
}

/** The assistant's language: the UI's, if it speaks it, else English. */
export function assistantLocale(
  language: string | undefined,
): 'en' | 'es' | 'fr' {
  const base = (language ?? '').slice(0, 2).toLowerCase();
  return base === 'es' || base === 'fr' ? base : 'en';
}

/** What "this" means for the assistant: the selected entity's id. */
export function selectionIds(ref: EntityRef | null): string[] {
  return ref ? [ref.id] : [];
}

export interface AssistantHints {
  /** The home's devices not placed in 3D yet. */
  unplaced: number;
  /** Rooms without a smoke detector where one usually goes. */
  smokeGaps: number;
}

/** What the assistant offers to do on its own when the panel opens. */
export function assistantHints(
  doc: HomeLayoutDoc,
  devices: readonly Device[],
  kindOf: (device: Device) => DeviceKind,
): AssistantHints {
  const placed = new Set(doc.devices.map((p) => p.deviceId));
  const infos = devices.map((d) => ({
    id: d.id,
    name: d.name,
    kind: kindOf(d),
  }));
  return {
    unplaced: devices.filter((d) => !placed.has(d.id)).length,
    smokeGaps: new Set(
      checkCoverage(doc, infos)
        .filter((g) => g.need === 'smoke')
        .map((g) => g.roomId),
    ).size,
  };
}
