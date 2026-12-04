import { getAdapter } from '../registry';
import type { DeviceAction } from '../types';
import { isLockAction } from './lock';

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
  valueToggle: 'TOGGLE',
};

describe('locks and on/off', () => {
  it('knows a lock by its LOCK/UNLOCK pair, in any case', () => {
    expect(isLockAction(lock)).toBe(true);
    expect(isLockAction({ ...lock, valueOn: 'lock', valueOff: 'unlock' })).toBe(
      true,
    );
    expect(isLockAction(light)).toBe(false);
  });

  it.each(['zigbee', 'zwave'])(
    '%s never turns "off", "on" or "toggle" into a lock value',
    (protocol) => {
      const adapter = getAdapter(protocol);
      for (const value of ['off', 'OFF', 'on', 'toggle']) {
        const { command } = adapter.normalizeCommand({ state: value }, [lock]);
        // Left as said, so validation refuses it: "off" never unlocks.
        expect(command).toEqual({ state: value });
        expect(adapter.validateCommand(command, [lock]).valid).toBe(false);
      }
      // The lock's own words still pass.
      for (const value of ['LOCK', 'UNLOCK']) {
        const { command } = adapter.normalizeCommand({ state: value }, [lock]);
        expect(adapter.validateCommand(command, [lock]).valid).toBe(true);
      }
    },
  );

  it.each(['zigbee', 'zwave'])(
    '%s still maps on/off/toggle on anything else',
    (protocol) => {
      const adapter = getAdapter(protocol);
      expect(
        adapter.normalizeCommand({ state: 'off' }, [light]).command,
      ).toEqual({ state: 'OFF' });
      expect(
        adapter.normalizeCommand({ state: 'toggle' }, [light]).command,
      ).toEqual({ state: 'TOGGLE' });
    },
  );
});
