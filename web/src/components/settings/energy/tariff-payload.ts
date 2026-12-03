import type {
  TariffMode,
  TouPeriod,
  UpdateHomeTariffPayload,
} from '../../../store/usePricingStore';

/** The tariff form as typed by the user (inputs hold strings). */
export interface TariffForm {
  mode: TariffMode;
  kwhPrice: string;
  currency: string;
  timezone: string;
  defaultPrice: string;
  periods: TouPeriod[];
  provider: string;
  zone: string;
}

/**
 * Turn the form into the API payload. Only the fields of the chosen mode are
 * sent. A dynamic tariff never sends a currency: market prices are in EUR and
 * the API sets the home's currency to EUR when none is given (the form hides
 * the currency field in that mode, so whatever it holds is stale).
 */
export function buildTariffPayload(form: TariffForm): UpdateHomeTariffPayload {
  const payload: UpdateHomeTariffPayload = {
    mode: form.mode,
    kwh_price: Number(form.kwhPrice) || 0,
  };
  if (form.mode !== 'dynamic' && form.currency) {
    payload.currency = form.currency;
  }
  if (form.mode === 'tou') {
    payload.timezone = form.timezone;
    payload.periods = form.periods;
    if (form.defaultPrice !== '') {
      payload.default_price = Number(form.defaultPrice);
    }
  }
  if (form.mode === 'dynamic') {
    payload.provider = form.provider;
    payload.zone = form.zone;
  }
  return payload;
}
