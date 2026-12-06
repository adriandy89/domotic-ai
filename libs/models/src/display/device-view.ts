import { isCriticalAction, isLockAction } from '../device/critical-actions';
import { getAdapter } from '../device/protocols/registry';
import type {
  DeviceAction,
  DeviceReadableAttribute,
} from '../device/protocols/types';

/**
 * What a home display shows of a device, derived from the canonical model of
 * its protocol adapter (`getAvailableActions` / `getReadableAttributes`): the
 * same model the command validator uses, so every control the display offers
 * maps to a command the platform (or the edge) accepts.
 */

export const DISPLAY_DEVICE_KINDS = [
  'light',
  'switch',
  'plug',
  'lock',
  'alarm',
  'cover',
  'climate',
  'media',
  'contact',
  'motion',
  'smoke',
  'leak',
  'sensor',
  'other',
] as const;
export type DisplayDeviceKind = (typeof DISPLAY_DEVICE_KINDS)[number];

type Scalar = string | number | boolean;

/** The device's main on/off (or lock/unlock): one tap on its marker. */
export interface DisplayPrimary {
  property: string;
  on: Scalar;
  off: Scalar;
}

export type DisplayControl =
  | { property: string; type: 'binary'; on: Scalar; off: Scalar }
  | {
      property: string;
      type: 'numeric';
      min: number;
      max: number;
      step?: number;
      unit?: string;
    }
  | { property: string; type: 'enum'; values: (string | number)[] }
  /** A light's colour: sent as `{ hex }`, which the platform converts. */
  | { property: string; type: 'color'; presets: string[] };

/**
 * The colours a display offers for a light: the web's swatches, six colours
 * then three whites (`ColorFeature` in web/src/components/device/Feature.tsx;
 * keep both in step).
 */
export const DISPLAY_COLOR_PRESETS: readonly string[] = [
  '#FF0018',
  '#FFA52C',
  '#FFFF41',
  '#008018',
  '#0000F9',
  '#86007D',
  '#FFFFFF',
  '#FDF4DC',
  '#F4FDFF',
];

export interface DisplayReading {
  property: string;
  type: string;
  unit?: string;
  deviceClass?: string;
  /** Binary, when the protocol says: the values that mean on and off. */
  on?: Scalar;
  off?: Scalar;
}

export interface DeviceView {
  kind: DisplayDeviceKind;
  /** A lock or siren: the display asks for confirmation (and its PIN). */
  critical: boolean;
  primary: DisplayPrimary | null;
  /** Other settings (the primary excluded), at most `MAX_CONTROLS`. */
  controls: DisplayControl[];
  /** What it reports that is worth showing, at most `MAX_READINGS`. */
  readings: DisplayReading[];
}

const MAX_CONTROLS = 8;
const MAX_READINGS = 6;

/** Diagnostics nobody wants on a wall display. */
const HIDDEN_READINGS = new Set([
  'linkquality',
  'update',
  'update_available',
  'identify',
]);

/** A colour's parts: zigbee2mqtt reports them nested in `color`, never alone. */
const COLOR_PARTS = new Set(['x', 'y', 'hue', 'saturation', 'r', 'g', 'b']);

const LIGHT_ACTIONS = /(^|_)(brightness|color|color_temp)$/;
/**
 * On/off settings of a device, never its main button nor what makes it a
 * switch: a TV's mute, a smoke detector's silence, a sensor's LED, pairing
 * or learning modes, a child lock.
 */
const NOT_MAIN =
  /^(mute|muted|is_volume_muted|silence|indicator|indicator_mode|led_indication|led_indicator|led_enable|pairing|permit_join|learn|learn_ir_code|child_lock)$/;
const CLIMATE_ACTIONS =
  /(heating_setpoint|cooling_setpoint|^target_temp|^system_mode$|^hvac_mode$)/;
const MEDIA_ACTIONS =
  /^(volume|volume_level|mute|input|source|channel|media_.*)$/;

