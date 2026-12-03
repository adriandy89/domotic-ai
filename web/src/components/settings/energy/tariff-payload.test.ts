import { describe, expect, it } from 'vitest';
import { buildTariffPayload, type TariffForm } from './tariff-payload';

const base: TariffForm = {
  mode: 'fixed',
  kwhPrice: '0.15',
  currency: 'USD',
  timezone: 'Europe/Madrid',
  defaultPrice: '',
  periods: [],
  provider: 'esios',
  zone: 'PCB',
};

describe('buildTariffPayload', () => {
  it('sends the typed currency for a fixed tariff', () => {
    expect(buildTariffPayload(base)).toEqual({
      mode: 'fixed',
      kwh_price: 0.15,
      currency: 'USD',
    });
  });

  it('never sends a currency for a dynamic tariff (market prices are EUR)', () => {
    const payload = buildTariffPayload({ ...base, mode: 'dynamic' });
    expect(payload).toEqual({
      mode: 'dynamic',
      kwh_price: 0.15,
      provider: 'esios',
      zone: 'PCB',
    });
    expect('currency' in payload).toBe(false);
  });

  it('sends TOU fields and the default price only when set', () => {
    const periods = [
      { label: 'P1', days: [1], start: '10:00', end: '14:00', price: 0.2 },
    ];
    expect(
      buildTariffPayload({ ...base, mode: 'tou', periods, currency: 'EUR' }),
    ).toEqual({
      mode: 'tou',
      kwh_price: 0.15,
      currency: 'EUR',
      timezone: 'Europe/Madrid',
      periods,
    });
    expect(
      buildTariffPayload({ ...base, mode: 'tou', periods, defaultPrice: '0.1' })
        .default_price,
    ).toBe(0.1);
  });

  it('omits an empty currency and treats a bad price as 0', () => {
    expect(
      buildTariffPayload({ ...base, currency: '', kwhPrice: 'abc' }),
    ).toEqual({ mode: 'fixed', kwh_price: 0 });
  });
});
