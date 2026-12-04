import { MapControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type Ref,
} from 'react';
import { MOUSE, TOUCH, Vector3, type OrthographicCamera } from 'three';
import {
  AZIMUTHS,
  MAX_ZOOM,
  MIN_ZOOM,
  cameraOffset,
  turnTarget,
  type Vec3,
} from '../../../lib/home3d/camera';
import { fitZoom } from '../../../lib/home3d/scene-boxes';

/** Far enough that nothing of a home is ever behind the camera. */
const DISTANCE = 80;
const TURN_MS = 320;
const ZOOM_STEP = 1.4;
/** Arrow keys pan this share of the visible width. */
const PAN_SHARE = 0.12;

export interface RigApi {
  zoomBy: (factor: number) => void;
  fit: () => void;
  /** Pan by a share of the view: +x right, +y up (screen directions). */
  pan: (dx: number, dy: number) => void;
}

/** A floor point to bring to the middle of the view (a located device). */
export interface RigFocus {
  deviceId: string;
  x: number;
  z: number;
}

export { ZOOM_STEP };

/**
 * Viewing: drag pans, one finger pans, two pinch. Editing: the left button
 * and one finger belong to the tools; the right or middle button and two
 * fingers move the view. A button left out does nothing.
 */
const VIEW_MOUSE = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY };
const VIEW_TOUCH = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_PAN };
const EDIT_MOUSE = { MIDDLE: MOUSE.PAN, RIGHT: MOUSE.PAN };
const EDIT_TOUCH = { TWO: TOUCH.DOLLY_PAN };

interface CameraRigProps {
  apiRef: Ref<RigApi>;
  azimuth: number;
  /** The part of the home to frame (the active level and below). */
  box: { min: Vec3; max: Vec3 };
  /**
   * The view is framed again when this changes (and on resize), not with
   * every new box: while editing, drawing a room must not move the camera.
   */
  frameKey: string;
  /** Left button and one finger go to the editor's tools, not to panning. */
  editing?: boolean;
  reducedMotion: boolean;
  /** The view moved (pan, zoom or turn): popovers anchored on it close. */
  onMove?: () => void;
  /**
   * Centred after any re-framing of the same render (a located device on
   * another level), then reported through `onFocused`.
   */
  focus?: RigFocus | null;
  onFocused?: (focus: RigFocus) => void;
}

/** Aim at 40 % of the height: the walls above the floor then sit centred. */
const aimHeight = (box: { min: Vec3; max: Vec3 }) =>
  box.min[1] + (box.max[1] - box.min[1]) * 0.4;

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/**
 * The orthographic isometric camera: four azimuths (turns animate the short
 * way, unless reduced motion), drag to pan, wheel/pinch to zoom within
 * 0.5–4× the fitted zoom. Free orbit is off.
 */
export function CameraRig({
  apiRef,
  azimuth,
  box,
  frameKey,
  editing = false,
  reducedMotion,
  onMove,
  focus,
  onFocused,
}: CameraRigProps) {
  // Read on use, not held: the camera is three.js state, mutated in place.
  const get = useThree((s) => s.get);
  const cam = useCallback(() => get().camera as OrthographicCamera, [get]);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const controls = useRef<ComponentRef<typeof MapControls>>(null);
  const angle = useRef<number>(AZIMUTHS[azimuth]);
  const turn = useRef<{ from: number; to: number; start: number } | null>(null);
  // The box as it was when last framed: the zoom limits follow it, not
  // every new box (a first room drawn would otherwise zoom the view in).
  const [framed, setFramed] = useState({ key: frameKey, box });
  if (framed.key !== frameKey) setFramed({ key: frameKey, box });
  const frameBox = framed.key === frameKey ? framed.box : box;
  // The tightest fit of the four azimuths: turning keeps the zoom.
  const fitted = useMemo(
    () =>
      Math.min(
        ...[0, 1, 2, 3].map((i) =>
          fitZoom(frameBox, i, { width: size.width, height: size.height }),
        ),
      ),
    [frameBox, size.width, size.height],
  );

  const place = useCallback(
    (target: Vector3) => {
      const camera = cam();
      const [ox, oy, oz] = cameraOffset(angle.current, DISTANCE);
      camera.position.set(target.x + ox, target.y + oy, target.z + oz);
      camera.lookAt(target);
      controls.current?.target.copy(target);
      controls.current?.update();
      invalidate();
    },
    [cam, invalidate],
  );

  const fit = useCallback(() => {
    const target = new Vector3(
      (box.min[0] + box.max[0]) / 2,
      aimHeight(box),
      (box.min[2] + box.max[2]) / 2,
    );
    const camera = cam();
    camera.zoom = fitted;
    camera.updateProjectionMatrix();
    place(target);
  }, [box, cam, fitted, place]);

  // Frame the home on mount, when what to frame changes and on resize.
  const latestFit = useRef(fit);
  useEffect(() => {
    latestFit.current = fit;
  }, [fit]);
  useEffect(() => latestFit.current(), [frameKey, size.width, size.height]);

  // Declared after the fit: when both change together, the focus wins.
  useEffect(() => {
    if (!focus) return;
    place(new Vector3(focus.x, aimHeight(box), focus.z));
    onFocused?.(focus);
  }, [focus, box, place, onFocused]);

  // A new azimuth: turn about the current target.
  useEffect(() => {
    const to = turnTarget(angle.current, azimuth);
    if (to === angle.current) return;
    if (reducedMotion) {
      angle.current = to;
      if (controls.current) place(controls.current.target.clone());
      onMove?.();
      return;
    }
    turn.current = { from: angle.current, to, start: performance.now() };
    onMove?.();
    invalidate();
  }, [azimuth, reducedMotion, place, invalidate, onMove]);

  useFrame(() => {
    const t = turn.current;
    if (!t || !controls.current) return;
    const k = Math.min(1, (performance.now() - t.start) / TURN_MS);
    angle.current = t.from + (t.to - t.from) * ease(k);
    place(controls.current.target.clone());
    if (k >= 1) turn.current = null;
    else invalidate();
  });

  useImperativeHandle(
    apiRef,
    () => ({
      zoomBy: (factor) => {
        const camera = cam();
        camera.zoom = Math.min(
          fitted * MAX_ZOOM,
          Math.max(fitted * MIN_ZOOM, camera.zoom * factor),
        );
        camera.updateProjectionMatrix();
        onMove?.();
        invalidate();
      },
      fit: () => {
        fit();
        onMove?.();
      },
      pan: (dx, dy) => {
        const c = controls.current;
        if (!c) return;
        const camera = cam();
        // Screen right and screen "up" projected on the floor.
        const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
        const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
        right.y = 0;
        up.y = 0;
        right.normalize();
        up.normalize();
        const step = (size.width / camera.zoom) * PAN_SHARE;
        const target = c.target
          .clone()
          .addScaledVector(right, dx * step)
          .addScaledVector(up, dy * step);
        place(target);
        onMove?.();
      },
    }),
    [cam, fitted, fit, place, size.width, invalidate, onMove],
  );

  return (
    <MapControls
      ref={controls}
      makeDefault
      enableRotate={false}
      enableDamping={false}
      mouseButtons={editing ? EDIT_MOUSE : VIEW_MOUSE}
      touches={editing ? EDIT_TOUCH : VIEW_TOUCH}
      screenSpacePanning={false}
      zoomToCursor
      minZoom={fitted * MIN_ZOOM}
      maxZoom={fitted * MAX_ZOOM}
      onStart={onMove}
    />
  );
}
