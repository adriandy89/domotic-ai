import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, type RefObject } from 'react';
import { Vector3 } from 'three';
import type { DevicePlacement } from '../../../vendor/home-layout';

const point = new Vector3();
/** Chips this far (px) outside the canvas are hidden. */
const MARGIN = 40;
/** Chips float this far (m) above their device: the bulb, the open door
 * under them stay in sight. */
const LIFT = 0.45;

/**
 * Moves the DOM chips of the devices (drawn over the canvas, outside it)
 * onto their 3D positions after every frame: the chips stay real buttons
 * in the page, with its context, focus and popovers.
 */
export function ChipProjector({
  chips,
  placements,
}: {
  chips: RefObject<Map<string, HTMLElement>>;
  placements: DevicePlacement[];
}) {
  const invalidate = useThree((s) => s.invalidate);
  // New chips need a frame to be placed.
  useEffect(() => invalidate(), [placements, invalidate]);

  useFrame(({ camera, size }) => {
    for (const p of placements) {
      const el = chips.current?.get(p.deviceId);
      if (!el) continue;
      point
        .set(p.position[0], p.position[1] + LIFT, p.position[2])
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
