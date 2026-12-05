import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HubTopics, isUuid } from './topics';

const HOME = '7f9c1e2a-0000-4000-8000-00000000abcd';
const DISPLAY = '0b6f6c1e-3d4a-4c2e-9a51-6f3f0d3c8e11';
const REQUEST = '5d0a6e1f-8b7c-4d2e-a1f3-9c8b7a6d5e4f';

/** MQTT topic filter matching (`+` one level, `#` the rest). */
function matches(filter: string, topic: string): boolean {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

/** `topic <pattern> in|out|both <qos>` lines of the real edge bridge config. */
function bridgePatterns(): string[] {
  const conf = readFileSync(
    join(__dirname, '../../../mosquitto/mosquitto.conf'),
    'utf8',
  );
  return conf
    .split('\n')
    .map((l) => l.trim().match(/^topic\s+(\S+)\s+(in|out|both)\b/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => m[1].replace('HOME_UNIQUE_ID', HOME));
}

/** The same lines as the dashboard generates them for a home. */
function templatePatterns(): string[] {
  const src = readFileSync(
    join(__dirname, '../../../../../web/src/lib/integration-templates.ts'),
    'utf8',
  );
  return [...src.matchAll(/`topic home\/id\/\$\{p\.uniqueId\}\/(\S+) (?:in|out|both) \d`/g)]
    .map((m) => `home/id/${HOME}/${m[1]}`);
}

describe('hub topics', () => {
  const t = new HubTopics(HOME);
  const hubTopics = [
    t.cmd(DISPLAY),
    t.res(DISPLAY, REQUEST),
    t.state('zigbee', 'living_lamp')!,
    t.state('zigbee', 'salon/lampara')!,
    t.state('zwave', 'node-7')!,
    t.status,
  ];

  it('reads the bridge patterns from the real config and the dashboard template', () => {
    const real = bridgePatterns();
    expect(real.length).toBeGreaterThanOrEqual(8);
    expect(real).toContain(`home/id/${HOME}/+/+`);
    expect(templatePatterns().sort()).toEqual([...real].sort());
  });

  it.each(bridgePatterns().map((p) => [p]))(
    'no hub topic crosses the bridge (%s)',
    (pattern) => {
      for (const topic of hubTopics) expect(matches(pattern, topic)).toBe(false);
    },
  );

  it('the ingest subscription already carries the commands (no second, duplicating one)', () => {
    expect(matches(`home/id/${HOME}/+/#`, t.cmd(DISPLAY))).toBe(true);
  });

  it("a display's answers are under its own id (the ACL lets it read only those)", () => {
    expect(matches(`${t.base}/${DISPLAY}/res/#`, t.res(DISPLAY, REQUEST))).toBe(true);
    const other = '9c1f6c1e-3d4a-4c2e-9a51-6f3f0d3c8e22';
    expect(matches(`${t.base}/${DISPLAY}/res/#`, t.res(other, REQUEST))).toBe(false);
  });

  it('a command topic names its display; nothing else does', () => {
    expect(t.cmdDisplayId(t.cmd(DISPLAY))).toBe(DISPLAY);
    for (const other of [
      t.res(DISPLAY, REQUEST),
      t.status,
      `${t.base}/not-a-uuid/cmd`,
      `${t.base}/${DISPLAY}/extra/cmd`,
      `home/id/other-home/edge/display/${DISPLAY}/cmd`,
      `${t.base}/${DISPLAY}/cmd/x`,
    ]) {
      expect(t.cmdDisplayId(other)).toBeNull();
    }
  });

  it('state topics refuse ids that are not a topic', () => {
    expect(t.state('zigbee', 'a+b')).toBeNull();
    expect(t.state('zigbee', 'a/#')).toBeNull();
    expect(t.state('zigbee', '')).toBeNull();
    expect(t.state('zig/bee', 'x')).toBeNull();
    expect(t.state('zigbee', 'a\u0000')).toBeNull();
  });

  it('knows a uuid', () => {
    expect(isUuid(DISPLAY)).toBe(true);
    expect(isUuid('set')).toBe(false);
    expect(isUuid(42)).toBe(false);
  });
});
