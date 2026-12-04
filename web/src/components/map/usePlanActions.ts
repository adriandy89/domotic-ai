import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import i18n from '../../i18n';
import { api } from '../../lib/api';
import type { Point } from '../../lib/map-geometry';
import {
  createPlacementSaver,
  placementEcho,
  type Placement,
} from '../../lib/placement-saver';
import { useDevicesStore, type Device } from '../../store/useDevicesStore';

interface PositionResponse {
  ok?: boolean;
  data?: unknown;
}

const placementOf = (device: Device): Placement => ({
  show_on_map: Boolean(device.show_on_map),
  x: device.x ?? 0,
  y: device.y ?? 0,
});

/** A device of the store, by own key only ("constructor" is not one). */
const deviceById = (id: string): Device | undefined => {
  const { devices } = useDevicesStore.getState();
  return Object.hasOwn(devices, id) ? devices[id] : undefined;
};

/** Keyboard nudges are saved once the keys go quiet. */
export const NUDGE_SAVE_DELAY_MS = 400;

/**
 * Placing, moving and removing devices on the floor plan, saved through
 * `createPlacementSaver`: each change shows at once and goes back (with a
 * toast) if the API refuses it; `undo` reverts this session's changes.
 */
export function usePlanActions() {
  const [canUndo, setCanUndo] = useState(false);

  const [saver] = useState(() =>
    createPlacementSaver({
      read: (id) => {
        const device = deviceById(id);
        return device && placementOf(device);
      },
      write: (id, placement) =>
        useDevicesStore.getState().updateDevice(id, placement),
      request: async (id, placement) => {
        const res = await api.put<PositionResponse>(
          `/devices/position/${encodeURIComponent(id)}`,
          placement,
        );
        return res.data?.ok === true ? placementEcho(res.data.data) : null;
      },
      onFailure: () => toast.error(i18n.t('map.errors.saveFailed')),
      onHistoryChange: setCanUndo,
    }),
  );

  // Leaving the page must not drop a nudge that is still waiting.
  useEffect(() => () => saver.flush(), [saver]);

  const placeDevice = useCallback(
    (id: string, pos: Point) =>
      saver.change(id, { show_on_map: true, x: pos.x, y: pos.y }),
    [saver],
  );

  const moveDevice = useCallback(
    (id: string, pos: Point, delayMs = 0) =>
      saver.change(id, { show_on_map: true, x: pos.x, y: pos.y }, delayMs),
    [saver],
  );

  const unplaceDevice = useCallback(
    (id: string) => {
      const device = deviceById(id);
      if (device)
        saver.change(id, { ...placementOf(device), show_on_map: false });
    },
    [saver],
  );

  return {
    placeDevice,
    moveDevice,
    unplaceDevice,
    undo: saver.undo,
    canUndo,
    clearHistory: saver.clearHistory,
  };
}
