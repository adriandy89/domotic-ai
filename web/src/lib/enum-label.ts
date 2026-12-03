/**
 * Display text for raw device enum values (zigbee2mqtt / HA: "previous",
 * "fan_only"…). Known values are translated under `devices.enumValue.<value>`;
 * anything else is humanised so the UI never shows snake_case.
 */

/** "fan_only" → "Fan only"; all-caps tokens (ON/OFF) are kept as they are. */
export function humanizeEnumValue(value: string): string {
  if (!value) return value;
  if (value === value.toUpperCase()) return value;
  const spaced = value.replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** i18n key for a value, or null when the value can't be a safe key segment. */
export function enumTranslationKey(value: string): string | null {
  return /^[a-z0-9_]+$/i.test(value)
    ? `devices.enumValue.${value.toLowerCase()}`
    : null;
}

type Translate = (key: string, options: { defaultValue: string }) => string;

export function enumValueLabel(t: Translate, value: string): string {
  const key = enumTranslationKey(value);
  const fallback = humanizeEnumValue(value);
  return key ? t(key, { defaultValue: fallback }) : fallback;
}
