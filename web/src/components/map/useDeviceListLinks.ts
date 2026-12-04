import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { nextPing, PING_MS, type MarkerPing } from '../../lib/marker-ping';

/** The attribute of a list row's details button, where focus comes back. */
export const DETAILS_BUTTON_ATTR = 'data-details-id';

/**
 * A device shown from the side list: its marker plays rings for a moment
 * (`ping`, for `pingOf`), then stops.
 */
export function useMarkerPing() {
  const [ping, setPing] = useState<MarkerPing | null>(null);
  useEffect(() => {
    if (!ping) return;
    const timer = setTimeout(() => setPing(null), PING_MS);
    return () => clearTimeout(timer);
  }, [ping]);
  const firePing = useCallback(
    (id: string) => setPing((prev) => nextPing(prev, id)),
    [],
  );
  return { ping, firePing };
}

/**
 * Details opened from a list row: closing them shows the list again, and
 * focus goes back to that row's details button (inside `panelRef`).
 * Details opened from a marker keep their own way back.
 */
export function useDetailsReturn(panelRef: RefObject<HTMLElement | null>) {
  const origin = useRef<string | null>(null);
  const pending = useRef<string | null>(null);
  // After the render that drew the list again.
  useEffect(() => {
    const id = pending.current;
    if (!id) return;
    pending.current = null;
    panelRef.current
      ?.querySelector<HTMLElement>(
        `[${DETAILS_BUTTON_ATTR}="${CSS.escape(id)}"]`,
      )
      ?.focus();
  });
  return useMemo(
    () => ({
      /** Every way of opening details says where from. */
      opened: (id: string, fromList: boolean) => {
        origin.current = fromList ? id : null;
      },
      /** True when focus will go back to the list (once it is drawn). */
      closed: (id: string) => {
        const back = origin.current === id;
        origin.current = null;
        if (back) pending.current = id;
        return back;
      },
    }),
    [],
  );
}
