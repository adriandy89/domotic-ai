/**
 * Topics of the display hub, all on the LOCAL broker under
 * `home/id/{home}/edge/display/`. None of them match the mosquitto bridge's
 * `in`/`out` patterns, so they never reach the platform (see topics.spec.ts,
 * which reads the real bridge config).
 *
 *   {displayId}/cmd                 display → hub   {requestId, protocol, uniqueId, command}
 *   {displayId}/res/{requestId}                 hub → display   {requestId, ok, code?}
 *   state/{protocol}/{uniqueId}     hub → displays  {data, online, updatedAt}   (retained)
 *   hub/status                      hub, retained   {status:'online', version} / LWT {status:'offline'}
 */

/** Bumped when the hub's messages change shape. */
export const HUB_PROTOCOL_VERSION = 1;

export const HUB_ONLINE = JSON.stringify({
  status: 'online',
  version: HUB_PROTOCOL_VERSION,
});
/** The LWT, and what a clean shutdown publishes. */
export const HUB_OFFLINE = JSON.stringify({ status: 'offline' });

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (s: unknown): s is string =>
  typeof s === 'string' && UUID.test(s);

/** A topic level that is safe to publish on: no wildcards, NUL or empty. */
export const isTopicSafe = (s: string): boolean =>
  s.length > 0 && !/[+#\u0000]/.test(s);

export class HubTopics {
  readonly base: string;
  readonly status: string;

  constructor(readonly homeUniqueId: string) {
    this.base = `home/id/${homeUniqueId}/edge/display`;
    this.status = `${this.base}/hub/status`;
  }

  cmd(displayId: string): string {
    return `${this.base}/${displayId}/cmd`;
  }

  /** Per display: under the ACL, one display reads only its own answers. */
  res(displayId: string, requestId: string): string {
    return `${this.base}/${displayId}/res/${requestId}`;
  }

  /** null when the ids cannot be a topic (wildcards, NUL, empty). */
  state(protocol: string, uniqueId: string): string | null {
    if (!isTopicSafe(protocol) || protocol.includes('/')) return null;
    if (!isTopicSafe(uniqueId)) return null;
    return `${this.base}/state/${protocol}/${uniqueId}`;
  }

  /** The display id of a command topic, or null for any other topic. */
  cmdDisplayId(topic: string): string | null {
    const prefix = `${this.base}/`;
    if (!topic.startsWith(prefix) || !topic.endsWith('/cmd')) return null;
    const id = topic.slice(prefix.length, -'/cmd'.length);
    return isUuid(id) ? id : null;
  }
}
