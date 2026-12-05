import { describe, expect, it } from 'vitest';
import { buildDisplayEnv, displayApiOrigin } from './display-env';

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

  it('starts in cloud mode, the hub settings commented out', () => {
    const lines = env.split('\n');
    expect(lines).toContain('CONNECTION=cloud');
    expect(lines.filter((l) => l.startsWith('HUB_'))).toEqual([]);
    expect(lines.some((l) => l.startsWith('# HUB_HOST='))).toBe(true);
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
