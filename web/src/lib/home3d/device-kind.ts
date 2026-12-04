import type { Device } from '../../store/useDevicesStore';
import type { DeviceKind } from '../../vendor/home-layout';
import {
  flattenExposes,
  getDeviceExposes,
  hasExpose,
  isHaDevice,
  isMediaDevice,
} from '../device-capabilities';
import { deviceCategory } from '../device-filter';

const plainText = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');

/** Words (en/es/fr) that name an air conditioner or a plug. */
const AC_WORDS = new Set([
  'ac',
  'aire',
  'aircon',
  'climatiseur',
  'clim',
  'split',
]);
const AC_PHRASES = ['air conditioner', 'aire acondicionado', 'a/c'];
const PLUG_WORDS = new Set(['plug', 'enchufe', 'prise', 'socket']);

function words(device: Device): { text: string; words: Set<string> } {
  const text = plainText(
    [device.name, device.description, device.category]
      .filter((v): v is string => typeof v === 'string')
      .join(' '),
  );
  return { text, words: new Set(text.split(/[^a-z0-9]+/)) };
}

function hasDeviceClass(device: Device, classes: string[]): boolean {
  return flattenExposes(getDeviceExposes(device)).some(
    (e) => e.device_class !== undefined && classes.includes(e.device_class),
  );
}

/** A zigbee `system_mode` or an HA climate `modes` that offers cooling. */
function cools(device: Device): boolean {
  const zigbee = flattenExposes(getDeviceExposes(device)).some(
    (e) => e.name === 'system_mode' && (e.values ?? []).includes('cool'),
  );
  if (zigbee || !isHaDevice(device)) return zigbee;
  const cmps = device.attributes?.config?.cmps ?? {};
  return Object.values(cmps).some((c) => {
    const modes = (c as Record<string, unknown> | null)?.modes;
    return Array.isArray(modes) && modes.includes('cool');
  });
}

function namedAc(device: Device): boolean {
  const { text, words: w } = words(device);
  return (
    AC_PHRASES.some((p) => text.includes(p)) ||
    [...AC_WORDS].some((x) => w.has(x))
  );
}

/**
 * What a device is in the 3D view: picks its token and where it mounts
 * (`mountFor`). Static (from its exposes and names, not its data). Order
 * matters: a smoke detector that also reads temperature is a smoke
 * detector; a motion sensor with illuminance is a motion sensor.
 */
export function deviceKind(device: Device): DeviceKind {
  if (isMediaDevice(device)) return 'media';
  const category = deviceCategory(device);
  if (category === 'lights') return 'light';
  if (
    hasExpose(device, ['smoke', 'gas']) ||
    hasDeviceClass(device, ['smoke', 'gas', 'carbon_monoxide'])
  )
    return 'smoke';
  if (
    hasExpose(device, ['contact']) ||
    hasDeviceClass(device, ['door', 'window', 'opening', 'garage_door'])
  )
    return 'contact';
  if (
    hasExpose(device, ['occupancy', 'presence', 'motion']) ||
    hasDeviceClass(device, ['motion', 'occupancy', 'presence'])
  )
    return 'motion';
  if (category === 'climate')
    return cools(device) || namedAc(device) ? 'ac' : 'thermostat';
  if (category === 'switches') {
    const { words: w } = words(device);
    return hasExpose(device, ['power', 'energy']) ||
      [...PLUG_WORDS].some((x) => w.has(x))
      ? 'plug'
      : 'switch';
  }
  if (category === 'energy') return 'plug';
  return 'other';
}
