import { describe, expect, it } from 'vitest';
import { saveErrorKind } from './save-error';

const axiosError = (status?: number, data?: unknown) => ({
  response: status === undefined ? undefined : { status, data },
});

describe('saveErrorKind', () => {
  it('reads a conflict and the version someone else saved', () => {
    expect(
      saveErrorKind(
        axiosError(409, { code: 'LAYOUT_CONFLICT', currentVersion: 7 }),
      ),
    ).toEqual({ kind: 'conflict', currentVersion: 7 });
  });

  it('keeps a conflict without a usable version', () => {
    expect(saveErrorKind(axiosError(409, { currentVersion: 'x' }))).toEqual({
      kind: 'conflict',
      currentVersion: null,
    });
  });

  it('tells invalid documents and missing rights apart', () => {
    expect(saveErrorKind(axiosError(400, { code: 'INVALID_LAYOUT' }))).toEqual({
      kind: 'invalid',
    });
    expect(saveErrorKind(axiosError(403))).toEqual({ kind: 'forbidden' });
  });

  it('reads which placed devices no longer belong to the home', () => {
    const id = '3f2b8c9e-1d4a-4b6f-9c2e-7a1b2c3d4e5f';
    expect(
      saveErrorKind(
        axiosError(400, { code: 'FOREIGN_DEVICE', deviceIds: [id, 'x', 7] }),
      ),
    ).toEqual({ kind: 'foreignDevices', deviceIds: [id] });
    // Without usable ids it is just an invalid document.
    expect(
      saveErrorKind(
        axiosError(400, { code: 'FOREIGN_DEVICE', deviceIds: 'x' }),
      ),
    ).toEqual({ kind: 'invalid' });
    expect(
      saveErrorKind(axiosError(400, { code: 'FOREIGN_DEVICE', deviceIds: [] })),
    ).toEqual({ kind: 'invalid' });
  });

  it('tells a rate limit apart (the API layer already told the user)', () => {
    expect(saveErrorKind(axiosError(429))).toEqual({ kind: 'rateLimited' });
  });

  it('treats everything else as a network problem', () => {
    expect(saveErrorKind(axiosError(500))).toEqual({ kind: 'network' });
    expect(saveErrorKind(axiosError())).toEqual({ kind: 'network' });
    expect(saveErrorKind(new Error('boom'))).toEqual({ kind: 'network' });
    expect(saveErrorKind(null)).toEqual({ kind: 'network' });
  });
});
