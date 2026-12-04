import * as React from 'react';
import {
  clampView,
  clientToPercent,
  zoomAt,
  type PlanView,
  type Point,
  type Size,
} from '../../lib/map-geometry';
import { cn } from '../../lib/utils';

/** MIME type of a device dragged from the side list. */
export const DEVICE_DRAG_TYPE = 'application/x-domotic-device';

/** Movement (px) under which a press still counts as a tap. */
const TAP_SLOP = 6;
const LONG_PRESS_MS = 550;

interface PlanViewportProps {
  imageUrl: string | null;
  imageAlt: string;
  view: PlanView;
  onViewChange: (view: PlanView) => void;
  onSizeChange: (size: Size) => void;
  editing: boolean;
  placing: boolean;
  /** A tap on the plan itself (not on a marker). */
  onBackgroundTap: (pos: Point) => void;
  /** Long-press or right-click on an empty spot, in edit mode. */
  onAddAt: (pos: Point, client: Point) => void;
  /** A device dropped from the side list. */
  onDropDevice: (id: string, pos: Point) => void;
  /** True while a marker is being dragged: other pointers are ignored. */
  isBusy?: () => boolean;
  /** Shown instead of the image when the home has none. */
  empty?: React.ReactNode;
  children: React.ReactNode;
  /** Extra classes for the plan box (its size where it must fit). */
  className?: string;
}

type Gesture =
  | { kind: 'tap' | 'pan'; start: Point; startView: PlanView; moved: boolean }
  | { kind: 'pinch'; mid: Point; dist: number; startView: PlanView };

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

/** Elements inside the plan that handle their own pointer input. */
const isInteractive = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest('[data-marker], button, a, input, select, textarea');

/**
 * The floor plan: a 5:3 viewport whose content is zoomed and panned with a
 * CSS transform (wheel, pinch, drag once zoomed). Stored positions stay % of
 * the unzoomed plan; `toPercent` maps pointers through the transform.
 * Works with mouse, touch and pen (Pointer Events).
 */
