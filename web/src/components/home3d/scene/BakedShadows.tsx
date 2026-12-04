import { ContactShadows } from '@react-three/drei';
import { memo } from 'react';

interface BakedShadowsProps {
  x: number;
  y: number;
  z: number;
  /** Keep it stable (the whole home): a new scale makes new render targets. */
  scale: number;
  opacity: number;
  /**
   * Changes when what casts shadows changes (level, walls, doors, layout).
   * drei re-bakes a `frames={1}` shadow on every render of it, so this
   * component renders only when a prop changes, not with every sensor reading.
   */
  bake: string;
  layout: unknown;
}

/**
 * Soft contact shadows under walls and furniture, baked once per change.
 * Never remounted (drei does not free its render targets on unmount).
 */
export const BakedShadows = memo(function BakedShadows({
  x,
  y,
  z,
  scale,
  opacity,
}: BakedShadowsProps) {
  return (
    <ContactShadows
      position={[x, y, z]}
      scale={scale}
      far={3}
      blur={2.4}
      opacity={opacity}
      resolution={512}
      frames={1}
    />
  );
});
