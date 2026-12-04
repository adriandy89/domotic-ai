import { Box } from 'lucide-react';
import { useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { SidePanelLayout } from '../layout/SidePanelLayout';
import { sendDeviceCommand } from '../../lib/device-commands';
import { devicePermissions } from '../../lib/device-permissions';
import { planShapes } from '../../lib/home3d/plan-shapes';
import { markerState } from '../../lib/map-markers';
import { pingOf } from '../../lib/marker-ping';
import { useAuthStore } from '../../store/useAuthStore';
import { useDevicesStore, type Device } from '../../store/useDevicesStore';
import type { Home } from '../../store/useHomesStore';
import type { HomeLayoutDoc, RoomKind, Vec2 } from '../../vendor/home-layout';
import { RoomDeviceList } from '../home3d/RoomDeviceList';
import { Button } from '../ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { SegmentedControl } from '../ui/segmented-control';
import { DeviceMarker } from './DeviceMarker';
import { markerText } from './marker-text';
import { MarkerQuickActions, type Command } from './MarkerQuickActions';
import { PlanDetailsPanel } from './PlanSidePanel';
import { useDetailsReturn, useMarkerPing } from './useDeviceListLinks';

/** Distance (px) from a marker's top to its icon centre: the anchor. */
const MARKER_ANCHOR = 22;

/** Soft floor colours by room kind, the same in light and dark themes. */
const KIND_COLORS: Record<RoomKind, string> = {
  living: '#f59e0b',
  kitchen: '#ef4444',
  dining: '#f97316',
  bedroom: '#6366f1',
  bathroom: '#06b6d4',
  toilet: '#06b6d4',
  hall: '#a3a3a3',
  office: '#8b5cf6',
  laundry: '#14b8a6',
  storage: '#78716c',
  garage: '#64748b',
  terrace: '#22c55e',
  other: '#a3a3a3',
};

const points = (poly: Vec2[]) => poly.map(([x, z]) => `${x},${z}`).join(' ');

export interface DerivedPlanProps {
  home: Home;
  doc: HomeLayoutDoc;
  /** Opens the 3D tab, where the layout (and placements) are edited. */
  onOpen3D: () => void;
}

/**
 * The floor plan drawn from the home's 3D layout: a top view of one level
 * with its rooms, walls, doors and windows, and the live devices where they
 * were placed in 3D. Read only: placements are edited in 3D.
 */
export function DerivedPlan({ home, doc, onOpen3D }: DerivedPlanProps) {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const devicesById = useDevicesStore((s) => s.devices);
  const deviceIds = useDevicesStore((s) => s.devicesByHome[home.id]);
  const devicesData = useDevicesStore((s) => s.devicesData);
  const role = useAuthStore((s) => s.user?.role);
  const { canControl } = devicePermissions(role);
  const handleCommand = useMemo<Command | undefined>(
    () =>
      canControl
        ? (deviceId, command) => void sendDeviceCommand(t, deviceId, command)
        : undefined,
    [canControl, t],
  );
  // Only this home's devices: a placement of anything else draws nothing.
  const ownIds = useMemo(() => new Set(deviceIds ?? []), [deviceIds]);
  const homeDevices = useMemo(
    () =>
      (deviceIds ?? [])
        .map((id) => devicesById[id])
        .filter((d): d is Device => Boolean(d)),
    [deviceIds, devicesById],
  );

  const levels = useMemo(
    () => [...doc.levels].sort((a, b) => a.elevation - b.elevation),
    [doc.levels],
  );
  const [levelChoice, setLevelChoice] = useState<string | null>(null);
  const level = levels.find((l) => l.id === levelChoice) ?? levels[0];
  const [popoverId, setPopoverId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const { ping, firePing } = useMarkerPing();
  const detailsReturn = useDetailsReturn(panelRef);

  const shapes = useMemo(
    () => (level ? planShapes(doc, level.id) : null),
    [doc, level],
  );
  if (!level || !shapes) return null;

  const { viewBox: vb } = shapes;
  const left = (x: number) => `${((x - vb.x) / vb.width) * 100}%`;
  const top = (z: number) => `${((z - vb.y) / vb.height) * 100}%`;
  const area = (m2: number) =>
    m2.toLocaleString(i18n.language, { maximumFractionDigits: 1 });
  // A door's leaf and swing line, thin against the walls.
  const line = Math.max(vb.width, vb.height) / 400;

  const locate = (deviceId: string) => {
    const p = doc.devices.find((d) => d.deviceId === deviceId);
    if (!p) return;
    setDetailsId(null);
    setLevelChoice(p.levelId);
    firePing(deviceId);
    // Once the level is drawn, its marker is there to open.
    requestAnimationFrame(() => setPopoverId(deviceId));
  };

  /** The list's ›: the details in the panel; a marker shown rings. */
  const openDetailsFromList = (deviceId: string) => {
    detailsReturn.opened(deviceId, true);
    setPopoverId(null);
    setDetailsId(deviceId);
    firePing(deviceId);
  };

  const detailsDevice = detailsId ? devicesById[detailsId] : undefined;

  return (
    <SidePanelLayout
      panelRef={panelRef}
      reveal={detailsId}
      panel={
        <>
          {detailsDevice ? (
            <PlanDetailsPanel
              device={detailsDevice}
              deviceData={devicesData[detailsDevice.id]}
              onClose={() => {
                setDetailsId(null);
                detailsReturn.closed(detailsDevice.id);
              }}
              onCommand={handleCommand}
            />
          ) : (
            <RoomDeviceList
              doc={doc}
              devices={homeDevices}
              devicesData={devicesData}
              selectedId={popoverId}
              onLocate={locate}
              onCommand={handleCommand}
              onDetails={openDetailsFromList}
            />
          )}
        </>
      }
    >
      <section
        aria-label={t('map.derived.label')}
        className="flex min-w-0 flex-col gap-2 lg:min-h-0"
      >
        <div className="flex flex-wrap items-center gap-2">
          {levels.length > 1 && (
            <SegmentedControl
              size="sm"
              aria-label={t('home3d.toolbar.level')}
              value={level.id}
              onValueChange={(id) => {
                setLevelChoice(id);
                setPopoverId(null);
              }}
              options={levels.map((l) => ({ value: l.id, label: l.name }))}
            />
          )}
          <Button
            variant="outline"
            size="sm"
            className="ml-auto gap-1.5"
            onClick={onOpen3D}
          >
            <Box className="h-4 w-4" aria-hidden="true" />
            {t('map.derived.edit3d')}
          </Button>
        </div>
        {/* Never narrower than 36rem: a phone scrolls the plan sideways
            instead of piling the markers on top of each other. From lg up,
            the largest plan that fits the space left, centred. */}
        <div className="overflow-x-auto rounded-xl lg:flex lg:min-h-[20rem] lg:flex-1 lg:items-center-safe lg:justify-center-safe lg:overflow-auto lg:[container-type:size]">
          <div
            className="relative w-full min-w-[36rem] overflow-hidden rounded-xl border border-border bg-muted/40 lg:w-[min(100cqw,calc(100cqh*var(--plan-ratio)))] lg:shrink-0"
            style={
              {
                aspectRatio: `${vb.width} / ${vb.height}`,
                '--plan-ratio': vb.width / vb.height,
              } as CSSProperties
            }
          >
            <svg
              viewBox={`${vb.x} ${vb.y} ${vb.width} ${vb.height}`}
              className="absolute inset-0 h-full w-full text-foreground"
              role="img"
              aria-label={t('map.derived.imageAlt', {
                name: home.name,
                level: level.name,
              })}
            >
              {shapes.rooms.map((room) => (
                <polygon
                  key={room.id}
                  points={points(room.points)}
                  fill={KIND_COLORS[room.kind]}
                  fillOpacity={0.16}
                />
              ))}
              {shapes.walls.map((wall) =>
                wall.pieces.map((quad, i) => (
                  <polygon
                    key={`${wall.id}:${i}`}
                    points={points(quad)}
                    fill="currentColor"
                    fillOpacity={0.75}
                  />
                )),
              )}
              {shapes.openings.map((o) =>
                o.kind === 'window' ? (
                  <line
                    key={o.id}
                    x1={o.a[0]}
                    y1={o.a[1]}
                    x2={o.b[0]}
                    y2={o.b[1]}
                    stroke="currentColor"
                    strokeOpacity={0.45}
                    strokeWidth={o.thickness * 0.35}
                  />
                ) : o.swing ? (
                  <g
                    key={o.id}
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity={0.5}
                    strokeWidth={line}
                  >
                    <line
                      x1={o.swing.hinge[0]}
                      y1={o.swing.hinge[1]}
                      x2={o.swing.open[0]}
                      y2={o.swing.open[1]}
                    />
                    <path
                      strokeDasharray={`${line * 3} ${line * 3}`}
                      d={`M ${o.swing.closed[0]} ${o.swing.closed[1]} A ${o.swing.radius} ${o.swing.radius} 0 0 ${o.swing.sweep} ${o.swing.open[0]} ${o.swing.open[1]}`}
                    />
                  </g>
                ) : null,
              )}
            </svg>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
            >
              {shapes.rooms.map((room) => (
                <div
                  key={room.id}
                  className="absolute -translate-x-1/2 -translate-y-1/2 text-center leading-tight"
                  style={{ left: left(room.label[0]), top: top(room.label[1]) }}
                >
                  <p className="max-w-[8rem] truncate text-xs font-semibold text-foreground/80">
                    {room.name}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {t('home3d.room.area', { area: area(room.area) })}
                  </p>
                </div>
              ))}
            </div>
            {shapes.devices.map(({ deviceId, at }) => {
              const device = devicesById[deviceId];
              if (!device || !ownIds.has(deviceId)) return null;
              const data = devicesData[device.id]?.data ?? {};
              const state = markerState(device, data);
              const text = markerText(t, device, state);
              const open = popoverId === device.id;
              return (
                <div
                  key={device.id}
                  className="absolute"
                  style={{
                    left: left(at[0]),
                    top: top(at[1]),
                    zIndex: open ? 30 : 10,
                    transform: `translate(-50%, -${MARKER_ANCHOR}px)`,
                  }}
                >
                  <Popover
                    open={open}
                    onOpenChange={(next) =>
                      setPopoverId(next ? device.id : null)
                    }
                  >
                    <PopoverTrigger asChild>
                      <DeviceMarker
                        device={device}
                        state={state}
                        label={text.label}
                        chip={text.chip}
                        showName={false}
                        selected={open}
                        editing={false}
                        ping={pingOf(ping, device.id)}
                      />
                    </PopoverTrigger>
                    <PopoverContent
                      side="top"
                      className="w-64 p-3"
                      aria-labelledby={titleId}
                    >
                      <MarkerQuickActions
                        device={device}
                        data={data}
                        status={text.status}
                        titleId={titleId}
                        onCommand={handleCommand}
                        onDetails={() => {
                          detailsReturn.opened(device.id, false);
                          setPopoverId(null);
                          setDetailsId(device.id);
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                </div>
              );
            })}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t('map.derived.hint')}</p>
      </section>
    </SidePanelLayout>
  );
}
