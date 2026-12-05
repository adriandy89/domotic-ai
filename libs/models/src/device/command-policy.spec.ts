import { commandRefusal } from './command-policy';
import type { DeviceAction } from './protocols/types';

const lock: DeviceAction = {
  property: 'state',
  type: 'binary',
  valueOn: 'LOCK',
  valueOff: 'UNLOCK',
};
const light: DeviceAction = {
  property: 'state',
  type: 'binary',
  valueOn: 'ON',
  valueOff: 'OFF',
};

describe('commandRefusal', () => {
  it('refuses whoever may not control devices, before reading the actions', () => {
    const actions = jest.fn(() => [light]);
    expect(
      commandRefusal({
        mayControl: false,
        mayCritical: true,
        actions,
        command: { state: 'ON' },
      }),
    ).toEqual({ reason: 'NO_CONTROL' });
    expect(actions).not.toHaveBeenCalled();
  });

  it('fails closed on a device whose actions are not known', () => {
    expect(
      commandRefusal({
        mayControl: true,
        mayCritical: false,
        actions: () => [],
        command: { state: 'ON' },
      }),
    ).toEqual({ reason: 'UNKNOWN_ACTIONS' });
  });

  it('refuses every key of a command to a lock', () => {
    expect(
      commandRefusal({
        mayControl: true,
        mayCritical: false,
        actions: () => [lock],
        command: { state: 'UNLOCK', pin_code: '1234' },
      }),
    ).toEqual({ reason: 'CRITICAL', keys: ['state', 'pin_code'] });
  });

  it('lets a normal command through', () => {
    expect(
      commandRefusal({
        mayControl: true,
        mayCritical: false,
        actions: () => [light],
        command: { state: 'OFF' },
      }),
    ).toBeNull();
  });

  it('lets whoever may run critical actions through, without reading the actions', () => {
    const actions = jest.fn((): DeviceAction[] => []);
    expect(
      commandRefusal({
        mayControl: true,
        mayCritical: true,
        actions,
        command: { state: 'UNLOCK' },
      }),
    ).toBeNull();
    expect(actions).not.toHaveBeenCalled();
  });
});
