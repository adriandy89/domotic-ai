import {
  applyOps,
  type DeviceInfo,
  type HomeLayoutDoc,
  type LayoutOp,
} from '@app/home-layout';
import type { AssistantChunk } from '@app/models';
import { mayEditLayout } from '@app/models';
import { RC } from '../request-context-keys';

/** Ops one assistant turn may apply in all (a runaway model stops here). */
export const TURN_OP_LIMIT = 1500;

export type StepResult =
  | { ok: true; stepId: string; ids: string[] }
  | { ok: false; errors: { op: number; code: string; message: string }[] };

/**
 * The design assistant's working copy for one turn: the editor's draft, the
 * home's devices, and the steps applied so far. Each step is all or
 * nothing (one bad op applies none) and is streamed as it lands, so the
 * browser shows it as ghosts. Nothing here touches the database: saving is
 * the user's own PUT, after accepting.
 */
export class LayoutTurn {
  private steps = 0;
  private opsApplied = 0;

  constructor(
    public doc: HomeLayoutDoc,
    readonly devices: readonly DeviceInfo[],
    private readonly emit: (chunk: AssistantChunk) => void,
  ) {}

  /** Whether `deviceId` is one of this home's devices. */
  ownsDevice(deviceId: string): boolean {
    return this.devices.some((d) => d.id === deviceId);
  }

  apply(label: string, ops: LayoutOp[]): StepResult {
    if (ops.length === 0) {
      return {
        ok: false,
        errors: [
          { op: -1, code: 'NOTHING_TO_DO', message: 'No change to make' },
        ],
      };
    }
    if (this.opsApplied + ops.length > TURN_OP_LIMIT) {
      return {
        ok: false,
        errors: [
          {
            op: -1,
            code: 'TURN_LIMIT',
            message: 'Too many changes in one turn: stop and summarize',
          },
        ],
      };
    }
    const { doc, results } = applyOps(this.doc, ops);
    const errors = results.flatMap((r, op) =>
      r.ok ? [] : [{ op, code: r.code, message: r.message }],
    );
    if (errors.length) return { ok: false, errors };
    this.doc = doc;
    this.opsApplied += ops.length;
    const stepId = `s${++this.steps}`;
    this.emit({ type: 'step', id: stepId, label: label.slice(0, 120) });
    this.emit({ type: 'ops', stepId, ops });
    return {
      ok: true,
      stepId,
      ids: results.flatMap((r) => (r.ok && r.id ? [r.id] : [])),
    };
  }
}

type Ctx = { requestContext?: { get: (key: string) => unknown } } | undefined;

export type LayoutAccess =
  | { ok: true; turn: LayoutTurn; homeId: string; userId: string }
  | { ok: false; denied: { success: false; error: string } };

/**
 * The turn a layout tool works on, for a user who may edit layouts
 * (MANAGER/ADMIN). Anything missing or any other role fails closed.
 */
export function layoutAccess(context: Ctx): LayoutAccess {
  const get = (key: string) => context?.requestContext?.get(key);
  const turn = get(RC.layoutTurn);
  const userId = get(RC.userId);
  const homeId = get(RC.homeId);
  const orgId = get(RC.organizationId);
  if (
    !(turn instanceof LayoutTurn) ||
    typeof userId !== 'string' ||
    !userId ||
    typeof homeId !== 'string' ||
    !homeId ||
    typeof orgId !== 'string' ||
    !orgId
  ) {
    return {
      ok: false,
      denied: { success: false, error: 'No home layout is open in the editor' },
    };
  }
  if (!mayEditLayout(get(RC.userRole))) {
    return {
      ok: false,
      denied: {
        success: false,
        error: 'Only a MANAGER or ADMIN can design the home layout',
      },
    };
  }
  return { ok: true, turn, homeId, userId };
}

/** A step's outcome as the model reads it. */
export function stepReply(
  res: StepResult,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return res.ok
    ? { success: true, step: res.stepId, ids: res.ids, ...extra }
    : {
        success: false,
        errors: res.errors,
        hint: 'Nothing was applied. Read the errors, adjust and try again.',
        ...extra,
      };
}
