import { useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Plane, Raycaster, Vector2, Vector3 } from 'three';
import { hitKey, refFromKey } from '../../../lib/home3d/scene-boxes';
import type { EntityRef, Vec2 } from '../../../vendor/home-layout';

export interface FloorEvent {
  /**
   * `down`/`up`: the tool's button or finger (left button, one finger);
   * `move`: hovering or dragging; `cancel`: the gesture became a pinch or
   * was taken away; `leave`: the pointer left the view (not while dragging).
   */
  type: 'down' | 'move' | 'up' | 'cancel' | 'leave';
  /** Where the pointer is on the level's floor plane (x, z), unsnapped. */
  point: Vec2;
  /**
   * What is under the pointer and the mode may pick (on `down`, and on
   * `move` and `up` while `track`), and where the ray met it, on the floor:
   * pointing at a wall's face means that wall, not the floor behind it.
   */
  pick: EntityRef | null;
  pickAt: Vec2 | null;
  /** Pointer position inside the view, in CSS pixels. */
  client: [number, number];
  shiftKey: boolean;
}

interface FloorPointerProps {
  /** The active level's floor height: the plane the pointer travels on. */
  elevation: number;
  /** Which entities the pointer may pick in the current mode and tool. */
  accept: (ref: EntityRef) => boolean;
  /** Pick on every move too (tools that work on walls). */
  track?: boolean;
  onEvent: (event: FloorEvent) => void;
}

/**
 * The editor's pointer: where on the floor the pointer is (a ray against
 * the level's plane, so walls and furniture never get in the way of a tool)
 * and, on a press, the nearest thing the mode may pick. It listens on the
 * element the camera controls listen on, so the controls' pointer capture
 * never hides a drag from it; the controls keep the other buttons and two
 * fingers (see CameraRig).
 */
export function FloorPointer({
  elevation,
  accept,
  track = false,
  onEvent,
}: FloorPointerProps) {
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const connected = useThree((s) => s.events.connected) as
    HTMLElement | null | undefined;
  // The latest props, for the native listeners added once.
  const latest = useRef({ elevation, accept, track, onEvent });
  useLayoutEffect(() => {
    latest.current = { elevation, accept, track, onEvent };
  });

  useEffect(() => {
    const target: HTMLElement = connected ?? gl.domElement;
    const raycaster = new Raycaster();
    const ndc = new Vector2();
    const plane = new Plane(new Vector3(0, 1, 0), 0);
    const hit = new Vector3();
    /** The pointer of the gesture in progress. */
    let active: number | null = null;
    const touches = new Set<number>();

    const aim = (e: PointerEvent) => {
      const r = gl.domElement.getBoundingClientRect();
      ndc.set(
        ((e.clientX - r.left) / r.width) * 2 - 1,
        -((e.clientY - r.top) / r.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      return [e.clientX - r.left, e.clientY - r.top] as [number, number];
    };

    const pick = (): { ref: EntityRef; at: Vec2 } | null => {
      for (const h of raycaster.intersectObjects(scene.children, true)) {
        const key = hitKey(h);
        const ref = key ? refFromKey(key) : null;
        if (ref && latest.current.accept(ref))
          return { ref, at: [h.point.x, h.point.z] };
      }
      return null;
    };

    const emit = (type: FloorEvent['type'], e: PointerEvent) => {
      const client = aim(e);
      plane.constant = -latest.current.elevation;
      const p = raycaster.ray.intersectPlane(plane, hit);
      if (!p) return; // Looking away from the floor: never, from above.
      const picked =
        type === 'down' ||
        ((type === 'move' || type === 'up') && latest.current.track)
          ? pick()
          : null;
      latest.current.onEvent({
        type,
        point: [p.x, p.z],
        pick: picked?.ref ?? null,
        pickAt: picked?.at ?? null,
        client,
        shiftKey: e.shiftKey,
      });
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        touches.add(e.pointerId);
        // A second finger: the view's pinch, not the tool's.
        if (touches.size > 1) {
          if (active !== null) {
            active = null;
            emit('cancel', e);
          }
          return;
        }
      }
      if (e.button !== 0 || active !== null) return;
      active = e.pointerId;
      emit('down', e);
    };
    const onMove = (e: PointerEvent) => {
      if (active !== null && e.pointerId !== active) return;
      if (active === null && touches.size > 0) return;
      emit('move', e);
    };
    const onUp = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (e.pointerId !== active) return;
      active = null;
      emit('up', e);
    };
    const onCancel = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (e.pointerId !== active) return;
      active = null;
      emit('cancel', e);
    };
    const onLeave = (e: PointerEvent) => {
      if (active === null) emit('leave', e);
    };

    target.addEventListener('pointerdown', onDown);
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerleave', onLeave);
    // Released anywhere: a drag that ends outside the view still ends.
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      target.removeEventListener('pointerdown', onDown);
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [connected, gl, camera, scene]);

  return null;
}
