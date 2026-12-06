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

/** The display's own user on the hub's broker (`display-<first 8 of its id>`). */
export function displayMqttUser(displayId: string): string {
  return `display-${displayId.replace(/-/g, '').slice(0, 8).toLowerCase()}`;
}

/** A password for the display's broker user: 24 url-safe characters. */
export function randomHubPassword(
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (b) =>
    crypto.getRandomValues(b),
): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  // Bytes past the last whole run of the alphabet are dropped, so every
  // character is as likely.
  const limit = 256 - (256 % alphabet.length);
  let out = '';
  while (out.length < 24) {
    for (const b of random(new Uint8Array(32))) {
      if (b < limit && out.length < 24) out += alphabet[b % alphabet.length];
    }
  }
  return out;
}

/** A host the display can be given: a name or an IP (no scheme, no port). */
export function isHubHost(host: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(host) ||
    /^\[[0-9A-Fa-f:]+\]$/.test(host)
  );
}

export interface DisplayHub {
  host: string;
  user: string;
  password: string;
}

export function buildDisplayEnv(input: {
  apiBase: string;
  origin: string;
  token: string;
  language: string;
  /** Through the home's hub when it is up (`CONNECTION=auto`). */
  hub?: DisplayHub;
}): string {
  const base = input.language.toLowerCase().split('-')[0];
  const lang = (LANGUAGES as readonly string[]).includes(base) ? base : 'en';
  const hub = input.hub
    ? [
        '',
        '# The home hub (edge, LAN): used while it is up, else the platform',
        `HUB_HOST=${input.hub.host}`,
        'HUB_PORT=1883',
        `HUB_MQTT_USER=${input.hub.user}`,
        `HUB_MQTT_PASS=${input.hub.password}`,
      ]
    : [];
  return [
    '# /etc/domotic-display/display.env (chmod 600)',
    `CENTRAL_API_URL=${displayApiOrigin(input.apiBase, input.origin)}`,
    `DISPLAY_TOKEN=${input.token}`,
    input.hub ? 'CONNECTION=auto' : 'CONNECTION=cloud',
    `DISPLAY_LANG=${lang}`,
    ...hub,
    '',
    '# Optional',
    '# DISPLAY_PIN=1234            # asked before locks and alarms',
    '# SCREEN_IDLE_MINUTES=5       # turn the screen off after inactivity',
    '# SCREEN_OFF=crtc             # or "black" if the panel shows "No signal"',
    '# KMS_MODE=1024x600           # force a screen mode',
    '',
  ].join('\n');
}

/**
 * What to do on the hub (the Pi running stack-client/edge) so a display may
 * use it: the ACL first, then the display's broker user, then a restart. With
 * an `acl_file`, mosquitto checks EVERY user, so it also lists the engine and
 * the home's own user (zigbee2mqtt, lan-bridge) with what they have today.
 * The display reads only the hub's state, its heartbeat and its own answers,
 * and writes only its own command topic; the hub checks its permissions again
 * on each command, and the display stops using a hub whose ACL is off.
 * The password never appears here: mosquitto_passwd asks for it, so it stays
 * out of the shell history.
 */
export function buildHubSetup(input: {
  homeUniqueId: string;
  displayId: string;
  displayName: string;
  user: string;
  /** The engine's local user (EDGE_MQTT_USER). */
  engineUser?: string;
}): string {
  const home = `home/id/${input.homeUniqueId}`;
  const hub = `${home}/edge/display`;
  const engine = input.engineUser ?? 'edge-rules';
  const name = input.displayName.replace(/[\r\n]+/g, ' ');
  return [
    '# In stack-client/edge on the hub. First edit these files:',
    '',
    '# 1. mosquitto/acl (one entry per local user: keep any other you have)',
    '# The engine: EDGE_MQTT_USER in .env (edge-rules by default)',
    `user ${engine}`,
    `topic readwrite ${home}/#`,
    '',
    '# The home (zigbee2mqtt, lan-bridge)',
    `user ${input.homeUniqueId}`,
    `topic readwrite ${home}/#`,
    '',
    `# Display: ${name}`,
    `user ${input.user}`,
    `topic read ${hub}/state/#`,
    `topic read ${hub}/hub/status`,
    `topic read ${hub}/${input.displayId}/res/#`,
    `topic write ${hub}/${input.displayId}/cmd`,
    '',
    '# 2. mosquitto/mosquitto.conf, under password_file:',
    'acl_file /mosquitto/config/acl',
    '#    docker-compose.yml, mosquitto volumes:',
    '#    - ./mosquitto/acl:/mosquitto/config/acl:ro',
    '',
    '# 3. .env',
    'DISPLAY_HUB_ENABLED=true',
    '',
    "# Then run these. 4. The display's user: when asked, paste HUB_MQTT_PASS",
    '#    from display.env (no -c: it adds to the file)',
    'docker run --rm -it -v "$PWD/mosquitto:/m" eclipse-mosquitto:2-openssl \\',
    `  mosquitto_passwd /m/passwords ${input.user}`,
    "#    Only the broker's user (uid 1883 in the image) may read them",
    'chown 1883:1883 mosquitto/passwords mosquitto/acl && chmod 600 mosquitto/passwords mosquitto/acl',
    '',
    '# 5. Apply',
    'docker compose up -d --force-recreate mosquitto edge-rules-engine',
    '',
  ].join('\n');
}
