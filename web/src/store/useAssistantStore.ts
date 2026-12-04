import { create } from 'zustand';
import {
  acceptedOps,
  previewSteps,
  type AssistantStep,
} from '../lib/home3d/assistant-review';
import {
  assistantErrorKind,
  runAssistant,
  type AssistantChunk,
  type AssistantErrorKind,
  type AssistantRequest,
} from '../lib/home3d/assistant-stream';
import type { AttachedImage } from '../lib/home3d/image-attach';
import { applyOps } from '../vendor/home-layout';
import type { HomeLayoutDoc } from '../vendor/home-layout';
import { useDevicesStore } from './useDevicesStore';
import { useLayoutEditorStore } from './useLayoutEditorStore';

export type AssistantPhase = 'idle' | 'running' | 'review';

export interface AssistantMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  /** The plan image sent with it, as a data URL (kept in memory only). */
  image?: string;
}

/** The design assistant of one home's editor. */
export interface AssistantSession {
  messages: AssistantMessage[];
  phase: AssistantPhase;
  /** The draft the suggestion applies to (the editor's, when it started). */
  base: HomeLayoutDoc | null;
  /** Its changes, in order; each is applied whole or not at all. */
  steps: AssistantStep[];
  /** Steps the user left out of the suggestion. */
  excluded: string[];
  /** `base` with the included steps: what the scene shows. */
  preview: HomeLayoutDoc | null;
  /** Steps that no longer apply without one the user left out. */
  blocked: { stepId: string; needs: string[] }[];
  /** The step the assistant made last: where its "cursor" is. */
  lastStepId: string | null;
  /** Show the draft as it was (`before`) or with the suggestion. */
  compare: 'before' | 'after';
  /** `changed`: the draft changed under the suggestion (saved elsewhere). */
  error: AssistantErrorKind | 'changed' | null;
}

/** What "this" and "here" mean, and how the editor knows the devices. */
export type AssistantContext = Pick<
  AssistantRequest,
  'selection' | 'levelId' | 'locale' | 'deviceKinds'
>;

interface AssistantState {
  sessions: Record<string, AssistantSession | undefined>;
  /** Sends a message; during review it adjusts the suggestion. */
  send: (
    homeId: string,
    text: string,
    context: AssistantContext,
    image?: AttachedImage,
  ) => Promise<void>;
  /** Stops a run: what it did so far stays, to review. */
  cancel: (homeId: string) => void;
  toggleStep: (homeId: string, stepId: string) => void;
  /** Applies the included steps to the draft: one undo step. */
  accept: (homeId: string) => boolean;
  discard: (homeId: string) => void;
  setCompare: (homeId: string, compare: 'before' | 'after') => void;
  /** Forgets the conversation (the editor closed). */
  reset: (homeId: string) => void;
}

const empty = (): AssistantSession => ({
  messages: [],
  phase: 'idle',
  base: null,
  steps: [],
  excluded: [],
  preview: null,
  blocked: [],
  lastStepId: null,
  compare: 'after',
  error: null,
});

/** Runs in flight, by home: never in the state (not data to render). */
const runs = new Map<string, AbortController>();
let nextId = 1;
let turnCount = 0;

/**
 * The 3D editor's design assistant, per home. A message streams changes
 * into a suggestion (`preview`, shown as ghosts) on top of the editor's
 * draft; nothing touches the draft until the user accepts, which applies
 * the included steps as one undo step saved with source `assistant`.
 */
/** The suggestion is gone: "this" must be something of the draft again. */
function forgetGhostSelection(homeId: string) {
  const editor = useLayoutEditorStore.getState();
  const selection = editor.sessions[homeId]?.selection;
  if (selection) editor.select(homeId, selection);
}

