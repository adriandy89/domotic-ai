import type { SceneBox } from '../../../lib/home3d/scene-boxes';
import { InstancedBoxes } from './InstancedBoxes';

/**
 * What a tool would add, see-through: the accent colour while it can be
 * added, the alert colour when it cannot (or collides). Never picked.
 */
export function Ghosts({
  boxes,
  ok,
  accent,
  alert,
}: {
  boxes: SceneBox[];
  ok: boolean;
  accent: string;
  alert: string;
}) {
  return (
    <InstancedBoxes boxes={boxes} color={ok ? accent : alert} opacity={0.45} />
  );
}
