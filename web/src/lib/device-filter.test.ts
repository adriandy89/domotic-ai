import { describe, expect, it } from 'vitest';
import {
  MAX_SEARCH_LENGTH,
  NO_FILTERS,
  activeFilterCount,
  deviceCategory,
  filterDevices,
  normalizeSearch,
  parseDeviceFilters,
  writeDeviceFilters,
  type DeviceFilters,
} from './device-filter';
import { bin, haDevice, num, zigbeeDevice } from '../test/device-fixtures';
import type { DeviceData, DeviceExpose } from '../store/useDevicesStore';

const wrapper = (type: string, features: DeviceExpose[]): DeviceExpose => ({
  type,
  name: type,
  property: '',
  label: type,
  access: 7,
  features,
});

const lamp = zigbeeDevice(
  'lamp',
  [wrapper('light', [bin('state', 'ON', 'OFF', 7), num('brightness')])],
  { name: 'Lámpara Salón', home_id: 'h1', model: 'LED1545G12' },
);
const plug = zigbeeDevice(
  'plug',
  [wrapper('switch', [bin('state', 'ON', 'OFF', 7)]), num('power', 'W')],
  { name: 'Enchufe TV', home_id: 'h1', online: true },
);
const door = zigbeeDevice(
  'door',
  [bin('contact', false, true), num('battery')],
  {
    name: 'Puerta balcón',
    home_id: 'h2',
    online: false,
  },
);
const thermo = zigbeeDevice('thermo', [num('temperature'), num('humidity')], {
  name: 'Termo cocina',
  home_id: 'h2',
});
const meter = zigbeeDevice('meter', [num('power', 'W'), num('energy', 'kWh')], {
  name: 'Contador',
});
const trv = zigbeeDevice('trv', [
  wrapper('climate', [num('local_temperature')]),
]);
const remote = zigbeeDevice('remote', [
  { ...num('learn_ir_code'), type: 'text' },
]);
const haLight = haDevice('hal', { lamp: { p: 'light' } });

const data: Record<string, DeviceData> = {
  door: { device_id: 'door', timestamp: '', data: { battery: 12 } },
};

const all = [lamp, plug, door, thermo];
const none: DeviceFilters = {
  query: '',
  homeId: 'all',
  category: 'all',
  status: 'all',
};

describe('deviceCategory', () => {
  it.each([
    [lamp, 'lights'],
    [haLight, 'lights'],
    [plug, 'switches'],
    [door, 'security'],
    [thermo, 'climate'],
    [trv, 'climate'],
    [meter, 'energy'],
    [remote, 'other'],
  ])('%#: %s', (device, category) => {
    expect(deviceCategory(device)).toBe(category);
  });
});

describe('normalizeSearch', () => {
  it('lowercases and strips accents', () => {
    expect(normalizeSearch('  Lámpara SALÓN ')).toBe('lampara salon');
  });
});

describe('filterDevices', () => {
  const ids = (filters: Partial<DeviceFilters>) =>
    filterDevices(all, data, { ...none, ...filters }).map((d) => d.id);

  it('returns everything without filters', () => {
    expect(ids({})).toEqual(['lamp', 'plug', 'door', 'thermo']);
  });

  it('searches name and model, ignoring case and accents', () => {
    expect(ids({ query: 'salon' })).toEqual(['lamp']);
    expect(ids({ query: 'led1545' })).toEqual(['lamp']);
    expect(ids({ query: 'puerta balcon' })).toEqual(['door']);
  });

  it('matches every word of the query, in any order', () => {
    expect(ids({ query: 'balcon puerta' })).toEqual(['door']);
    expect(ids({ query: 'puerta cocina' })).toEqual([]);
  });

  it('filters by home', () => {
    expect(ids({ homeId: 'h2' })).toEqual(['door', 'thermo']);
  });

  it('filters by category', () => {
    expect(ids({ category: 'lights' })).toEqual(['lamp']);
  });

  it('filters by status', () => {
    expect(ids({ status: 'offline' })).toEqual(['door']);
    expect(ids({ status: 'online' })).toEqual(['lamp', 'plug', 'thermo']);
    expect(ids({ status: 'lowBattery' })).toEqual(['door']);
  });

  it('combines filters', () => {
    expect(ids({ homeId: 'h1', query: 'tv' })).toEqual(['plug']);
  });

  it('uses at most the first ten distinct words', () => {
    expect(ids({ query: 'puerta '.repeat(5000) })).toEqual(['door']);
    expect(ids({ query: 'puerta balcon puerta balcon zzz' })).toEqual([]);
    const words = 'puerta balcon p u e r t a b c'; // ten distinct words
    expect(ids({ query: `${words} zzz` })).toEqual(['door']);
  });
});

describe('parseDeviceFilters / writeDeviceFilters', () => {
  it('reads known values from the URL', () => {
    const params = new URLSearchParams(
      'q=salon&home=h2&type=lights&status=offline',
    );
    expect(parseDeviceFilters(params, ['h1', 'h2'])).toEqual({
      query: 'salon',
      homeId: 'h2',
      category: 'lights',
      status: 'offline',
    });
  });

  it('caps the search text', () => {
    const params = new URLSearchParams({ q: 'a'.repeat(10_000) });
    expect(parseDeviceFilters(params, []).query).toHaveLength(
      MAX_SEARCH_LENGTH,
    );
  });

  it('falls back to "all" for unknown values', () => {
    const params = new URLSearchParams('home=zz&type=robots&status=sleeping');
    expect(parseDeviceFilters(params, ['h1'])).toEqual(NO_FILTERS);
  });

  it('writes only the active filters and keeps other params', () => {
    const params = writeDeviceFilters(new URLSearchParams('view=list&q=old'), {
      ...NO_FILTERS,
      query: 'tv ',
      category: 'media',
    });
    expect(params.get('q')).toBe('tv ');
    expect(params.get('view')).toBe('list');
    expect(params.get('type')).toBe('media');
    expect(
      writeDeviceFilters(params, { ...NO_FILTERS, query: '   ' }).has('q'),
    ).toBe(false);
  });

  it('counts the active filters', () => {
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
    expect(
      activeFilterCount({ ...NO_FILTERS, query: 'x', status: 'offline' }),
    ).toBe(2);
  });
});
