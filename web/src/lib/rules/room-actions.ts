import { FeatureAccessMode, getDeviceExposes } from '../device-capabilities';
import { deviceCategory } from '../device-filter';
import { getPrimaryToggle, isSafetyDevice } from '../device-primary';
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

/** A cover's state: `state` (or `state_<endpoint>`) with OPEN and CLOSE. */
const COVER_STATE = /^state(_[a-z0-9]+)?$/i;

/**
 * A cover's open/close command: the settable state of a zigbee `cover`,
 * with both values. Nothing else with open/close (an HA select, a lock's
 * latch) is a blind, and no lock, alarm, siren, door, gate or valve is.
 */
function coverCommand(
  device: Device,
  want: 'open' | 'close',
): RoomResult | null {
  if (isSafetyDevice(device)) return null;
  for (const cover of getDeviceExposes(device)) {
    if (cover.type !== 'cover') continue;
    for (const expose of cover.features ?? []) {
      if (
        expose.type !== 'enum' ||
        !COVER_STATE.test(expose.property) ||
        (expose.access & FeatureAccessMode.SET) === 0 ||
        !Array.isArray(expose.values)
      ) {
        continue;
      }
      const values = expose.values.map(String);
      const open = values.find((v) => v.toLowerCase() === 'open');
      const close = values.find((v) => v.toLowerCase() === 'close');
      if (open && close) {
        return command(device, expose.property, want === 'open' ? open : close);
      }
    }
  }
  return null;
}

/**
 * One command result per device of the room the action applies to. The
 * primary toggle never is a lock, an alarm, a siren or a valve
 * (`getPrimaryToggle` leaves them out), and covers leave out garage doors,
 * gates and valves (`isSafetyDevice`): a room action never opens or disarms
 * anything.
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
