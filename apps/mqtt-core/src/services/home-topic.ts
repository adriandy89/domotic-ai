import { deriveAvailability, deriveEntities, HaRawConfig } from '@app/models';

/**
 * Whether `topic` is a concrete topic inside the home's namespace
 * (`home/id/<home>/…`). mqtt-core publishes with an application credential
 * that may reach every home, so a topic taken from device data — an
 * HA-Discovery `command_topic` — must be confined to the device's own home:
 * otherwise one home's discovery config could command another home's lock.
 * Wildcards and NUL are refused (a PUBLISH with them is a protocol error that
 * drops the connection for every home).
 */
export function isHomeTopic(topic: unknown, homeUniqueId: string): boolean {
  if (typeof topic !== 'string' || !homeUniqueId) return false;
  const prefix = `home/id/${homeUniqueId}/`;
  return (
    topic.length > prefix.length &&
    topic.startsWith(prefix) &&
    !/[+#\u0000]/.test(topic)
  );
}

/**
 * The topics of an HA-Discovery config (state, command, brightness,
 * availability) that fall outside the home — empty when it may be stored.
 */
export function haTopicsOutsideHome(
  config: HaRawConfig | undefined,
  homeUniqueId: string,
): string[] {
  const topics: (string | undefined)[] = [];
  for (const e of deriveEntities(config)) {
    topics.push(
      e.stateTopic,
      e.commandTopic,
      e.brightnessCommandTopic,
      e.brightnessStateTopic,
    );
  }
  topics.push(deriveAvailability(config)?.topic);
  return topics.filter(
    (t): t is string => t !== undefined && !isHomeTopic(t, homeUniqueId),
  );
}
