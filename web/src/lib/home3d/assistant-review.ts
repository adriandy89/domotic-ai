import { applyOps, pointInPolygon } from '../../vendor/home-layout';
import type { HomeLayoutDoc, LayoutOp, Vec2 } from '../../vendor/home-layout';

/** One change the assistant made: what the panel lists and can leave out. */
export interface AssistantStep {
  id: string;
  label: string;
  ops: LayoutOp[];
}

export interface StepsPreview {
  /** The draft with the checked steps that apply. */
  doc: HomeLayoutDoc;
  /** Checked steps that applied, in order. */
  applied: string[];
  /** Checked steps that no longer apply, and the unchecked steps they need. */
  blocked: { stepId: string; needs: string[]; message: string }[];
}

/** What each step creates (new ids, not the ones it changes or removes). */
interface Plan {
  /** Step id → ids its ops create, when every step is applied in order. */
  created: Map<string, string[]>;
  /** The draft with every step: where the rooms of each step would be. */
  full: HomeLayoutDoc;
}

const CREATES = new Set([
  'level.add',
  'room.add',
  'wall.add',
  'opening.add',
  'item.add',
]);

function planSteps(base: HomeLayoutDoc, steps: readonly AssistantStep[]): Plan {
  const created = new Map<string, string[]>();
  let doc = base;
  for (const step of steps) {
    const res = applyOps(doc, step.ops);
    if (res.results.every((r) => r.ok)) doc = res.doc;
    created.set(
      step.id,
      res.results.flatMap((r, i) =>
        r.ok && CREATES.has(step.ops[i]?.op)
          ? [r.id, ...(r.created ?? [])]
          : [],
      ),
    );
  }
  return { created, full: doc };
}

/** Where an op puts something on the floor: level and point, if it does. */
function placedAt(
  op: LayoutOp,
  doc: HomeLayoutDoc,
): { levelId: string; at: Vec2 } | null {
  switch (op.op) {
    case 'item.add':
      return {
        levelId: op.item.levelId,
        at: [op.item.position[0], op.item.position[2]],
      };
    case 'device.place':
      return {
        levelId: op.placement.levelId,
        at: [op.placement.position[0], op.placement.position[2]],
      };
    case 'item.update': {
      const item = doc.items.find((i) => i.id === op.id);
      const position = op.patch.position;
      return item && position
        ? { levelId: item.levelId, at: [position[0], position[2]] }
        : null;
    }
    default:
      return null;
  }
}

/**
 * The draft with the checked steps, each applied whole or not at all (as
 * the assistant applied them). A checked step is blocked when it fails,
 * when it uses what a step that is not applied creates (left out by the
 * user or blocked itself: ids can be reused once free), or when it puts
 * something inside a room such a step creates (it would float in the
 * void). `needs` names those steps.
 */
export function previewSteps(
  base: HomeLayoutDoc,
  steps: readonly AssistantStep[],
  included: ReadonlySet<string>,
): StepsPreview {
  let doc = base;
  const applied: string[] = [];
  const blocked: StepsPreview['blocked'] = [];
  let plan: Plan | null = null;
  const missing = new Set<string>();
  const markMissing = (id: string) => {
    missing.add(id);
    plan ??= planSteps(base, steps);
  };
  for (const step of steps) {
    if (!included.has(step.id)) {
      markMissing(step.id);
      continue;
    }
    const needs = plan ? stepNeeds(step, plan, missing, doc) : [];
    if (needs.length > 0) {
      blocked.push({ stepId: step.id, needs, message: '' });
      markMissing(step.id);
      continue;
    }
    const res = applyOps(doc, step.ops);
    const failed = res.results.find((r) => !r.ok);
    if (failed) {
      blocked.push({
        stepId: step.id,
        needs: [],
        message: failed.ok ? '' : failed.message,
      });
      markMissing(step.id);
      continue;
    }
    doc = res.doc;
    applied.push(step.id);
  }
  return { doc, applied, blocked };
}

/** The steps not applied whose ids or rooms `step` relies on. */
function stepNeeds(
  step: AssistantStep,
  plan: Plan,
  missing: ReadonlySet<string>,
  doc: HomeLayoutDoc,
): string[] {
  const text = JSON.stringify(step.ops);
  const needs = new Set<string>();
  const owner = new Map<string, string>();
  for (const id of missing) {
    for (const created of plan.created.get(id) ?? []) {
      owner.set(created, id);
      if (text.includes(`"${created}"`)) needs.add(id);
    }
  }
  const voidRooms = plan.full.rooms.filter((r) => owner.has(r.id));
  if (voidRooms.length > 0) {
    for (const op of step.ops) {
      const spot = placedAt(op, doc);
      if (!spot) continue;
      const inside = (polygon: Vec2[]) => pointInPolygon(spot.at, polygon);
      const housed = doc.rooms.some(
        (r) => r.levelId === spot.levelId && inside(r.polygon),
      );
      if (housed) continue;
      const room = voidRooms.find(
        (r) => r.levelId === spot.levelId && inside(r.polygon),
      );
      const by = room && owner.get(room.id);
      if (by) needs.add(by);
    }
  }
  return [...needs];
}

/** The ops of the checked steps that apply: accepted as one undo step. */
export function acceptedOps(
  base: HomeLayoutDoc,
  steps: readonly AssistantStep[],
  included: ReadonlySet<string>,
): LayoutOp[] {
  const { applied } = previewSteps(base, steps, included);
  const ok = new Set(applied);
  return steps.filter((s) => ok.has(s.id)).flatMap((s) => s.ops);
}
