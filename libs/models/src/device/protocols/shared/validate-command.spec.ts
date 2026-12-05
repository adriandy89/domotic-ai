import type { DeviceAction } from '../types';
import { validateCommand } from './validate-command';

const light: DeviceAction[] = [
  { property: 'state', type: 'binary', valueOn: 'ON', valueOff: 'OFF' },
];

describe('validateCommand', () => {
  it.each(['__proto__', 'hasOwnProperty', 'constructor', 'valueOf', 'toString'])(
    'refuses "%s" as an unknown property instead of throwing',
    (key) => {
      const command = JSON.parse(`{"${key}": 1}`) as Record<string, unknown>;
      const result = validateCommand(command, light);
      if (result.valid) throw new Error(`"${key}" was accepted`);
      expect(result.errors).toEqual([
        expect.objectContaining({ property: key, code: 'UNKNOWN_PROPERTY' }),
      ]);
    },
  );

  it('still accepts the meta-controls', () => {
    expect(validateCommand({ transition: 2, effect: 'blink' }, light).valid).toBe(
      true,
    );
  });
});
