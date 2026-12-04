import type { Device, DeviceExpose } from '../store/useDevicesStore';

/** Test-only builders for zigbee-style and HA-discovery devices. */
export const num = (
  name: string,
  unit?: string,
  extra: Partial<DeviceExpose> = {},
): DeviceExpose => ({
  type: 'numeric',
  name,
  property: name,
  label: name,
  access: 1,
  unit,
  ...extra,
});

export const bin = (
  name: string,
  valueOn: unknown,
  valueOff: unknown,
  access = 1,
): DeviceExpose => ({
  type: 'binary',
  name,
  property: name,
  label: name,
  access,
  value_on: valueOn as boolean | string,
  value_off: valueOff as boolean | string,
});

export function zigbeeDevice(
  id: string,
  exposes: DeviceExpose[],
  extra: Partial<Device> = {},
): Device {
  return {
    id,
    unique_id: `0x${id}`,
    name: `Device ${id}`,
    description: null,
    category: null,
    protocol: 'zigbee',
    attributes: {
      type: 'EndDevice',
      definition: {
        model: 'M',
        source: 'zigbee2mqtt',
        vendor: 'V',
        exposes,
        description: '',
        supports_ota: false,
      },
    },
    disabled: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    home_id: 'h1',
    icon: null,
    model: 'M',
    show_on_map: false,
    x: 0,
    y: 0,
    ...extra,
  };
}

export function haDevice(
  id: string,
  cmps: Record<string, Record<string, unknown>>,
  extra: Partial<Device> = {},
): Device {
  return zigbeeDevice(id, [], {
    protocol: 'wifi',
    attributes: {
      source: 'hadiscovery',
      protocol: 'wifi',
      config: { cmps },
    },
    ...extra,
  });
}
