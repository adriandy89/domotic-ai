import { commandErrorType } from './alexa-response';

describe('commandErrorType', () => {
  it.each([
    ['RATE_LIMITED', false, 'RATE_LIMIT_EXCEEDED'],
    // A GUEST, or a USER on a lock or siren: Alexa tells the user why.
    ['FORBIDDEN_ROLE', false, 'INSUFFICIENT_PERMISSIONS'],
    [undefined, true, 'INVALID_VALUE'],
    ['DEVICE_NOT_FOUND', false, 'ENDPOINT_UNREACHABLE'],
    [undefined, false, 'ENDPOINT_UNREACHABLE'],
  ])('maps %p (validation errors: %p) to %s', (code, invalid, type) => {
    expect(commandErrorType(code, invalid)).toBe(type);
  });
});
