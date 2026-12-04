import type { Device } from '../../store/useDevicesStore';
import {
  applyOps,
  buildTemplate,
  layoutBounds,
  mountFor,
  projectPlanPlacement,
} from '../../vendor/home-layout';
import type {
  HomeLayoutDoc,
  LayoutOp,
  TemplateId,
  TemplateLabels,
} from '../../vendor/home-layout';
import { deviceKind } from './device-kind';

/**
 * A ready-made home with the devices already on the 2D plan carried over:
 * each one is projected from its plan position (%) onto the ground floor's
 * footprint, at the height its kind mounts at. A device the engine refuses
 * stays unplaced (it can be placed by hand later). Throws on an unknown
 * template.
 */
export function layoutFromTemplate(
  templateId: TemplateId,
  devices: Device[],
  labels?: TemplateLabels,
): { doc: HomeLayoutDoc; placed: number } {
  const base = buildTemplate(templateId, labels);
  const level = base.levels[0];
  const bounds = level ? layoutBounds(base, level.id) : null;
  if (!level || !bounds) return { doc: base, placed: 0 };

  const ops: LayoutOp[] = [];
  for (const device of devices) {
    if (!device.show_on_map) continue;
    const point = projectPlanPlacement({ x: device.x, y: device.y }, bounds);
    if (!point) continue;
    const { mount, height } = mountFor(deviceKind(device), level.height);
    ops.push({
      op: 'device.place',
      placement: {
        deviceId: device.id,
        levelId: level.id,
        position: [point[0], height, point[1]],
        mount,
        rotation: 0,
      },
    });
  }
  const { doc, results } = applyOps(base, ops);
  return { doc, placed: results.filter((r) => r.ok).length };
}
