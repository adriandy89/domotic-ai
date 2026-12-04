/** The API's limit for `home.image` (`IsHomeImage` in libs/models). */
export const MAX_PLAN_IMAGE_LENGTH = 500;

/** Characters no plan URL needs and that could break out of markup. */
const UNSAFE_CHARS = /[\s"'<>\\`]/;

/**
 * Whether a custom floor-plan URL is one the API accepts: https, without
 * credentials, at most 500 characters. The same rule as `isHomeImage` on the
 * server (which also accepts the bundled `/homes/home-N.jpg` plans).
 */
export function isCustomPlanUrl(value: string): boolean {
  if (value.length === 0 || value.length > MAX_PLAN_IMAGE_LENGTH) return false;
  if (UNSAFE_CHARS.test(value)) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.hostname.length > 0 &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
}
