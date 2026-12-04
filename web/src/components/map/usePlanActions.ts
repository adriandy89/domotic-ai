import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import type { Point } from '../../lib/map-geometry';
import { createOptimistic } from '../../lib/optimistic';
import { useDevicesStore, type Device } from '../../store/useDevicesStore';

/** Where a device sits on the plan (the fields PUT /devices/position sets). */
interface Placement {
  show_on_map: boolean;
  x: number;
  y: number;
}

interface PositionResponse {
  ok?: boolean;
  data?: Partial<Device>;
}

const placementOf = (device: Device): Placement => ({
  show_on_map: Boolean(device.show_on_map),
  x: device.x ?? 0,
  y: device.y ?? 0,
});

/** Keyboard nudges are saved once the keys go quiet. */
export const NUDGE_SAVE_DELAY_MS = 400;

/**
 * Placing, moving and removing devices on the floor plan. Each change shows
 * at once and rolls back (with a toast) if the API refuses it; only the
 * newest change to a device may roll back or apply the server's echo.
 * `undo` reverts this session's changes one by one.
 */
export function usePlanActions() {
  const { t } = useTranslation();
  const updateDevice = useDevicesStore((s) => s.updateDevice);
  const run = useMemo(() => createOptimistic(), []);
  const [history, setHistory] = useState<{ id: string; before: Placement }[]>(
    [],
  );
  const pending = useRef(
    new Map<string, { before: Placement; after: Placement; timer: number }>(),
  );

  const save = useCallback(
    (id: string, before: Placement, after: Placement) =>
      run<{ data: PositionResponse }>(id, {
        apply: () => updateDevice(id, after),
        request: () =>
          api.put<PositionResponse>(`/devices/position/${id}`, after),
        rollback: () => updateDevice(id, before),
        isOk: (res) => res.data?.ok === true,
        onSuccess: (res) => {
          const echo = res.data?.data;
          if (!echo) return;
          // Only the placement: the echo must not overwrite anything else.
          updateDevice(id, {
            ...(typeof echo.show_on_map === 'boolean' && {
              show_on_map: echo.show_on_map,
            }),
            ...(typeof echo.x === 'number' && { x: echo.x }),
            ...(typeof echo.y === 'number' && { y: echo.y }),
          });
        },
      }).then((ok) => {
        if (!ok) toast.error(t('map.errors.saveFailed'));
        return ok;
      }),
    [run, t, updateDevice],
  );

  const change = useCallback(
    (id: string, after: Placement, delayMs = 0) => {
      const device = useDevicesStore.getState().devices[id];
      if (!device) return;
      const queued = pending.current.get(id);
      if (queued) window.clearTimeout(queued.timer);
      // A burst of nudges is one change: it undoes to where it started.
      const before = queued?.before ?? placementOf(device);
      if (delayMs <= 0) {
        pending.current.delete(id);
        setHistory((h) => [...h, { id, before }]);
        void save(id, before, after);
        return;
      }
      updateDevice(id, after);
      const timer = window.setTimeout(() => {
        pending.current.delete(id);
        setHistory((h) => [...h, { id, before }]);
        void save(id, before, after);
      }, delayMs);
      pending.current.set(id, { before, after, timer });
    },
    [save, updateDevice],
  );

  // Leaving the page must not drop a nudge that is still waiting.
  useEffect(() => {
    const queue = pending.current;
    return () => {
      for (const [id, { before, after, timer }] of queue) {
        window.clearTimeout(timer);
        void save(id, before, after);
      }
      queue.clear();
    };
  }, [save]);

  const placeDevice = useCallback(
    (id: string, pos: Point) =>
      change(id, { show_on_map: true, x: pos.x, y: pos.y }),
    [change],
  );

  const moveDevice = useCallback(
    (id: string, pos: Point, delayMs = 0) =>
      change(id, { show_on_map: true, x: pos.x, y: pos.y }, delayMs),
    [change],
  );

  const unplaceDevice = useCallback(
    (id: string) => {
      const device = useDevicesStore.getState().devices[id];
      if (!device) return;
      change(id, { ...placementOf(device), show_on_map: false });
    },
    [change],
  );

  const undo = useCallback(() => {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    const device = useDevicesStore.getState().devices[last.id];
    if (!device) return;
    void save(last.id, placementOf(device), last.before);
  }, [history, save]);

  const clearHistory = useCallback(() => setHistory([]), []);

  return {
    placeDevice,
    moveDevice,
    unplaceDevice,
    undo,
    canUndo: history.length > 0,
    clearHistory,
  };
}
