/**
 * What the design assistant streams back, chunk by chunk (NATS
 * `ai.layout.run` → API → the browser as server-sent events). `ops` are
 * LayoutOps (libs/home-layout), already applied to the turn's draft in
 * order; the browser applies them again on its copy.
 */
export type AssistantChunk =
  | { type: 'step'; id: string; label: string }
  | { type: 'ops'; stepId: string; ops: unknown[] }
  | { type: 'text'; delta: string }
  | { type: 'error'; code: string; message: string }
  | {
      type: 'done';
      usage: { promptTokens: number; completionTokens: number };
    };

/**
 * Sent by ai-service every few seconds while a turn runs, so the API's idle
 * timeout does not fire while the model thinks. Never sent to the browser.
 */
export interface AssistantKeepalive {
  type: 'keepalive';
}

/** What `ai.layout.run` replies with: chunks, and keepalives in between. */
export type AssistantStreamItem = AssistantChunk | AssistantKeepalive;

/** The chunk types the browser receives. */
export const ASSISTANT_CHUNK_TYPES = [
  'step',
  'ops',
  'text',
  'error',
  'done',
] as const;

/** A request for one assistant turn, as ai-service receives it. */
export interface LayoutAssistantRun {
  requestId: string;
  userId: string;
  homeId: string;
  message: string;
  draft: unknown;
  selection: string[];
  levelId?: string;
  locale?: string;
  /** Device id → kind hint from the editor (unknown kinds are `other`). */
  deviceKinds: Record<string, string>;
  /**
   * The attached image waits in Redis under this key (always
   * `layoutImageKey(requestId)`), read once: never sent over NATS.
   */
  imageKey?: string;
}

/** Where the API keeps a turn's image for ai-service, read once. */
export const layoutImageKey = (requestId: string) =>
  `ai:layout:image:${requestId}`;
/**
 * How long an image waits for its turn (s). ai-service reads it as the turn
 * starts and the API drops it when the turn ends: this only bounds a crash.
 */
export const LAYOUT_IMAGE_TTL_S = 120;

/** Error codes of the assistant (chunk `error.code` and HTTP bodies). */
export const ASSISTANT_ERRORS = {
  disabled: 'AI_DISABLED',
  dailyLimit: 'AI_LAYOUT_DAILY_LIMIT',
  forbidden: 'FORBIDDEN',
  notFound: 'NOT_FOUND',
  invalid: 'INVALID_LAYOUT',
  failed: 'ASSISTANT_FAILED',
  timeout: 'ASSISTANT_TIMEOUT',
  /** The image was not there any more (expired, or already read). */
  imageExpired: 'IMAGE_EXPIRED',
  /** The model could not read the image (it may not take images). */
  imageUnreadable: 'IMAGE_UNREADABLE',
} as const;

/**
 * Design-assistant threads are `layout:<homeId>:<userId>`. Mastra ties a
 * thread to the first user who writes to it, so the home chat must never
 * open one of these: that would lock their owner out.
 */
export const LAYOUT_THREAD_PREFIX = 'layout:';

export const isLayoutThreadId = (id: string): boolean =>
  id.slice(0, LAYOUT_THREAD_PREFIX.length).toLowerCase() ===
  LAYOUT_THREAD_PREFIX;
