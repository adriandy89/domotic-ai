import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  formatMeters,
  nextName,
  rectSize,
  segmentSize,
} from '../../../lib/home3d/measure';
import { placementAt } from '../../../lib/home3d/device-placing';
import { openingAt } from '../../../lib/home3d/opening-defaults';
import { roomFor } from '../../../lib/home3d/room-tool';
import { pickKey } from '../../../lib/home3d/scene-boxes';
import {
  toolGhost,
  type Ghost,
  type GhostInput,
} from '../../../lib/home3d/tool-ghost';
import {
  wallClick,
  wallFor,
  type WallChain,
} from '../../../lib/home3d/wall-tool';
import type { EditorShortcut } from '../../../lib/home3d/shortcuts';
import {
  useLayoutEditorStore,
  type EditorSession,
} from '../../../store/useLayoutEditorStore';
import {
  freshId,
  itemCollisions,
  rectPolygon,
  snapPoint,
  snapToGrid,
} from '../../../vendor/home-layout';
import type {
  DeviceKind,
  EntityRef,
  HomeLayoutDoc,
  Level,
  Vec2,
  Vec3,
} from '../../../vendor/home-layout';
import type { FloorEvent } from '../scene/FloorPointer';
import { useEditorDispatch } from './useEditorShortcuts';

/** A press that moved less than this (CSS px) is a click, not a drag. */
const CLICK_SLOP = 6;
/** Furniture and devices land on a finer grid than walls. */
const FINE_GRID = 0.05;

type Gesture =
  | { kind: 'click'; pick: EntityRef | null; client: [number, number] }
  | { kind: 'rect'; start: Vec2 }
  | {
      kind: 'drag-item';
      id: string;
      from: Vec2;
      origin: Vec3;
      client: [number, number];
      moved: boolean;
    };

const fine = (p: Vec2): Vec2 => [
  snapToGrid(p[0], FINE_GRID),
  snapToGrid(p[1], FINE_GRID),
];
const same = (a: Vec2 | null, b: Vec2 | null) =>
  a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1]);
const far = (a: [number, number], b: [number, number]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]) > CLICK_SLOP;

const onWall = (r: EntityRef) => r.kind === 'wall' || r.kind === 'opening';
const nothing = () => false;

/**
 * What the pointer may pick: build's select tool walls, openings and rooms;
 * the door, window and gap tools (and a device in hand) the wall pointed
 * at; decorate furniture and rooms; anything else nothing.
 */
function acceptFor(s: EditorSession | undefined): (ref: EntityRef) => boolean {
  if (!s || s.mode === 'view') return nothing;
  if (s.placing) return s.placing.kind === 'device' ? onWall : nothing;
  if (s.mode === 'build') {
    if (s.tool === 'select') return (r) => onWall(r) || r.kind === 'room';
    if (s.tool === 'door' || s.tool === 'window' || s.tool === 'gap')
      return onWall;
    return nothing;
  }
  if (s.mode === 'decorate')
    return (r) => r.kind === 'item' || r.kind === 'room';
  return nothing;
}

/** Where on the floor a tool that works on walls aims: the wall hit, if any. */
const aim = (e: FloorEvent): Vec2 =>
  e.pick && onWall(e.pick) && e.pickAt ? e.pickAt : e.point;

export interface EditorTools {
  onEvent: (e: FloorEvent) => void;
  accept: (ref: EntityRef) => boolean;
  /** The pointer picks while moving (tools that aim at walls). */
  track: boolean;
  ghost: Ghost | null;
  /** The measurement next to the pointer while drawing. */
  label: string | null;
  cursor: string | undefined;
  /** Pick keys drawn as selected, and as colliding. */
  selectedKeys: ReadonlySet<string>;
  alertKeys: ReadonlySet<string>;
  /** Lets the tool take Esc and Enter first (end a wall chain, a drag). */
  consume: (cut: EditorShortcut) => boolean;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The editor's tools on the canvas: turns floor events into ops (drawing
 * rooms and walls, adding doors and windows, placing and moving furniture
 * and devices, selecting) and says what to preview while they happen.
 */
