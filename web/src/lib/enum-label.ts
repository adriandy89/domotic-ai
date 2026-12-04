/**
 * Display text for raw device enum values (zigbee2mqtt / HA: "previous",
 * "fan_only"…). Known values are translated under `devices.enumValue.<value>`;
 * anything else is humanised so the UI never shows snake_case.
 *
 * Protocol enums are `(string | number)[]` and states can be booleans, so every
 * helper accepts any value and works on its string form (never throws).
 */

function asText(value: unknown): string {
  return value == null ? '' : String(value);
}

/** "fan_only" → "Fan only"; all-caps tokens (ON/OFF) are kept as they are. */
export function humanizeEnumValue(value: unknown): string {
  const text = asText(value);
  if (!text) return text;
  if (text === text.toUpperCase()) return text;
  const spaced = text.replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** i18n key for a value, or null when the value can't be a safe key segment. */
export function enumTranslationKey(value: unknown): string | null {
  const text = asText(value);
  return /^[a-z0-9_]+$/i.test(text)
    ? `devices.enumValue.${text.toLowerCase()}`
    : null;
}

type Translate = (key: string, options: { defaultValue: string }) => string;

export function enumValueLabel(t: Translate, value: unknown): string {
  const key = enumTranslationKey(value);
  const fallback = humanizeEnumValue(value);
  return key ? t(key, { defaultValue: fallback }) : fallback;
}
