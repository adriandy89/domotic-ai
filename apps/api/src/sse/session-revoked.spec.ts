import { firstValueFrom, race, timer, map } from 'rxjs';
import { sessionRevoked$ } from './session-revoked';

const outcome = (stillAllowed: () => Promise<unknown>) =>
  firstValueFrom(
    race(
      sessionRevoked$(stillAllowed, 5).pipe(map(() => 'revoked')),
      timer(80).pipe(map(() => 'open')),
    ),
  );

describe('sessionRevoked$', () => {
  it('stays quiet while the user may keep the session', async () => {
    await expect(
      outcome(() => Promise.resolve({ role: 'USER' })),
    ).resolves.toBe('open');
  });

  it('fires once the user is disabled or deleted', async () => {
    let calls = 0;
    const check = jest.fn(() =>
      Promise.resolve(++calls < 3 ? { role: 'USER' } : null),
    );
    await expect(outcome(check)).resolves.toBe('revoked');
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('fails closed when the check itself fails', async () => {
    await expect(
      outcome(() => Promise.reject(new Error('db down'))),
    ).resolves.toBe('revoked');
  });
});
