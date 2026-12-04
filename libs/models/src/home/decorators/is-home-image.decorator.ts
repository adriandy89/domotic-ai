import { ValidateBy, ValidationOptions, buildMessage } from 'class-validator';

/** The API's limit for `home.image` (the column is VarChar(512)). */
export const MAX_HOME_IMAGE_LENGTH = 500;

/** The plans bundled with the web app (`web/public/homes/`). */
const BUNDLED_PLAN = /^\/homes\/home-\d{1,3}\.jpg$/;

/** Characters no plan URL needs and that could break out of markup. */
const UNSAFE_CHARS = /[\s"'<>\\`]/;

/**
 * A floor-plan image: a bundled plan (`/homes/home-N.jpg`) or an https URL
 * without credentials, at most 500 characters. Anything else is refused
 * (fail closed): `javascript:`/`data:` URLs, plain http, other app paths.
 */
export function isHomeImage(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > MAX_HOME_IMAGE_LENGTH) return false;
  if (BUNDLED_PLAN.test(value)) return true;
  if (UNSAFE_CHARS.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.hostname.length > 0 &&
    url.username === '' &&
    url.password === ''
  );
}

export function IsHomeImage(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isHomeImage',
      validator: {
        validate: (value: unknown) => isHomeImage(value),
        defaultMessage: buildMessage(
          (each) =>
            `${each}$property must be a bundled plan (/homes/home-N.jpg) or an https URL of at most ${MAX_HOME_IMAGE_LENGTH} characters`,
          options,
        ),
      },
    },
    options,
  );
}
