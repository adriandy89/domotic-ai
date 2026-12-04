import { generateRandomPassword } from './passwords';

describe('generateRandomPassword', () => {
  it('makes 12–16 letters and digits with each class present', () => {
    for (let i = 0; i < 200; i++) {
      const p = generateRandomPassword();
      expect(p).toMatch(/^[a-zA-Z0-9]{12,16}$/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[0-9]/);
    }
  });

  it('does not use Math.random', () => {
    const spy = jest.spyOn(Math, 'random');
    generateRandomPassword();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
