import {
  Check,
  Image as ImageIcon,
  Maximize,
  Pencil,
  Tag,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as React from 'react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { getDeviceIcon } from '../../lib/device-capabilities';
import { sendDeviceCommand } from '../../lib/device-commands';
import {
  IDENTITY_VIEW,
  MAX_ZOOM,
  MIN_ZOOM,
  centerOn,
  clientToPercent,
  isInView,
  nudgePosition,
  withGrabOffset,
  zoomAt,
  type PlanView,
  type Point,
  type Size,
} from '../../lib/map-geometry';
import { markerState, splitPlacement } from '../../lib/map-markers';
import { pingOf } from '../../lib/marker-ping';
import { planPermissions } from '../../lib/plan-permissions';
import { devicePermissions } from '../../lib/device-permissions';
import { useAuthStore } from '../../store/useAuthStore';
import { useDevicesStore, type Device } from '../../store/useDevicesStore';
import type { Home } from '../../store/useHomesStore';
import { useHomesStore } from '../../store/useHomesStore';
import DeviceImage from '../device/DeviceImage';
import { SidePanelLayout } from '../layout/SidePanelLayout';
import { Button } from '../ui/button';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from '../ui/popover';
import { DeviceMarker } from './DeviceMarker';
import { MarkerQuickActions, type Command } from './MarkerQuickActions';
import { HomeImageSelector } from './HomeImageSelector';
import { markerText } from './marker-text';
import { PlanDetailsPanel, PlanDeviceList } from './PlanSidePanel';
import { PlanViewport } from './PlanViewport';
import { useDetailsReturn, useMarkerPing } from './useDeviceListLinks';
import { NUDGE_SAVE_DELAY_MS, usePlanActions } from './usePlanActions';

const SHOW_NAMES_KEY = 'plan-show-names';
/** Distance (px) from a marker's top to its icon centre: the anchor. */
const MARKER_ANCHOR = 22;
const ZOOM_STEP = 1.4;
/** How far (px) inside the edge a focused marker must show. */
const REVEAL_MARGIN = 24;

function readShowNames(): boolean {
  try {
    return localStorage.getItem(SHOW_NAMES_KEY) === '1';
  } catch {
    return false;
  }
}

interface HomeMapProps {
  home: Home;
}

/**
 * The 2D floor plan of a home: markers with live state over the plan image,
 * quick actions per device, and an edit mode to place, move (drag, arrow
 * keys) and remove devices, with undo. A side panel lists the devices on
 * and off the plan, or shows the selected one's full card.
 */
export function HomeMap({ home }: HomeMapProps) {
  const { t } = useTranslation();
  const devicesById = useDevicesStore((s) => s.devices);
  const devicesByHome = useDevicesStore((s) => s.devicesByHome);
  const devicesData = useDevicesStore((s) => s.devicesData);
  const updateHome = useHomesStore((s) => s.updateHome);
  const isDesktop = useMediaQuery('(min-width: 1024px)');

  const devices = useMemo(
    () =>
      (devicesByHome[home.id] ?? [])
        .map((id) => devicesById[id])
        .filter((d): d is Device => Boolean(d)),
    [devicesById, devicesByHome, home.id],
  );
  const { placed, unplaced } = useMemo(
    () => splitPlacement(devices),
    [devices],
  );

  const actions = usePlanActions();
  // Hide what the API would refuse for this role (it checks again).
  const role = useAuthStore((s) => s.user?.role);
  const { canEditPlan, canChangeImage } = planPermissions(role);
  const { canControl } = devicePermissions(role);
  const [editing, setEditing] = useState(false);
  const [showNames, setShowNames] = useState(readShowNames);
  const [view, setView] = useState<PlanView>(IDENTITY_VIEW);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [popoverId, setPopoverId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [addAt, setAddAt] = useState<{ pos: Point; client: Point } | null>(
    null,
  );
  const [dragPos, setDragPos] = useState<{ id: string; pos: Point } | null>(
    null,
  );
  const [showImageSelector, setShowImageSelector] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const { ping, firePing } = useMarkerPing();
  const detailsReturn = useDetailsReturn(panelRef);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const markerRefs = useRef(new Map<string, HTMLButtonElement>());
  const drag = useRef<{
    id: string;
    pointerId: number;
    start: Point;
    moved: boolean;
    /** Pointer minus marker point (%), where the marker was grabbed. */
    grab: Point;
  } | null>(null);
  const placeCenterRef = useRef<HTMLButtonElement>(null);
  const planAreaRef = useRef<HTMLDivElement>(null);
  // Focus to move once React has rendered the element (a new marker…).
  const focusAfterRender = useRef<(() => void) | null>(null);
  const hintId = useId();
  const addTitleId = useId();
  const popoverTitleId = useId();

  const placing = placingId ? devicesById[placingId] : undefined;
  const detailsDevice = detailsId ? devicesById[detailsId] : undefined;

  useEffect(() => {
    const focus = focusAfterRender.current;
    focusAfterRender.current = null;
    focus?.();
  });

  useEffect(() => {
    try {
      localStorage.setItem(SHOW_NAMES_KEY, showNames ? '1' : '0');
    } catch {
      // Storage unavailable: the choice lasts for this visit.
    }
  }, [showNames]);

  // Escape leaves place mode.
  useEffect(() => {
    if (!placingId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setPlacingId(null);
      focusAfterRender.current = () => editButtonRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [placingId]);

  // On narrow screens the panel sits under the plan: bring it into view.
  useEffect(() => {
    if (detailsId && !isDesktop)
      panelRef.current?.scrollIntoView({ block: 'start' });
  }, [detailsId, isDesktop]);

  const sendCommand = useCallback<Command>(
    (deviceId, command) => {
      void sendDeviceCommand(t, deviceId, command);
    },
    [t],
  );
  // A GUEST only views: no handler, so the controls render disabled.
  const handleCommand = canControl ? sendCommand : undefined;

  const toPercent = (p: Point) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    return rect ? clientToPercent(p, rect, view) : null;
  };

  const stopEditing = () => {
    setEditing(false);
    setPlacingId(null);
    setAddAt(null);
    actions.clearHistory();
  };

  const startPlacing = (id: string) => {
    setEditing(true);
    setPopoverId(null);
    setDetailsId(null);
    setPlacingId(id);
    // Keyboard users go on from the banner ("Place in the centre"); the
    // plan and the banner under it come into view together.
    focusAfterRender.current = () => {
      planAreaRef.current?.scrollIntoView({ block: 'nearest' });
      placeCenterRef.current?.focus({ preventScroll: true });
    };
  };

  function cancelPlacing() {
    setPlacingId(null);
    focusAfterRender.current = () => editButtonRef.current?.focus();
  }

  /** Place the device being placed, then hand it to the arrow keys. */
  const placeAt = (pos: Point) => {
    if (!placingId) return;
    const id = placingId;
    actions.placeDevice(id, pos);
    setSelectedId(id);
    setPlacingId(null);
    focusAfterRender.current = () =>
      markerRefs.current.get(id)?.focus({ preventScroll: true });
  };

  const placeAtCenter = () => {
    const rect = viewportRef.current?.getBoundingClientRect();
    const pos =
      rect &&
      clientToPercent(
        { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        rect,
        view,
      );
    if (pos) placeAt(pos);
  };

  /** A marker focused from the keyboard is panned into view when zoomed. */
  const revealMarker = (device: Device, el: HTMLElement) => {
    if (view.scale <= 1 || size.width === 0) return;
    if (!el.matches(':focus-visible')) return;
    const pos = { x: device.x ?? 0, y: device.y ?? 0 };
    if (!isInView(pos, size, view, REVEAL_MARGIN))
      setView(centerOn(view, pos, size));
  };

  const removeFromPlan = (id: string) => {
    actions.unplaceDevice(id);
    if (selectedId === id) setSelectedId(null);
  };

  /** A placed device picked in the list: its marker in view, ringing. */
  const showOnPlan = (device: Device) => {
    if (view.scale > 1 && size.width > 0)
      setView(centerOn(view, { x: device.x ?? 0, y: device.y ?? 0 }, size));
    firePing(device.id);
  };

  const locate = (id: string) => {
    const device = devicesById[id];
    if (!device) return;
    setSelectedId(id);
    showOnPlan(device);
    viewportRef.current?.scrollIntoView({ block: 'nearest' });
    markerRefs.current.get(id)?.focus({ preventScroll: true });
  };

  /** The list's ›: the details in the panel (they take the focus). */
  const openDetailsFromList = (id: string) => {
    const device = devicesById[id];
    if (!device) return;
    detailsReturn.opened(id, true);
    setPopoverId(null);
    setSelectedId(id);
    setDetailsId(id);
    if (device.show_on_map) showOnPlan(device);
  };

  const zoomBy = (factor: number) =>
    setView((v) =>
      zoomAt(v, factor, { x: size.width / 2, y: size.height / 2 }, size),
    );

  const onBackgroundTap = (pos: Point) => {
    if (placingId) {
      placeAt(pos);
      return;
    }
    setSelectedId(null);
  };

  // ── Marker drag (edit mode) ───────────────────────────────────────────────

  const onMarkerPointerDown = (
    id: string,
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // One marker at a time: a second finger must not take over the drag.
    if (drag.current) return;
    const device = devicesById[id];
    const at = toPercent({ x: e.clientX, y: e.clientY });
    if (!device || !at) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id,
      pointerId: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      moved: false,
      grab: { x: at.x - (device.x ?? 0), y: at.y - (device.y ?? 0) },
    };
    setSelectedId(id);
  };

  const onMarkerPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (
      !d.moved &&
      Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y) < 4
    )
      return;
    d.moved = true;
    const pos = toPercent({ x: e.clientX, y: e.clientY });
    if (pos) setDragPos({ id: d.id, pos: withGrabOffset(pos, d.grab) });
  };

  const onMarkerPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    if (d.moved) {
      const pos = toPercent({ x: e.clientX, y: e.clientY });
      if (pos) actions.moveDevice(d.id, withGrabOffset(pos, d.grab));
    }
    setDragPos(null);
  };

  const onMarkerPointerCancel = () => {
    drag.current = null;
    setDragPos(null);
  };

  const onMarkerKeyDown = (
    device: Device,
    e: React.KeyboardEvent<HTMLButtonElement>,
  ) => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeFromPlan(device.id);
      editButtonRef.current?.focus();
      return;
    }
    const next = nudgePosition(
      { x: device.x ?? 0, y: device.y ?? 0 },
      e.key,
      e.shiftKey,
    );
    if (!next) return;
    e.preventDefault();
    actions.moveDevice(device.id, next, NUDGE_SAVE_DELAY_MS);
  };

  // A zero-size anchor where the add menu was asked for.
  const addAnchor = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () =>
          DOMRect.fromRect({
            x: addAt?.client.x ?? 0,
            y: addAt?.client.y ?? 0,
            width: 0,
            height: 0,
          }),
      },
    }),
    [addAt],
  );

  const hint = editing ? t('map.hint.edit') : t('map.hint.view');

  const sidePanel = (
    <>
      {detailsDevice && (
        <PlanDetailsPanel
          device={detailsDevice}
          deviceData={devicesData[detailsDevice.id]}
          onClose={() => {
            const id = detailsDevice.id;
            setDetailsId(null);
            // Back to the list row or the marker it was opened from.
            if (!detailsReturn.closed(id))
              markerRefs.current.get(id)?.focus({ preventScroll: true });
          }}
          onRemove={
            canEditPlan
              ? (id) => {
                  removeFromPlan(id);
                  setDetailsId(null);
                  editButtonRef.current?.focus();
                }
              : undefined
          }
          onCommand={handleCommand}
        />
      )}
      {/* Kept while the details show: back from them, the search and the
          row are still there. */}
      <div hidden={Boolean(detailsDevice)}>
        <PlanDeviceList
          devices={devices}
          devicesData={devicesData}
          editing={editing}
          selectedId={selectedId}
          onLocate={locate}
          onPlace={canEditPlan ? startPlacing : undefined}
          onRemove={removeFromPlan}
          onCommand={handleCommand}
          onDetails={openDetailsFromList}
        />
      </div>
    </>
  );

  return (
    <>
      <SidePanelLayout
        panelRef={panelRef}
        reveal={detailsId ?? (editing ? 'edit' : null)}
        panel={sidePanel}
      >
        <section
          aria-label={t('map.plan.label')}
          className="flex min-w-0 flex-col gap-2 lg:min-h-0"
        >
          <div
            role="group"
            aria-label={t('map.toolbar.label')}
            className="flex flex-wrap items-center gap-2"
          >
            {canEditPlan && (
              <Button
                ref={editButtonRef}
                variant={editing ? 'default' : 'outline'}
                size="sm"
                onClick={() => (editing ? stopEditing() : setEditing(true))}
              >
                {editing ? (
                  <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
                ) : (
                  <Pencil className="mr-1.5 h-4 w-4" aria-hidden="true" />
                )}
                {editing ? t('map.toolbar.done') : t('map.toolbar.edit')}
              </Button>
            )}
            {editing && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={actions.undo}
                  disabled={!actions.canUndo}
                >
                  <Undo2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  {t('map.toolbar.undo')}
                </Button>
                {canChangeImage && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowImageSelector(true)}
                  >
                    <ImageIcon className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {t('map.toolbar.changeImage')}
                  </Button>
                )}
              </>
            )}
            <div className="ml-auto flex items-center gap-1">
              <Button
                variant={showNames ? 'secondary' : 'ghost'}
                size="sm"
                aria-pressed={showNames}
                aria-label={t('map.toolbar.names')}
                title={t('map.toolbar.names')}
                onClick={() => setShowNames((v) => !v)}
              >
                <Tag className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9"
                aria-label={t('map.toolbar.zoomOut')}
                title={t('map.toolbar.zoomOut')}
                disabled={view.scale <= MIN_ZOOM}
                onClick={() => zoomBy(1 / ZOOM_STEP)}
              >
                <ZoomOut className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9"
                aria-label={t('map.toolbar.zoomIn')}
                title={t('map.toolbar.zoomIn')}
                disabled={view.scale >= MAX_ZOOM}
                onClick={() => zoomBy(ZOOM_STEP)}
              >
                <ZoomIn className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9"
                aria-label={t('map.toolbar.fit')}
                title={t('map.toolbar.fit')}
                disabled={view.scale === 1}
                onClick={() => setView(IDENTITY_VIEW)}
              >
                <Maximize className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div ref={planAreaRef} className="flex flex-col lg:min-h-0 lg:flex-1">
            {/* From lg up, the largest 5:3 plan that fits the space left,
                centred. */}
            <div className="lg:flex lg:min-h-[20rem] lg:flex-1 lg:items-center-safe lg:justify-center-safe lg:[container-type:size]">
              <PlanViewport
                ref={viewportRef}
                className="lg:w-[min(100cqw,calc(100cqh*5/3))] lg:shrink-0"
                imageUrl={home.image}
                imageAlt={t('map.plan.imageAlt', { name: home.name })}
                view={view}
                onViewChange={setView}
                onSizeChange={setSize}
                editing={editing}
                placing={!!placing}
                onBackgroundTap={onBackgroundTap}
                onAddAt={(pos, client) => setAddAt({ pos, client })}
                onDropDevice={(id, pos) => {
                  // The drag payload can come from anywhere (another tab, another
                  // home): only this home's unplaced devices may land here.
                  if (!unplaced.some((d) => d.id === id)) return;
                  actions.placeDevice(id, pos);
                  setSelectedId(id);
                }}
                isBusy={() => drag.current !== null}
                empty={
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-muted-foreground">
                    <ImageIcon className="h-8 w-8" aria-hidden="true" />
                    <p>{t('map.plan.noImage')}</p>
                    {canChangeImage && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setShowImageSelector(true)}
                      >
                        {t('map.plan.chooseImage')}
                      </Button>
                    )}
                  </div>
                }
              >
                {placed.map((device) => {
                  const data = devicesData[device.id]?.data ?? {};
                  const state = markerState(device, data);
                  const text = markerText(t, device, state);
                  const dragging = dragPos?.id === device.id;
                  const pos = dragging
                    ? dragPos.pos
                    : { x: device.x ?? 0, y: device.y ?? 0 };
                  const selected = selectedId === device.id;
                  const marker = (
                    <DeviceMarker
                      ref={(el) => {
                        if (el) markerRefs.current.set(device.id, el);
                        else markerRefs.current.delete(device.id);
                      }}
                      device={device}
                      state={state}
                      label={text.label}
                      chip={text.chip}
                      showName={showNames}
                      selected={selected}
                      editing={editing}
                      dragging={dragging}
                      ping={pingOf(ping, device.id)}
                      aria-describedby={editing ? hintId : undefined}
                      onFocus={(e) => {
                        if (editing) setSelectedId(device.id);
                        revealMarker(device, e.currentTarget);
                      }}
                      {...(editing && {
                        onPointerDown: (e) => onMarkerPointerDown(device.id, e),
                        onPointerMove: onMarkerPointerMove,
                        onPointerUp: onMarkerPointerUp,
                        onPointerCancel: onMarkerPointerCancel,
                        onKeyDown: (e) => onMarkerKeyDown(device, e),
                      })}
                    />
                  );
                  return (
                    <div
                      key={device.id}
                      data-marker
                      className="absolute"
                      style={{
                        left: `${pos.x}%`,
                        top: `${pos.y}%`,
                        zIndex: selected || dragging ? 30 : 10,
                        // The icon centre sits on the stored point; markers keep
                        // their size whatever the zoom.
                        transform: `translate(-50%, -${MARKER_ANCHOR}px) scale(${1 / view.scale})`,
                        transformOrigin: `50% ${MARKER_ANCHOR}px`,
                      }}
                    >
                      {editing ? (
                        marker
                      ) : (
                        <Popover
                          open={popoverId === device.id}
                          onOpenChange={(open) => {
                            setPopoverId(open ? device.id : null);
                            if (open) setSelectedId(device.id);
                          }}
                        >
                          <PopoverTrigger asChild>{marker}</PopoverTrigger>
                          <PopoverContent
                            side="top"
                            className="w-64 p-3"
                            aria-labelledby={popoverTitleId}
                          >
                            <MarkerQuickActions
                              device={device}
                              data={data}
                              status={text.status}
                              titleId={popoverTitleId}
                              onCommand={handleCommand}
                              onDetails={() => {
                                detailsReturn.opened(device.id, false);
                                setPopoverId(null);
                                setDetailsId(device.id);
                              }}
                            />
                          </PopoverContent>
                        </Popover>
                      )}
                    </div>
                  );
                })}
              </PlanViewport>
            </div>
            {/* Under the plan, not above it: the plan must not move under
              the finger that is about to place the device. */}
            {placing && (
              <div
                role="status"
                className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-sm text-foreground"
              >
                <span>
                  {t('map.hint.placing', {
                    name: placing.name || placing.unique_id,
                  })}
                </span>
                <div className="flex shrink-0 gap-1">
                  <Button
                    ref={placeCenterRef}
                    variant="outline"
                    size="sm"
                    onClick={placeAtCenter}
                  >
                    {t('map.placeCenter')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={cancelPlacing}>
                    {t('map.cancel')}
                  </Button>
                </div>
              </div>
            )}
          </div>

          <p id={hintId} className="text-xs text-muted-foreground">
            {hint}
          </p>
        </section>
      </SidePanelLayout>

      {/* Edit mode: long-press or right-click an empty spot. */}
      <Popover
        open={!!addAt}
        onOpenChange={(open) => {
          if (!open) setAddAt(null);
        }}
      >
        <PopoverAnchor virtualRef={addAnchor} />
        <PopoverContent
          align="start"
          className="w-64 p-2"
          aria-labelledby={addTitleId}
        >
          <p
            id={addTitleId}
            className="px-2 py-1 text-sm font-semibold text-foreground"
          >
            {t('map.add.title')}
          </p>
          {unplaced.length === 0 ? (
            <p className="px-2 py-3 text-sm text-muted-foreground">
              {t('map.add.none')}
            </p>
          ) : (
            <ul className="max-h-64 overflow-y-auto">
              {unplaced.map((device) => (
                <li key={device.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                    onClick={() => {
                      if (addAt) actions.placeDevice(device.id, addAt.pos);
                      setSelectedId(device.id);
                      setAddAt(null);
                    }}
                  >
                    <DeviceImage
                      device={device}
                      className="h-7 w-7 shrink-0 rounded-md"
                      FallbackIcon={getDeviceIcon(device)}
                    />
                    <span className="truncate">
                      {device.name || device.unique_id}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </PopoverContent>
      </Popover>

      <HomeImageSelector
        homeId={home.id}
        currentImage={home.image}
        isOpen={showImageSelector}
        onClose={() => setShowImageSelector(false)}
        onImageChange={(image) => updateHome(home.id, { image })}
      />
    </>
  );
}
