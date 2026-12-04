import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, type RefObject } from 'react';
import { Vector3 } from 'three';

const point = new Vector3();
/** Chips this far (px) outside the canvas are hidden. */
const MARGIN = 40;
/** Chips float this far (m) above their device: the bulb, the open door
 * under them stay in sight. */
const LIFT = 0.45;

/** A point in the world a DOM element follows (a device, a room). */
export interface ChipAnchor {
  id: string;
  position: readonly [number, number, number];
}

/**
 * Moves the DOM chips of the devices (drawn over the canvas, outside it)
 * onto their 3D positions after every frame: the chips stay real buttons
 * in the page, with its context, focus and popovers. The lens labels of the
 * rooms follow their floors the same way.
 */
export function ChipProjector({
  chips,
  anchors,
  lift = LIFT,
}: {
  chips: RefObject<Map<string, HTMLElement>>;
  anchors: readonly ChipAnchor[];
  /** Height (m) over the anchor. */
  lift?: number;
}) {
  const invalidate = useThree((s) => s.invalidate);
  // New chips need a frame to be placed.
  useEffect(() => invalidate(), [anchors, invalidate]);

  useFrame(({ camera, size }) => {
    for (const a of anchors) {
      const el = chips.current?.get(a.id);
      if (!el) continue;
      point
        .set(a.position[0], a.position[1] + lift, a.position[2])
        .project(camera);
      const x = ((point.x + 1) / 2) * size.width;
      const y = ((1 - point.y) / 2) * size.height;
      const inside =
        point.z <= 1 &&
        x >= -MARGIN &&
        x <= size.width + MARGIN &&
        y >= -MARGIN &&
        y <= size.height + MARGIN;
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      el.style.visibility = inside ? 'visible' : 'hidden';
    }
  });
  return null;
}