export const PlanViewport = React.forwardRef<HTMLDivElement, PlanViewportProps>(
  function PlanViewport(
    {
      imageUrl,
      imageAlt,
      view,
      onViewChange,
      onSizeChange,
      editing,
      placing,
      onBackgroundTap,
      onAddAt,
      onDropDevice,
      isBusy,
      empty,
      children,
      className,
    },
    forwardedRef,
  ) {
    const ref = React.useRef<HTMLDivElement | null>(null);
    const setRef = (el: HTMLDivElement | null) => {
      ref.current = el;
      if (typeof forwardedRef === 'function') forwardedRef(el);
      else if (forwardedRef) forwardedRef.current = el;
    };
    const pointers = React.useRef(new Map<number, Point>());
    const gesture = React.useRef<Gesture | null>(null);
    const longPress = React.useRef<number | null>(null);
    const longPressedAt = React.useRef(0);
    const size = React.useRef<Size>({ width: 0, height: 0 });
    // Latest props for the native wheel and resize listeners.
    const latest = React.useRef({ view, onViewChange, onSizeChange });
    React.useLayoutEffect(() => {
      latest.current = { view, onViewChange, onSizeChange };
    });

    const rect = () => ref.current?.getBoundingClientRect();
    const toLocal = (p: Point): Point => {
      const r = rect();
      return r ? { x: p.x - r.left, y: p.y - r.top } : p;
    };
    const toPercent = (p: Point) => {
      const r = rect();
      return r ? clientToPercent(p, r, view) : null;
    };
    const cancelLongPress = () => {
      if (longPress.current !== null) window.clearTimeout(longPress.current);
      longPress.current = null;
    };

    // Size: report it, and keep the pan proportional when it changes.
    React.useEffect(() => {
      const el = ref.current;
      if (!el) return;
      const observer = new ResizeObserver(([entry]) => {
        const next = {
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        };
        const prev = size.current;
        size.current = next;
        const {
          view: v,
          onViewChange: setView,
          onSizeChange: report,
        } = latest.current;
        report(next);
        if (prev.width > 0 && prev.height > 0 && v.scale > 1) {
          setView(
            clampView(
              {
                scale: v.scale,
                tx: (v.tx * next.width) / prev.width,
                ty: (v.ty * next.height) / prev.height,
              },
              next,
            ),
          );
        }
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    // Wheel zoom around the pointer (native listener: React's is passive).
    // At a zoom limit the wheel scrolls the page as usual.
    React.useEffect(() => {
      const el = ref.current;
      if (!el) return;
      const onWheel = (e: WheelEvent) => {
        const r = el.getBoundingClientRect();
        const { view: v, onViewChange: setView } = latest.current;
        const next = zoomAt(
          v,
          Math.exp(-e.deltaY * 0.002),
          { x: e.clientX - r.left, y: e.clientY - r.top },
          { width: r.width, height: r.height },
        );
        if (next.scale === v.scale && next.tx === v.tx && next.ty === v.ty)
          return;
        e.preventDefault();
        setView(next);
      };
      el.addEventListener('wheel', onWheel, { passive: false });
      return () => el.removeEventListener('wheel', onWheel);
    }, []);

    React.useEffect(() => cancelLongPress, []);

    const startPinch = () => {
      const [a, b] = [...pointers.current.values()];
      gesture.current = {
        kind: 'pinch',
        mid: toLocal(midpoint(a, b)),
        dist: distance(a, b),
        startView: view,
      };
    };

    const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (isBusy?.()) return;
      // Markers and buttons handle their own input. A finger on one may
      // still start a pinch (view mode: in edit mode it drags the marker).
      const interactive = isInteractive(e.target);
      if (interactive && (e.pointerType === 'mouse' || editing)) return;
      const p = { x: e.clientX, y: e.clientY };
      pointers.current.set(e.pointerId, p);
      if (pointers.current.size === 1) {
        if (interactive) {
          gesture.current = null;
          return;
        }
        // The tap Chrome sends when a long-press ends would move focus to
        // the page and close the add menu it just opened.
        if (editing && e.pointerType !== 'mouse') e.preventDefault();
        gesture.current = {
          kind: 'tap',
          start: p,
          startView: view,
          moved: false,
        };
        if (editing && !placing) {
          longPress.current = window.setTimeout(() => {
            longPress.current = null;
            longPressedAt.current = Date.now();
            const pos = toPercent(p);
            if (pos) onAddAt(pos, p);
          }, LONG_PRESS_MS);
        }
      } else if (pointers.current.size === 2) {
        cancelLongPress();
        startPinch();
        // Both fingers now belong to the plan: lifting one off a marker
        // must not also "click" it.
        for (const id of pointers.current.keys()) {
          try {
            e.currentTarget.setPointerCapture(id);
          } catch {
            // The pointer is already gone.
          }
        }
      }
    };

    const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!pointers.current.has(e.pointerId)) return;
      const p = { x: e.clientX, y: e.clientY };
      pointers.current.set(e.pointerId, p);
      const g = gesture.current;
      const r = rect();
      if (!g || !r) return;
      const box = { width: r.width, height: r.height };
      if (g.kind === 'pinch') {
        if (pointers.current.size < 2 || g.dist === 0) return;
        const [a, b] = [...pointers.current.values()];
        const mid = toLocal(midpoint(a, b));
        const zoomed = zoomAt(g.startView, distance(a, b) / g.dist, g.mid, box);
        onViewChange(
          clampView(
            {
              ...zoomed,
              tx: zoomed.tx + mid.x - g.mid.x,
              ty: zoomed.ty + mid.y - g.mid.y,
            },
            box,
          ),
        );
        return;
      }
      const dx = p.x - g.start.x;
      const dy = p.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) > TAP_SLOP) {
        g.moved = true;
        cancelLongPress();
        // Capture only now: capturing on down would steal the click from
        // buttons inside the plan.
        e.currentTarget.setPointerCapture(e.pointerId);
        if (g.startView.scale > 1) g.kind = 'pan';
      }
      if (g.kind === 'pan') {
        onViewChange(
          clampView(
            {
              scale: g.startView.scale,
              tx: g.startView.tx + dx,
              ty: g.startView.ty + dy,
            },
            box,
          ),
        );
      }
    };

    const endPointer = (
      e: React.PointerEvent<HTMLDivElement>,
      tap: boolean,
    ) => {
      if (!pointers.current.has(e.pointerId)) return;
      pointers.current.delete(e.pointerId);
      const g = gesture.current;
      // A long-press that opened the add menu is not also a tap.
      const longPressed = Date.now() - longPressedAt.current < 1000;
      cancelLongPress();
      if (
        tap &&
        g?.kind === 'tap' &&
        !g.moved &&
        !longPressed &&
        pointers.current.size === 0
      ) {
        const pos = toPercent({ x: e.clientX, y: e.clientY });
        if (pos) onBackgroundTap(pos);
      }
      if (pointers.current.size === 0) {
        gesture.current = null;
      } else if (g?.kind === 'pinch' && pointers.current.size >= 2) {
        // A third finger lifted: pinch on with the two that are left.
        startPinch();
      } else if (g?.kind === 'pinch') {
        // One finger left: carry on as a pan from where it is.
        const [rest] = [...pointers.current.values()];
        gesture.current = {
          kind: 'pan',
          start: rest,
          startView: view,
          moved: true,
        };
      }
    };

    const onContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!editing || isInteractive(e.target)) return;
      e.preventDefault();
      // A touch long-press also fires contextmenu on some browsers.
      if (Date.now() - longPressedAt.current < 1000) return;
      const p = { x: e.clientX, y: e.clientY };
      const pos = toPercent(p);
      if (pos) onAddAt(pos, p);
    };

    const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
      if (!editing || !e.dataTransfer.types.includes(DEVICE_DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    };

    const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
      const id = e.dataTransfer.getData(DEVICE_DRAG_TYPE);
      if (!editing || !id) return;
      e.preventDefault();
      const pos = toPercent({ x: e.clientX, y: e.clientY });
      if (pos) onDropDevice(id, pos);
    };

    // Let the page scroll over an unzoomed plan in view mode; take every
    // gesture once zoomed, editing or placing.
    const touch =
      editing || placing || view.scale > 1 ? 'touch-none' : 'touch-pan-y';

    return (
      <div
        ref={setRef}
        className={cn(
          // overflow-clip, not -hidden: a hidden overflow still scrolls when
          // a marker near the edge takes focus, and then pointer → % is off.
          'relative aspect-[5/3] w-full select-none overflow-clip rounded-xl border border-border bg-muted/30',
          touch,
          placing && 'cursor-crosshair',
          !placing && view.scale > 1 && 'cursor-grab active:cursor-grabbing',
          className,
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endPointer(e, true)}
        onPointerCancel={(e) => endPointer(e, false)}
        onContextMenu={onContextMenu}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <div
          className="absolute inset-0 origin-top-left"
          style={{
            transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`,
          }}
        >
          {imageUrl ? (
            <img
              src={imageUrl}
              alt={imageAlt}
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            empty
          )}
          {children}
        </div>
      </div>
    );
  },
);
