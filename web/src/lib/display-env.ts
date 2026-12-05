/**
 * The `display.env` of a home display (stack-client/display), as shown once
 * when its token is created: the platform URL, the token, the language, and
 * the optional settings commented out (spec 2026-12-05-home-display §4).
 * Pure: no i18n, the language comes in.
 */

const LANGUAGES = ['en', 'es', 'fr'] as const;

/** The platform URL the display calls (`…/api/v1` is appended by the app). */
export function displayApiOrigin(apiBase: string, origin: string): string {
  const url = new URL(apiBase, origin);
  const path = url.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/, '');
  return `${url.origin}${path}`;
}

export function buildDisplayEnv(input: {
  apiBase: string;
  origin: string;
  token: string;
  language: string;
}): string {
  const base = input.language.toLowerCase().split('-')[0];
  const lang = (LANGUAGES as readonly string[]).includes(base) ? base : 'en';
  return [
    '# /etc/domotic-display/display.env (chmod 600)',
    `CENTRAL_API_URL=${displayApiOrigin(input.apiBase, input.origin)}`,
    `DISPLAY_TOKEN=${input.token}`,
    'CONNECTION=cloud',
    `DISPLAY_LANG=${lang}`,
    '',
    '# Optional',
    '# DISPLAY_PIN=1234            # asked before locks and alarms',
    '# SCREEN_IDLE_MINUTES=5       # turn the screen off after inactivity',
    '# SCREEN_OFF=crtc             # or "black" if the panel shows "No signal"',
    '# KMS_MODE=1024x600           # force a screen mode',
    '',
    '# Local hub (edge) mode, coming later:',
    '# CONNECTION=auto',
    '# HUB_HOST=127.0.0.1',
    '# HUB_PORT=1883',
    '',
  ].join('\n');
}