const has = (
  readings: DeviceReadableAttribute[],
  names: string[],
  classes: string[] = names,
) =>
  readings.some(
    (r) =>
      names.includes(r.property) ||
      (r.deviceClass !== undefined && classes.includes(r.deviceClass)),
  );

/** The device's own capabilities; nothing (never an error) if unreadable. */
function capabilities(
  protocol: string,
  attributes: unknown,
): { actions: DeviceAction[]; readings: DeviceReadableAttribute[] } {
  try {
    const adapter = getAdapter(protocol);
    return {
      actions: adapter.getAvailableActions(attributes),
      readings: adapter.getReadableAttributes(attributes),
    };
  } catch {
    return { actions: [], readings: [] };
  }
}

function hasOnOff(
  a: DeviceAction,
): a is DeviceAction & { valueOn: Scalar; valueOff: Scalar } {
  return (
    a.type === 'binary' && a.valueOn !== undefined && a.valueOff !== undefined
  );
}

function toControl(a: DeviceAction): DisplayControl | null {
  if (hasOnOff(a))
    return {
      property: a.property,
      type: 'binary',
      on: a.valueOn,
      off: a.valueOff,
    };
  if (
    a.type === 'numeric' &&
    typeof a.valueMin === 'number' &&
    typeof a.valueMax === 'number' &&
    a.valueMax > a.valueMin
  ) {
    const control: DisplayControl = {
      property: a.property,
      type: 'numeric',
      min: a.valueMin,
      max: a.valueMax,
    };
    if (typeof a.valueStep === 'number' && a.valueStep > 0)
      control.step = a.valueStep;
    if (a.unit) control.unit = a.unit;
    return control;
  }
  if (a.type === 'enum' && a.values && a.values.length > 0)
    return { property: a.property, type: 'enum', values: a.values };
  if (a.type === 'color')
    return {
      property: a.property,
      type: 'color',
      presets: [...DISPLAY_COLOR_PRESETS],
    };
  // Other composites (a siren's warning), text and schedules: not on a wall
  // display.
  return null;
}

/**
 * A light's colour goes right after its brightness (first without one):
 * zigbee lists it last, where the cut to `MAX_CONTROLS` would drop it.
 */
function colorAfterBrightness(controls: DisplayControl[]): DisplayControl[] {
  const color = controls.find((c) => c.type === 'color');
  if (!color) return controls;
  const rest = controls.filter((c) => c !== color);
  const at = rest.findIndex((c) => c.property === 'brightness') + 1;
  return [...rest.slice(0, at), color, ...rest.slice(at)];
}

function kindOf(
  actions: DeviceAction[],
  readings: DeviceReadableAttribute[],
  category: string | null | undefined,
): DisplayDeviceKind {
  // A plug's child lock is a setting: the plug is still a plug.
  const own = actions.filter((a) => !NOT_MAIN.test(a.property));
  if (own.some(isLockAction)) return 'lock';
  if (own.some(isCriticalAction)) return 'alarm';
  const props = actions.map((a) => a.property);
  if (props.some((p) => LIGHT_ACTIONS.test(p))) return 'light';
  if (
    actions.some(
      (a) =>
        (a.property === 'position' && a.type === 'numeric') ||
        (a.type === 'enum' &&
          (a.values ?? []).includes('OPEN') &&
          (a.values ?? []).includes('CLOSE')),
    )
  )
    return 'cover';
  if (props.some((p) => CLIMATE_ACTIONS.test(p))) return 'climate';
  if (props.some((p) => MEDIA_ACTIONS.test(p))) return 'media';
  if (actions.some((a) => hasOnOff(a) && !NOT_MAIN.test(a.property))) {
    if (category && /light|lamp|bulb|luz|luces|lumi/i.test(category))
      return 'light';
    return has(readings, ['power', 'energy']) ? 'plug' : 'switch';
  }
  if (has(readings, ['smoke', 'gas', 'carbon_monoxide'])) return 'smoke';
  if (has(readings, ['water_leak', 'moisture'])) return 'leak';
  if (has(readings, ['contact'], ['door', 'window', 'opening', 'garage_door']))
    return 'contact';
  if (has(readings, ['occupancy', 'presence', 'motion'])) return 'motion';
  if (readings.some((r) => !HIDDEN_READINGS.has(r.property))) return 'sensor';
  return 'other';
}

