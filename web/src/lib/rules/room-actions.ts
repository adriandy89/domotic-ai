import { getPublishableExposes } from '../device-capabilities';
import { deviceCategory } from '../device-filter';
import { getPrimaryToggle } from '../device-primary';
import type { Device } from '../../store/useDevicesStore';
import type { Result } from '../../store/useRulesStore';

/** What a rule can do to a whole room at once. */
export const ROOM_ACTIONS = [
  'lightsOn',
  'lightsOff',
  'allOff',
  'coversOpen',
  'coversClose',
] as const;
export type RoomAction = (typeof ROOM_ACTIONS)[number];

type RoomResult = Omit<Result, 'id'>;

const command = (
  device: Device,
  attribute: string,
  value: unknown,
): RoomResult => ({
  device_id: device.id,
  event: '',
  type: 'COMMAND',
  attribute,
  data: { value },
  channel: [],
});

/** A cover's open/close command: a settable enum with both values. */
function coverCommand(
  device: Device,
  want: 'open' | 'close',
): RoomResult | null {
  for (const expose of getPublishableExposes(device)) {
    if (expose.type !== 'enum' || !Array.isArray(expose.values)) continue;
    const values = expose.values.map(String);
    const open = values.find((v) => v.toLowerCase() === 'open');
    const close = values.find((v) => v.toLowerCase() === 'close');
    if (open && close) {
      return command(device, expose.property, want === 'open' ? open : close);
    }
  }
  return null;
}

/**
 * One command result per device of the room the action applies to. The
 * primary toggle never is a lock, an alarm, a siren or a valve
 * (`getPrimaryToggle` leaves them out), so "everything off" never opens or
 * disarms anything.
 */
export function roomActionResults(
  devices: readonly Device[],
  action: RoomAction,
): RoomResult[] {
  return devices.flatMap((device): RoomResult[] => {
    if (action === 'coversOpen' || action === 'coversClose') {
      const res = coverCommand(
        device,
        action === 'coversOpen' ? 'open' : 'close',
      );
      return res ? [res] : [];
    }
    if (action !== 'allOff' && deviceCategory(device) !== 'lights') return [];
    const toggle = getPrimaryToggle(device, {});
    if (!toggle) return [];
    const value = action === 'lightsOn' ? toggle.valueOn : toggle.valueOff;
    return [command(device, toggle.property, value)];
  });
}