export function useEditorTools({
  homeId,
  session,
  level,
  kindOf,
  labelRef,
}: {
  homeId: string;
  session: EditorSession | undefined;
  level: Level | undefined;
  /** The kind of one of the home's devices (where it mounts). */
  kindOf: (deviceId: string) => DeviceKind | undefined;
  labelRef: RefObject<HTMLDivElement | null>;
}): EditorTools {
  const { t, i18n } = useTranslation();
  const dispatch = useEditorDispatch(homeId);
  const [hover, setHover] = useState<Vec2 | null>(null);
  const [rect, setRect] = useState<{ a: Vec2; b: Vec2 } | null>(null);
  const [chain, setChainState] = useState<WallChain | null>(null);
  const chainRef = useRef<WallChain | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const lastPreview = useRef<Vec2 | null>(null);

  const setChain = (c: WallChain | null) => {
    chainRef.current = c;
    setChainState(c);
  };

  const mode = session?.mode ?? 'view';
  const tool = session?.tool ?? 'select';
  const placing = session?.placing ?? null;
  const placingKey = placing
    ? `${placing.kind}:${placing.kind === 'item' ? placing.catalogId : placing.deviceId}`
    : '';

  // Another tool, mode, piece in hand or level: nothing half-done carries
  // on (state reset while rendering, refs once committed).
  const resetKey = `${mode}|${tool}|${placingKey}|${level?.id ?? ''}`;
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setChainState(null);
    setRect(null);
    setHover(null);
  }
  useEffect(() => {
    gesture.current = null;
    lastPreview.current = null;
    chainRef.current = null;
  }, [resetKey]);

  const fmt = useCallback(
    (v: number) => formatMeters(v, i18n.language),
    [i18n.language],
  );

  const moveLabel = (client: [number, number]) => {
    const el = labelRef.current;
    if (el)
      el.style.transform = `translate(${client[0] + 14}px, ${client[1] + 14}px)`;
  };

  const editor = useLayoutEditorStore.getState;

  const onEvent = useCallback(
    (e: FloorEvent) => {
      const s = editor().sessions[homeId];
      if (!s || !level || s.mode === 'view') return;
      const doc = s.doc;
      const lid = level.id;

      if (e.type === 'leave') {
        setHover(null);
        return;
      }
      if (e.type === 'cancel') {
        gesture.current = null;
        lastPreview.current = null;
        setRect(null);
        if (s.preview) editor().setPreview(homeId, null);
        return;
      }
      moveLabel(e.client);
      const g = gesture.current;
      const clickUp = () =>
        e.type === 'up' && g?.kind === 'click' && !far(g.client, e.client);
      if (e.type === 'down') {
        gesture.current = { kind: 'click', pick: e.pick, client: e.client };
      }

      // Pick and drop: a piece of furniture or a device in hand.
      if (s.placing) {
        const at = fine(s.placing.kind === 'device' ? aim(e) : e.point);
        if (e.type === 'move') setHover((h) => (same(h, at) ? h : at));
        if (!clickUp()) return;
        gesture.current = null;
        if (s.placing.kind === 'item') {
          const id = freshId(doc, 'i');
          const res = dispatch([
            {
              op: 'item.add',
              item: {
                id,
                levelId: lid,
                catalogId: s.placing.catalogId,
                position: [at[0], 0, at[1]],
                rotation: s.placing.rotation,
              },
            },
          ]);
          if (res.ok && !e.shiftKey) {
            editor().setPlacing(homeId, null);
            editor().select(homeId, { kind: 'item', id });
          }
        } else {
          const { deviceId, rotation } = s.placing;
          const res = dispatch([
            {
              op: 'device.place',
              placement: placementAt(
                doc,
                level,
                deviceId,
                kindOf(deviceId),
                at,
                rotation,
              ),
            },
          ]);
          if (res.ok) {
            editor().setPlacing(homeId, null);
            editor().select(homeId, { kind: 'device', id: deviceId });
          }
        }
        return;
      }

      if (s.mode === 'build' && s.tool === 'room') {
        const p = snapPoint(doc, lid, e.point);
        if (e.type === 'down') {
          gesture.current = { kind: 'rect', start: p };
          setRect({ a: p, b: p });
        } else if (e.type === 'move') {
          const r = gesture.current;
          if (r?.kind === 'rect')
            setRect((cur) =>
              cur && same(cur.b, p) ? cur : { a: r.start, b: p },
            );
          else setHover((h) => (same(h, p) ? h : p));
        } else if (e.type === 'up' && g?.kind === 'rect') {
          gesture.current = null;
          setRect(null);
          const polygon = rectPolygon(g.start, p);
          if (!polygon) {
            if (!same(g.start, p)) toast.info(t('home3d.edit.tooSmall'));
            return;
          }
          const name = nextName(
            t(`home3d.rooms.${s.roomKind}`),
            doc.rooms.map((r) => r.name),
          );
          const room = roomFor(doc, lid, polygon, s.roomKind, name);
          if (dispatch([{ op: 'room.add', room, withWalls: true }]).ok)
            editor().select(homeId, { kind: 'room', id: room.id });
        }
        return;
      }

      if (s.mode === 'build' && s.tool === 'wall') {
        const p = snapPoint(doc, lid, e.point);
        if (e.type === 'move') setHover((h) => (same(h, p) ? h : p));
        if (!clickUp()) return;
        gesture.current = null;
        const step = wallClick(chainRef.current, p);
        if (step.segment) {
          const wall = wallFor(doc, lid, step.segment[0], step.segment[1]);
          if (!dispatch([{ op: 'wall.add', wall }]).ok) return;
        }
        setChain(step.chain);
        return;
      }

      if (
        s.mode === 'build' &&
        (s.tool === 'door' || s.tool === 'window' || s.tool === 'gap')
      ) {
        const p = fine(aim(e));
        if (e.type === 'move') setHover((h) => (same(h, p) ? h : p));
        if (!clickUp()) return;
        gesture.current = null;
        const at = openingAt(doc, lid, level.height, p, s.tool);
        if (!at) {
          toast.info(t('home3d.edit.noWall'));
        } else if ('error' in at) {
          toast.error(t('home3d.edit.noSpace', { free: fmt(at.free) }));
        } else if (
          dispatch([
            { op: 'opening.add', wallId: at.wall.id, opening: at.opening },
          ]).ok
        ) {
          editor().select(homeId, {
            kind: 'opening',
            wallId: at.wall.id,
            id: at.opening.id,
          });
        }
        return;
      }

      // Decorate: press on a piece to drag it; a click selects.
      if (s.mode === 'decorate') {
        if (e.type === 'down' && e.pick?.kind === 'item') {
          const id = e.pick.id;
          const item = doc.items.find((i) => i.id === id);
          if (item) {
            gesture.current = {
              kind: 'drag-item',
              id,
              from: e.point,
              origin: item.position,
              client: e.client,
              moved: false,
            };
            editor().select(homeId, { kind: 'item', id });
          }
          return;
        }
        if (g?.kind === 'drag-item') {
          if (!g.moved && !far(g.client, e.client) && e.type === 'move') return;
          g.moved = g.moved || far(g.client, e.client);
          const to: Vec3 = [
            snapToGrid(g.origin[0] + e.point[0] - g.from[0], FINE_GRID),
            g.origin[1],
            snapToGrid(g.origin[2] + e.point[1] - g.from[1], FINE_GRID),
          ];
          if (e.type === 'move') {
            if (same(lastPreview.current, [to[0], to[2]])) return;
            lastPreview.current = [to[0], to[2]];
            editor().setPreview(homeId, moveItem(doc, g.id, to));
            return;
          }
          if (e.type === 'up') {
            gesture.current = null;
            lastPreview.current = null;
            const moved = to[0] !== g.origin[0] || to[2] !== g.origin[2];
            if (!g.moved || !moved) {
              editor().setPreview(homeId, null);
              return;
            }
            const res = dispatch([
              { op: 'item.update', id: g.id, patch: { position: to } },
            ]);
            if (!res.ok) editor().setPreview(homeId, null);
          }
          return;
        }
      }

      // Selecting (build's select tool, decorate, devices): a click picks.
      if (clickUp() && g?.kind === 'click') {
        gesture.current = null;
        editor().select(homeId, g.pick);
      }
    },
    // `editor` and `moveLabel` are stable in effect (store getter, ref).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [homeId, level, dispatch, kindOf, t, fmt],
  );

  const placingKind = placing?.kind;
  const accept = useMemo(
    () => acceptFor(session),
    // Only what decides it, not every edit of the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, tool, placingKind],
  );
  const track =
    (mode === 'build' &&
      (tool === 'door' || tool === 'window' || tool === 'gap')) ||
    placingKind === 'device';

  const doc = session?.doc;
  const ghostInput = useMemo<GhostInput | null>(() => {
    if (!session || mode === 'view') return null;
    if (placing && hover) {
      return placing.kind === 'item'
        ? {
            kind: 'item',
            catalogId: placing.catalogId,
            rotation: placing.rotation,
            hover,
          }
        : {
            kind: 'device',
            deviceId: placing.deviceId,
            deviceKind: kindOf(placing.deviceId),
            rotation: placing.rotation,
            hover,
          };
    }
    if (mode !== 'build') return null;
    if (tool === 'room') {
      if (rect) return { kind: 'rect', a: rect.a, b: rect.b };
      return hover ? { kind: 'marker', at: hover } : null;
    }
    if (tool === 'wall')
      return chain || hover ? { kind: 'wall', chain, hover } : null;
    if ((tool === 'door' || tool === 'window' || tool === 'gap') && hover)
      return { kind: 'opening', openingKind: tool, hover };
    return null;
  }, [session, mode, tool, placing, hover, rect, chain, kindOf]);

  const ghost = useMemo(
    () =>
      doc && level && ghostInput ? toolGhost(doc, level, ghostInput) : null,
    [doc, level, ghostInput],
  );

  let label: string | null = null;
  if (rect) {
    const { w, d, area } = rectSize(rect.a, rect.b);
    label = t('home3d.edit.measure.rect', {
      w: fmt(w),
      d: fmt(d),
      area: fmt(area),
    });
  } else if (tool === 'wall' && chain && hover && mode === 'build') {
    const last = chain.points[chain.points.length - 1];
    if (last)
      label = t('home3d.edit.measure.length', {
        length: fmt(segmentSize(last, hover)),
      });
  }

  const drawing = !!placing || (mode === 'build' && tool !== 'select');
  const cursor =
    mode === 'view' ? undefined : drawing ? 'crosshair' : 'default';

  const selection = session?.selection ?? null;
  const selectedKeys = useMemo<ReadonlySet<string>>(
    () =>
      selection &&
      (selection.kind === 'wall' ||
        selection.kind === 'opening' ||
        selection.kind === 'item')
        ? new Set([pickKey(selection)])
        : NONE,
    [selection],
  );

  // A selected piece that overlaps something: it and what it hits, in red.
  const shown = session ? (session.preview ?? session.doc) : undefined;
  const alertKeys = useMemo<ReadonlySet<string>>(() => {
    if (!shown || selection?.kind !== 'item') return NONE;
    const item = shown.items.find((i) => i.id === selection.id);
    if (!item) return NONE;
    const hits = itemCollisions(shown, item);
    if (hits.length === 0) return NONE;
    const walls = new Set(shown.walls.map((w) => w.id));
    return new Set([
      `item:${item.id}`,
      ...hits.map((id) => (walls.has(id) ? `wall:${id}` : `item:${id}`)),
    ]);
  }, [shown, selection]);

  const consume = useCallback(
    (cut: EditorShortcut) => {
      if (cut !== 'cancel' && cut !== 'finish') return false;
      if (chainRef.current) {
        setChain(null);
        return true;
      }
      const g = gesture.current;
      if (cut === 'cancel' && (g?.kind === 'rect' || g?.kind === 'drag-item')) {
        gesture.current = null;
        lastPreview.current = null;
        setRect(null);
        useLayoutEditorStore.getState().setPreview(homeId, null);
        return true;
      }
      return false;
    },
    [homeId],
  );

  return {
    onEvent,
    accept,
    track,
    ghost,
    label,
    cursor,
    selectedKeys,
    alertKeys,
    consume,
  };
}

/** The document with one piece moved: a drag preview, never saved as is. */
function moveItem(doc: HomeLayoutDoc, id: string, to: Vec3): HomeLayoutDoc {
  return {
    ...doc,
    items: doc.items.map((i) => (i.id === id ? { ...i, position: to } : i)),
  };
}
