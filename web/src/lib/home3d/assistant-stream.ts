import type { LayoutOp } from '../../vendor/home-layout';
import { api } from '../api';
import type { AttachedImage } from './image-attach';

/**
 * What the design assistant streams back (apps/ai-service → API → here as
 * server-sent events on the POST response): each change as a `step` then
 * its `ops`, its words as `text`, and one `done` or `error` at the end.
 */
export type AssistantChunk =
  | { type: 'step'; id: string; label: string }
  | { type: 'ops'; stepId: string; ops: LayoutOp[] }
  | { type: 'text'; delta: string }
  | { type: 'error'; code: string; message: string }
  | {
      type: 'done';
      usage: { promptTokens: number; completionTokens: number };
    };

/** The request body (LayoutAssistantDto). */
export interface AssistantRequest {
  message: string;
  draft: unknown;
  baseVersion: number;
  selection: string[];
  levelId?: string;
  locale?: 'en' | 'es' | 'fr';
  /** Device id → kind (light, switch…), as the editor reads it. */
  deviceKinds: Record<string, string>;
  /** A photo or sketch of a plan to start from. */
  image?: AttachedImage;
}

/** Why a message to the assistant got no answer, as the UI tells it. */
export type AssistantErrorKind =
  | 'limit'
  | 'rateLimited'
  | 'disabled'
  | 'forbidden'
  | 'notFound'
  | 'invalid'
  | 'timeout'
  | 'imageExpired'
  | 'imageUnreadable'
  | 'failed'
  | 'network'
  | 'cancelled';

const str = (v: unknown): v is string => typeof v === 'string';

/** A chunk this client knows, with the fields it needs; else null. */
function asChunk(v: unknown): AssistantChunk | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as Record<string, unknown>;
  switch (c.type) {
    case 'step':
      return str(c.id) && str(c.label)
        ? { type: 'step', id: c.id, label: c.label }
        : null;
    case 'ops':
      return str(c.stepId) && Array.isArray(c.ops)
        ? { type: 'ops', stepId: c.stepId, ops: c.ops as LayoutOp[] }
        : null;
    case 'text':
      return str(c.delta) ? { type: 'text', delta: c.delta } : null;
    case 'error':
      return str(c.code)
        ? {
            type: 'error',
            code: c.code,
            message: str(c.message) ? c.message : '',
          }
        : null;
    case 'done': {
      const u = (c.usage ?? {}) as Record<string, unknown>;
      const n = (x: unknown) => (typeof x === 'number' ? x : 0);
      return {
        type: 'done',
        usage: {
          promptTokens: n(u.promptTokens),
          completionTokens: n(u.completionTokens),
        },
      };
    }
    default:
      return null;
  }
}

/**
 * The complete events in `buffer` (blank-line separated, `data:` lines
 * joined), as known chunks, and what is left for the next read. Comments
 * (`: ping`), broken JSON and unknown chunks are skipped.
 */
export function parseSse(buffer: string): {
  chunks: AssistantChunk[];
  rest: string;
} {
  const text = buffer.replace(/\r\n/g, '\n');
  const blocks = text.split('\n\n');
  const rest = blocks.pop() ?? '';
  const chunks: AssistantChunk[] = [];
  for (const block of blocks) {
    const data = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data) continue;
    try {
      const chunk = asChunk(JSON.parse(data));
      if (chunk) chunks.push(chunk);
    } catch {
      // Not JSON: not ours.
    }
  }
  return { chunks, rest };
}

/** The kind of a stream `error` chunk's code. */
export function assistantErrorKind(code: string): AssistantErrorKind {
  switch (code) {
    case 'AI_DISABLED':
      return 'disabled';
    case 'AI_LAYOUT_DAILY_LIMIT':
      return 'limit';
    case 'FORBIDDEN':
      return 'forbidden';
    case 'NOT_FOUND':
      return 'notFound';
    case 'INVALID_LAYOUT':
      return 'invalid';
    case 'ASSISTANT_TIMEOUT':
      return 'timeout';
    case 'IMAGE_EXPIRED':
      return 'imageExpired';
    case 'IMAGE_UNREADABLE':
      return 'imageUnreadable';
    default:
      return 'failed';
  }
}

async function httpError(res: Response): Promise<AssistantErrorKind> {
  let code: unknown;
  try {
    code = ((await res.json()) as { code?: unknown } | null)?.code;
  } catch {
    // No JSON body.
  }
  switch (res.status) {
    case 429:
      return code === 'AI_LAYOUT_DAILY_LIMIT' ? 'limit' : 'rateLimited';
    case 401:
      return 'forbidden';
    case 403:
      return code === 'AI_DISABLED' ? 'disabled' : 'forbidden';
    case 404:
      return 'notFound';
    case 400:
    case 413:
      return 'invalid';
    default:
      return 'network';
  }
}

const isAbort = (e: unknown) =>
  e instanceof DOMException
    ? e.name === 'AbortError'
    : e instanceof Error && e.name === 'AbortError';

/**
 * Sends one message to the home's design assistant and hands each chunk to
 * `onChunk` as it arrives. Resolves once the stream ends (the last chunk
 * is `done` or `error`), or with why there was no stream.
 */
export async function runAssistant({
  homeId,
  body,
  onChunk,
  signal,
  fetchImpl = fetch,
  baseUrl = api.defaults.baseURL ?? '/api/v1',
}: {
  homeId: string;
  body: AssistantRequest;
  onChunk: (chunk: AssistantChunk) => void;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}): Promise<{ ok: true } | { ok: false; error: { kind: AssistantErrorKind } }> {
  try {
    const res = await fetchImpl(
      `${baseUrl}/homes/${encodeURIComponent(homeId)}/layout/assistant`,
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(body),
        signal,
      },
    );
    if (!res.ok || !res.body) {
      return { ok: false, error: { kind: await httpError(res) } };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done
        ? decoder.decode()
        : decoder.decode(value, { stream: true });
      const { chunks, rest } = parseSse(done ? `${buffer}\n\n` : buffer);
      buffer = rest;
      for (const chunk of chunks) onChunk(chunk);
      if (done) break;
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: {
        kind: isAbort(error) || signal?.aborted ? 'cancelled' : 'network',
      },
    };
  }
}
