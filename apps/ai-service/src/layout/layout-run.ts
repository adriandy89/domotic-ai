import { polygonArea, type HomeLayoutDoc } from '@app/home-layout';
import {
  ASSISTANT_DEVICE_KINDS_MAX,
  ASSISTANT_ERRORS,
  ASSISTANT_LOCALES,
  layoutImageKey,
  type AssistantChunk,
  type LayoutAssistantRun,
} from '@app/models';

const LAYOUT_ID = /^[a-z0-9_-]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How long one turn of the assistant may run, at most. */
export const LAYOUT_TURN_MS = 5 * 60_000;
/** Model calls (tool rounds) in one turn. */
export const LAYOUT_MAX_STEPS = 30;

/** How often a running turn says it is alive (the API waits 90 s idle). */
export const LAYOUT_KEEPALIVE_MS = 20_000;

export type AssistantErrorCode =
  (typeof ASSISTANT_ERRORS)[keyof typeof ASSISTANT_ERRORS];

/** A turn that ends with an error the user is told about. */
export class AssistantError extends Error {
  constructor(
    readonly code: AssistantErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AssistantError';
  }
}

const text = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max;

/**
 * A run request as it comes over NATS, checked again here (the API checked
 * it too): anything malformed is refused, never patched up.
 */
export function parseRun(raw: unknown): LayoutAssistantRun | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!text(r.requestId, 64) || !text(r.userId, 64) || !text(r.homeId, 64)) {
    return null;
  }
  if (!text(r.message, 2000)) return null;
  if (!r.draft || typeof r.draft !== 'object' || Array.isArray(r.draft)) {
    return null;
  }
  const selection: unknown = r.selection ?? [];
  if (
    !Array.isArray(selection) ||
    selection.length > 50 ||
    !selection.every((s) => typeof s === 'string' && LAYOUT_ID.test(s))
  ) {
    return null;
  }
  if (
    r.levelId !== undefined &&
    !(typeof r.levelId === 'string' && LAYOUT_ID.test(r.levelId))
  ) {
    return null;
  }
  if (
    r.locale !== undefined &&
    !(ASSISTANT_LOCALES as readonly unknown[]).includes(r.locale)
  ) {
    return null;
  }
  const kinds: unknown = r.deviceKinds ?? {};
  if (!kinds || typeof kinds !== 'object' || Array.isArray(kinds)) return null;
  const entries = Object.entries(kinds as Record<string, unknown>);
  if (
    entries.length > ASSISTANT_DEVICE_KINDS_MAX ||
    !entries.every(([id, kind]) => UUID.test(id) && typeof kind === 'string')
  ) {
    return null;
  }
  // Only the key of this run's own image: never any other Redis key.
  if (r.imageKey !== undefined && r.imageKey !== layoutImageKey(r.requestId)) {
    return null;
  }
  return {
    requestId: r.requestId,
    userId: r.userId,
    homeId: r.homeId,
    message: r.message,
    draft: r.draft,
    selection: selection as string[],
    ...(r.levelId !== undefined ? { levelId: r.levelId } : {}),
    ...(r.locale !== undefined ? { locale: r.locale as string } : {}),
    deviceKinds: Object.fromEntries(entries) as Record<string, string>,
    ...(r.imageKey !== undefined ? { imageKey: r.imageKey } : {}),
  };
}

const LANGUAGES: Record<string, string> = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
};

const label = (name: string) =>
  `"${name.replace(/["\n\r]/g, ' ').slice(0, 40)}"`;

/**
 * What the model should know about this message besides its words: the
 * language of the UI, the level on screen and what is selected (so "this"
 * and "here" mean something). Ids that are not in the draft are left out.
 */
export function turnContext(
  doc: HomeLayoutDoc,
  run: Pick<LayoutAssistantRun, 'selection' | 'levelId' | 'locale'>,
  now: Date = new Date(),
): string {
  const lines = [`Today is ${now.toISOString().slice(0, 10)}.`];
  if (run.locale && LANGUAGES[run.locale]) {
    lines.push(
      `The user's interface is in ${LANGUAGES[run.locale]}: reply and name new rooms in it.`,
    );
  }
  const level = doc.levels.find((l) => l.id === run.levelId);
  if (level) lines.push(`Level on screen: ${level.id} ${label(level.name)}.`);
  const selected = run.selection.flatMap((id) => {
    const room = doc.rooms.find((r) => r.id === id);
    if (room) {
      return [
        `${id} (room ${label(room.name)}, ${Math.round(polygonArea(room.polygon))} m²)`,
      ];
    }
    const item = doc.items.find((i) => i.id === id);
    if (item) return [`${id} (${item.catalogId})`];
    if (doc.walls.some((w) => w.id === id)) return [`${id} (wall)`];
    if (doc.walls.some((w) => w.openings.some((o) => o.id === id))) {
      return [`${id} (door or window)`];
    }
    if (doc.devices.some((d) => d.deviceId === id)) return [`${id} (device)`];
    return [];
  });
  if (selected.length) {
    lines.push(
      `Selected in the editor ("this", "here"): ${selected.join(', ')}.`,
    );
  }
  return lines.join('\n');
}

/** The chunk that tells the user why a turn ended early. */
export function errorChunk(error: unknown): AssistantChunk {
  if (error instanceof AssistantError) {
    return { type: 'error', code: error.code, message: error.message };
  }
  return {
    type: 'error',
    code: ASSISTANT_ERRORS.failed,
    message: 'The assistant could not finish',
  };
}