export const useAssistantStore = create<AssistantState>((set, get) => {
  const patch = (homeId: string, change: Partial<AssistantSession>) =>
    set((st) => ({
      sessions: {
        ...st.sessions,
        [homeId]: { ...(st.sessions[homeId] ?? empty()), ...change },
      },
    }));
  const session = (homeId: string) => get().sessions[homeId] ?? empty();

  const recompute = (homeId: string, s: AssistantSession) => {
    if (!s.base) return;
    const p = previewSteps(s.base, s.steps, included(s));
    patch(homeId, {
      preview: p.doc,
      blocked: p.blocked.map(({ stepId, needs }) => ({ stepId, needs })),
    });
  };

  const settle = (homeId: string) => {
    const s = session(homeId);
    patch(homeId, s.steps.length ? { phase: 'review' } : idleState());
  };

  return {
    sessions: {},

    send: async (homeId, text, context, image) => {
      const message = text.trim();
      const editor = useLayoutEditorStore.getState().sessions[homeId];
      const s = session(homeId);
      if (!message || !editor || s.phase === 'running') return;
      // Adjusting a suggestion: the assistant sees it as the draft. What
      // is left out goes away: the new steps were made without it, and
      // each step must follow from the base and every step before it.
      const reviewing = s.phase === 'review' && s.base && s.preview;
      const out = new Set([...s.excluded, ...s.blocked.map((b) => b.stepId)]);
      const base = reviewing ? s.base! : editor.doc;
      const draft = reviewing ? s.preview! : editor.doc;
      const turn = ++turnCount;
      const reply: AssistantMessage = {
        id: nextId++,
        role: 'assistant',
        text: '',
      };
      patch(homeId, {
        phase: 'running',
        base,
        preview: draft,
        steps: reviewing ? s.steps.filter((st) => !out.has(st.id)) : [],
        excluded: [],
        blocked: [],
        error: null,
        compare: 'after',
        messages: [
          ...s.messages,
          {
            id: nextId++,
            role: 'user',
            text: message,
            ...(image
              ? { image: `data:${image.mediaType};base64,${image.data}` }
              : {}),
          },
          reply,
        ],
      });
      const controller = new AbortController();
      runs.set(homeId, controller);

      const onChunk = (chunk: AssistantChunk) => {
        const now = session(homeId);
        switch (chunk.type) {
          case 'step':
            patch(homeId, {
              steps: [
                ...now.steps,
                { id: `t${turn}:${chunk.id}`, label: chunk.label, ops: [] },
              ],
            });
            return;
          case 'ops': {
            const id = `t${turn}:${chunk.stepId}`;
            const steps = now.steps.map((st) =>
              st.id === id ? { ...st, ops: chunk.ops } : st,
            );
            // New steps are always included: apply them on the preview.
            const res = applyOps(now.preview ?? draft, chunk.ops);
            const ok = res.results.every((r) => r.ok);
            patch(homeId, {
              steps,
              lastStepId: id,
              ...(ok ? { preview: res.doc } : {}),
            });
            if (!ok) recompute(homeId, { ...now, steps });
            return;
          }
          case 'text':
            patch(homeId, {
              messages: now.messages.map((m) =>
                m.id === reply.id ? { ...m, text: m.text + chunk.delta } : m,
              ),
            });
            return;
          case 'error':
            patch(homeId, { error: assistantErrorKind(chunk.code) });
            return;
          default:
            return;
        }
      };

      // The server refuses placements of other homes' devices; one whose
      // device was deleted is dropped here, as saving does.
      const known = useDevicesStore.getState().devicesByHome[homeId];
      const mine = known ? new Set(known) : null;
      const sent =
        mine && draft.devices.some((d) => !mine.has(d.deviceId))
          ? {
              ...draft,
              devices: draft.devices.filter((d) => mine.has(d.deviceId)),
            }
          : draft;
      const res = await runAssistant({
        homeId,
        body: {
          message,
          draft: sent,
          baseVersion: editor.base.version,
          ...context,
          ...(image ? { image } : {}),
        },
        onChunk,
        signal: controller.signal,
      });
      if (runs.get(homeId) === controller) runs.delete(homeId);
      if (!res.ok && res.error.kind !== 'cancelled') {
        patch(homeId, { error: res.error.kind });
      }
      // An empty reply is left out of the conversation.
      const after = session(homeId);
      patch(homeId, {
        messages: after.messages.filter(
          (m) => m.id !== reply.id || m.text.trim() !== '',
        ),
      });
      settle(homeId);
    },

    cancel: (homeId) => {
      runs.get(homeId)?.abort();
    },

    toggleStep: (homeId, stepId) => {
      const s = session(homeId);
      if (s.phase !== 'review') return;
      const excluded = s.excluded.includes(stepId)
        ? s.excluded.filter((id) => id !== stepId)
        : [...s.excluded, stepId];
      const next = { ...s, excluded };
      patch(homeId, { excluded });
      recompute(homeId, next);
    },

    accept: (homeId) => {
      const s = session(homeId);
      if (s.phase !== 'review' || !s.base) return false;
      const draft = useLayoutEditorStore.getState().sessions[homeId]?.doc;
      if (draft && draft !== s.base) {
        // Someone else saved meanwhile and the clean draft followed: show
        // the suggestion on it before accepting anything.
        const next = { ...s, base: draft };
        patch(homeId, { base: draft, error: 'changed' });
        recompute(homeId, next);
        return false;
      }
      const ops = acceptedOps(s.base, s.steps, included(s));
      if (ops.length) {
        const res = useLayoutEditorStore
          .getState()
          .dispatch(homeId, ops, 'assistant');
        if (!res.ok) {
          patch(homeId, { error: 'invalid' });
          return false;
        }
      }
      patch(homeId, idleState());
      forgetGhostSelection(homeId);
      return true;
    },

    discard: (homeId) => {
      if (session(homeId).phase === 'running') return;
      patch(homeId, idleState());
      forgetGhostSelection(homeId);
    },

    setCompare: (homeId, compare) => patch(homeId, { compare }),

    reset: (homeId) => {
      runs.get(homeId)?.abort();
      runs.delete(homeId);
      set((st) => {
        if (!st.sessions[homeId]) return st;
        const sessions = { ...st.sessions };
        delete sessions[homeId];
        return { sessions };
      });
    },
  };
});

function included(s: AssistantSession): Set<string> {
  const out = new Set(s.steps.map((st) => st.id));
  for (const id of s.excluded) out.delete(id);
  return out;
}

function idleState(): Partial<AssistantSession> {
  return {
    phase: 'idle',
    base: null,
    steps: [],
    excluded: [],
    preview: null,
    blocked: [],
    lastStepId: null,
    compare: 'after',
  };
}