const Z2M_IMAGES = 'https://www.zigbee2mqtt.io/images/devices/';
/** What a zigbee2mqtt picture's file name is made of, once sanitised. */
const IMAGE_NAME = /^[A-Za-z0-9._()+-]{1,64}$/;

/**
 * The picture of a zigbee device's model, as the web shows it
 * (`web/src/components/device/DeviceImage.tsx`): zigbee2mqtt's own site,
 * file named after the model. Null when there is none to show: another
 * protocol, no model, or a name that would not stay a file name.
 */
export function deviceImageUrl(
  protocol: string,
  attributes: unknown,
): string | null {
  if (protocol !== 'zigbee') return null;
  const definition = (attributes as { definition?: { model?: unknown } } | null)
    ?.definition;
  const model = definition?.model;
  if (typeof model !== 'string') return null;
  const name = model.replace(/[:\s/]/g, '-');
  if (!IMAGE_NAME.test(name) || name.includes('..')) return null;
  return `${Z2M_IMAGES}${name}.png`;
}

/**
 * The display's view of a device. Pure; an unknown protocol or unreadable
 * attributes give a plain `other` with nothing to control (fail closed).
 */
export function deviceView(input: {
  protocol: string;
  attributes: unknown;
  category?: string | null;
}): DeviceView {
  const { actions, readings } = capabilities(input.protocol, input.attributes);
  const critical = actions.some(isCriticalAction);
  // Device settings stay in the web: on a wall display, "on"/"off" of a
  // power-on behaviour reads as the light's own switch.
  const usable = actions.filter((a) => a.category !== 'config');

  const onOff = usable.filter(hasOnOff);
  // `state`, else the first on/off that is not a setting (a TV's mute
  // before its power): never a setting, even with nothing else.
  const main =
    onOff.find((a) => a.property === 'state') ??
    onOff.find((a) => !NOT_MAIN.test(a.property));
  const primary: DisplayPrimary | null = main
    ? { property: main.property, on: main.valueOn, off: main.valueOff }
    : null;

  const controls = colorAfterBrightness(
    usable
      .filter((a) => a !== main)
      .map(toControl)
      .filter((c): c is DisplayControl => c !== null),
  ).slice(0, MAX_CONTROLS);

  const writable = new Set(actions.map((a) => a.property));
  const colored = actions.some((a) => a.type === 'color');
  const shown = readings
    .filter(
      (r) =>
        !HIDDEN_READINGS.has(r.property) &&
        !writable.has(r.property) &&
        !(colored && COLOR_PARTS.has(r.property)),
    )
    .slice(0, MAX_READINGS)
    .map((r) => {
      const reading: DisplayReading = { property: r.property, type: r.type };
      if (r.unit) reading.unit = r.unit;
      if (r.deviceClass) reading.deviceClass = r.deviceClass;
      if (r.valueOn !== undefined) reading.on = r.valueOn;
      if (r.valueOff !== undefined) reading.off = r.valueOff;
      return reading;
    });

  return {
    kind: kindOf(actions, readings, input.category),
    critical,
    primary,
    controls,
    readings: shown,
  };
}

/** The keys of a device's last data that its view shows (and nothing else). */
export function viewDataKeys(view: DeviceView): string[] {
  const keys = [
    ...(view.primary ? [view.primary.property] : []),
    ...view.controls.map((c) => c.property),
    ...view.readings.map((r) => r.property),
  ];
  return [...new Set(keys)];
}
