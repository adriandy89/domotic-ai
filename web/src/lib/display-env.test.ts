import { describe, expect, it } from 'vitest';
import {
  buildDisplayEnv,
  buildHubSetup,
  displayApiOrigin,
  displayMqttUser,
  isHubHost,
  randomHubPassword,
} from './display-env';

describe('displayApiOrigin', () => {
  it('drops the API prefix', () => {
    expect(
      displayApiOrigin(
        'https://api.example.com/api/v1',
        'https://app.example.com',
      ),
    ).toBe('https://api.example.com');
    expect(
      displayApiOrigin('https://api.example.com/api/v1/', 'https://x'),
    ).toBe('https://api.example.com');
  });

  it('makes a relative API base absolute on the page origin', () => {
    expect(displayApiOrigin('/api/v1', 'https://app.example.com')).toBe(
      'https://app.example.com',
    );
  });

  it('keeps a path the API is mounted under', () => {
    expect(
      displayApiOrigin('https://example.com/domotic/api/v1', 'https://x'),
    ).toBe('https://example.com/domotic');
  });
});

describe('buildDisplayEnv', () => {
  const env = buildDisplayEnv({
    apiBase: 'https://api.example.com/api/v1',
    origin: 'https://app.example.com',
    token: 'dsp_abc',
    language: 'es',
  });

  it('carries the API, the token and the language', () => {
    const lines = env.split('\n');
    expect(lines).toContain('CENTRAL_API_URL=https://api.example.com');
    expect(lines).toContain('DISPLAY_TOKEN=dsp_abc');
    expect(lines).toContain('DISPLAY_LANG=es');
  });

  it('is cloud only without a hub', () => {
    const lines = env.split('\n');
    expect(lines).toContain('CONNECTION=cloud');
    expect(lines.filter((l) => l.includes('HUB_'))).toEqual([]);
  });

  it('uses the home hub while it is up when one is given', () => {
    const lines = buildDisplayEnv({
      apiBase: 'https://api.example.com/api/v1',
      origin: 'https://app.example.com',
      token: 'dsp_abc',
      language: 'es',
      hub: { host: '192.168.1.47', user: 'display-0b6f6c1e', password: 'pw' },
    }).split('\n');
    expect(lines).toContain('CONNECTION=auto');
    expect(lines).not.toContain('CONNECTION=cloud');
    expect(lines).toEqual(
      expect.arrayContaining([
        'HUB_HOST=192.168.1.47',
        'HUB_PORT=1883',
        'HUB_MQTT_USER=display-0b6f6c1e',
        'HUB_MQTT_PASS=pw',
      ]),
    );
  });

  it('falls back to English for a language the display does not speak', () => {
    const de = buildDisplayEnv({
      apiBase: 'https://api.example.com/api/v1',
      origin: 'https://app.example.com',
      token: 'dsp_abc',
      language: 'de-DE',
    });
    expect(de.split('\n')).toContain('DISPLAY_LANG=en');
    const esES = buildDisplayEnv({
      apiBase: 'https://api.example.com/api/v1',
      origin: 'https://app.example.com',
      token: 'dsp_abc',
      language: 'es-ES',
    });
    expect(esES.split('\n')).toContain('DISPLAY_LANG=es');
  });
});

describe('hub setup', () => {
  const displayId = '0B6F6C1E-3d4a-4c2e-9a51-6f3f0d3c8e11';
  const home = '7f9c1e2a-0000-4000-8000-00000000abcd';

  it('names the display user from its id', () => {
    expect(displayMqttUser(displayId)).toBe('display-0b6f6c1e');
  });

  it('makes long, unbiased, shell-safe passwords', () => {
    const p = randomHubPassword();
    expect(p).toMatch(/^[A-Za-z2-9]{24}$/);
    expect(randomHubPassword()).not.toBe(p);
    // Bytes past the last whole alphabet are never used.
    let calls = 0;
    const mostlyHigh = randomHubPassword((b) => {
      calls++;
      return b.fill(calls < 3 ? 250 : 0);
    });
    expect(mostlyHigh).toBe('A'.repeat(24));
  });

  it('accepts host names and IPs only', () => {
    for (const ok of [
      '127.0.0.1',
      '192.168.1.47',
      'hub.local',
      'pi-hub',
      '[::1]',
    ]) {
      expect(isHubHost(ok)).toBe(true);
    }
    for (const bad of [
      '',
      'http://hub',
      'hub:1883',
      'a b',
      '-x',
      'hub\nX=1',
      '[zz]',
    ]) {
      expect(isHubHost(bad)).toBe(false);
    }
  });

  it('lets the display read only the hub topics and its own answers, and write only its own commands', () => {
    const text = buildHubSetup({
      homeUniqueId: home,
      displayId,
      displayName: 'Kitchen\nuser evil',
      user: 'display-0b6f6c1e',
    });
    const lines = text.split('\n');
    const start = lines.indexOf('user display-0b6f6c1e');
    expect(lines.slice(start, start + 6)).toEqual([
      'user display-0b6f6c1e',
      `topic read home/id/${home}/edge/display/state/#`,
      `topic read home/id/${home}/edge/display/hub/status`,
      `topic read home/id/${home}/edge/display/${displayId}/res/#`,
      `topic write home/id/${home}/edge/display/${displayId}/cmd`,
      '',
    ]);
    // The other local users keep what they have (acl_file checks everyone).
    expect(lines).toEqual(
      expect.arrayContaining([
        'user edge-rules',
        `user ${home}`,
        `topic readwrite home/id/${home}/#`,
        'DISPLAY_HUB_ENABLED=true',
        'acl_file /mosquitto/config/acl',
      ]),
    );
    // A name cannot add an ACL line.
    expect(lines).not.toContain('user evil');
  });

  it('puts the ACL in place before the user exists, and keeps the password off the command line', () => {
    const text = buildHubSetup({
      homeUniqueId: home,
      displayId,
      displayName: 'Kitchen',
      user: 'display-0b6f6c1e',
    });
    const lines = text.split('\n');
    const at = (line: string) => lines.findIndex((l) => l.includes(line));
    const passwd = at('mosquitto_passwd /m/passwords display-0b6f6c1e');
    expect(passwd).toBeGreaterThan(-1);
    expect(at('user display-0b6f6c1e')).toBeLessThan(passwd);
    expect(at('acl_file /mosquitto/config/acl')).toBeLessThan(passwd);
    expect(at('docker compose up')).toBeGreaterThan(passwd);
    // Interactive: the password is typed, never in the shell history.
    expect(lines[passwd - 1]).toContain('docker run --rm -it ');
    expect(text).not.toMatch(/mosquitto_passwd (-b|-c)/);
    // The broker's own user (uid 1883) reads both files on a restart or a HUP,
    // and no one else can: mosquitto 2 warns, and later refuses, world-readable ones.
    const perms = at('chmod 600 mosquitto/passwords mosquitto/acl');
    expect(at('chown 1883:1883 mosquitto/passwords mosquitto/acl')).toBe(perms);
    expect(perms).toBeGreaterThan(passwd);
    expect(perms).toBeLessThan(at('docker compose up'));
    expect(text).not.toContain('chmod 644');
    // An ACL file takes no trailing comments: every comment has its own line.
    for (const line of lines) {
      if (/^(user|topic) /.test(line)) expect(line).not.toContain(' #');
    }
  });
});
