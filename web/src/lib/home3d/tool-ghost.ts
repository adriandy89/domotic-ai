import {
  isCatalogId,
  itemCollisions,
  rectPolygon,
} from '../../vendor/home-layout';
import type {
  HomeLayoutDoc,
  Level,
  OpeningKind,
  Vec2,
} from '../../vendor/home-layout';
import { placementAt } from './device-placing';
import { openingAt } from './opening-defaults';
import {
  itemBoxes,
  openingBoxes,
  placementToWorld,
  wallBoxes,
  type SceneBox,
} from './scene-boxes';
import { INTERIOR_WALL, type WallChain } from './wall-tool';

/** What a tool is about to add, for its see-through preview. */
export type GhostInput =
  | { kind: 'marker'; at: Vec2 }
  | { kind: 'rect'; a: Vec2; b: Vec2 }
  | { kind: 'wall'; chain: WallChain | null; hover: Vec2 | null }
  | { kind: 'opening'; openingKind: OpeningKind; hover: Vec2 }
  | { kind: 'item'; catalogId: string; rotation: number; hover: Vec2 }
  | {
      kind: 'device';
      deviceId: string;
      deviceKind: unknown;
      rotation: number;
      hover: Vec2;
    };

export interface Ghost {
  boxes: SceneBox[];
  /** False: it cannot be added like this (or it collides). */
  ok: boolean;
}

const SLAB = 0.04;
const MARKER = 0.14;
const DEVICE = 0.16;

const marker = (at: Vec2, elevation: number): SceneBox => ({
  position: [at[0], elevation + 0.01, at[1]],
  rotationY: 0,
  size: [MARKER, 0.02, MARKER],
});

/**
 * The preview of a tool on a level: the room slab of a drag, the next wall
 * of a chain, a fitted door or window (its whole wall when it does not fit),
 * a piece of furniture or a device in hand. Null when there is nothing to
 * show (no wall near, an unknown piece).
 */
export function toolGhost(
  doc: HomeLayoutDoc,
  level: Level,
  input: GhostInput,
): Ghost | null {
  const y0 = level.elevation;
  switch (input.kind) {
    case 'marker':
      return { boxes: [marker(input.at, y0)], ok: true };
    case 'rect': {
      const { a, b } = input;
      const w = Math.abs(b[0] - a[0]);
      const d = Math.abs(b[1] - a[1]);
      return {
        boxes: [
          {
            position: [(a[0] + b[0]) / 2, y0 + SLAB / 2, (a[1] + b[1]) / 2],
            rotationY: 0,
            size: [Math.max(w, MARKER), SLAB, Math.max(d, MARKER)],
          },
        ],
        ok: rectPolygon(a, b) !== null,
      };
    }
    case 'wall': {
      const { chain, hover } = input;
      const boxes = (chain?.points ?? []).map((p) => marker(p, y0));
      if (hover) boxes.push(marker(hover, y0));
      const last = chain?.points[chain.points.length - 1];
      if (last && hover) {
        boxes.push(
          ...wallBoxes(
            {
              id: 'ghost',
              levelId: level.id,
              a: last,
              b: hover,
              thickness: INTERIOR_WALL,
              openings: [],
            },
            level.height,
            level.height,
            y0,
          ),
        );
      }
      return boxes.length ? { boxes, ok: true } : null;
    }
    case 'opening': {
      const at = openingAt(
        doc,
        level.id,
        level.height,
        input.hover,
        input.openingKind,
      );
      if (!at) return null;
      const full = at.wall.height ?? level.height;
      if ('error' in at)
        return { boxes: wallBoxes(at.wall, full, full, y0), ok: false };
      // A gap has nothing in it: show the hole as a pane, to see it.
      const shown =
        at.opening.kind === 'gap'
          ? { ...at.opening, kind: 'window' as const }
          : at.opening;
      return {
        boxes: openingBoxes(at.wall, shown, y0, false).map((p) => p.box),
        ok: true,
      };
    }
    case 'item': {
      if (!isCatalogId(input.catalogId)) return null;
      const item = {
        id: '~ghost',
        levelId: level.id,
        catalogId: input.catalogId,
        position: [input.hover[0], 0, input.hover[1]] as [
          number,
          number,
          number,
        ],
        rotation: input.rotation,
      };
      return {
        boxes: itemBoxes(item, y0).map((p) => p.box),
        ok: itemCollisions(doc, item).length === 0,
      };
    }
    case 'device': {
      const p = placementToWorld(
        placementAt(
          doc,
          level,
          input.deviceId,
          input.deviceKind,
          input.hover,
          input.rotation,
        ),
        y0,
      );
      return {
        boxes: [
          {
            position: p.position,
            rotationY: 0,
            size: [DEVICE, DEVICE, DEVICE],
          },
        ],
        ok: true,
      };
    }
  }
}
