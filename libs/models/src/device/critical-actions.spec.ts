import {
  criticalCommandKeys,
  isCriticalAction,
  mayRunCriticalActions,
} from './critical-actions';

const lock = {
  property: 'state',
  type: 'binary',
  valueOn: 'LOCK',
  valueOff: 'UNLOCK',
};
const light = {
  property: 'state',
  type: 'binary',
  valueOn: 'ON',
  valueOff: 'OFF',
};
const siren = { property: 'warning', type: 'composite' };
const tuyaAlarm = {
  property: 'alarm',
  type: 'binary',
  valueOn: true,
  valueOff: false,
};
const brightness = { property: 'brightness', type: 'numeric' };

describe('critical actions', () => {
  it.each([
    ['a lock', lock],
    ['a zigbee siren', siren],
    ['a binary alarm', tuyaAlarm],
  ])('treats %s as critical', (_, action) => {
    expect(isCriticalAction(action)).toBe(true);
  });

  it.each([
    ['a light', light],
    ['a dimmer', brightness],
  ])('does not treat %s as critical', (_, action) => {
    expect(isCriticalAction(action)).toBe(false);
  });

  it('finds the command keys that reach a critical action', () => {
    expect(criticalCommandKeys({ state: 'UNLOCK' }, [lock])).toEqual(['state']);
    expect(
      criticalCommandKeys({ state: 'ON', brightness: 10 }, [light, brightness]),
    ).toEqual([]);
    expect(criticalCommandKeys({ unknown: 1 }, [light])).toEqual([]);
  });

  it.each([
    [
      'raw cluster write',
      { write: { cluster: 'closuresDoorLock', payload: {} } },
    ],
    ['raw read', { read: { cluster: 'closuresDoorLock', attributes: [] } }],
    ['an endpoint state', { state_left: 'UNLOCK' }],
    ['an empty endpoint suffix', { state_: 'UNLOCK' }],
    ['an effect', { effect: 'blink' }],
  ])(
    'treats %s on a lock or siren as critical (meta-controls bypass the action)',
    (_, command) => {
      expect(criticalCommandKeys(command, [lock])).toEqual(
        Object.keys(command),
      );
    },
  );

  it('keeps declared non-critical actions of a critical device open', () => {
    const battery = { property: 'auto_relock', type: 'binary' };
    expect(
      criticalCommandKeys({ auto_relock: true, state: 'LOCK' }, [
        lock,
        battery,
      ]),
    ).toEqual(['state']);
  });

  it('lets only MANAGER and ADMIN run them (fails closed)', () => {
    expect(mayRunCriticalActions('ADMIN')).toBe(true);
    expect(mayRunCriticalActions('MANAGER')).toBe(true);
    for (const role of ['USER', 'GUEST', undefined, null, '', 'admin']) {
      expect(mayRunCriticalActions(role)).toBe(false);
    }
  });
});
