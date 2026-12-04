import { Canvas } from '@react-three/fiber';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { SidePanelLayout } from '../layout/SidePanelLayout';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { sendDeviceCommand } from '../../lib/device-commands';
import { devicePermissions } from '../../lib/device-permissions';
import { rotateAzimuth, type Vec3 } from '../../lib/home3d/camera';
import { readWallMode, type WallMode } from '../../lib/home3d/cutaway';
import { deviceKind } from '../../lib/home3d/device-kind';
import { lensView, type Lens } from '../../lib/home3d/lenses';
import { replayData, replayFrameTime } from '../../lib/home3d/replay';
import { liveEffects } from '../../lib/home3d/live-effects';
import { mixHex } from '../../lib/home3d/colors';
import { diffDocs } from '../../lib/home3d/ghost-diff';
import {
  itemBoxes,
  placementToWorld,
  wallBoxes,
  type SceneBox,
} from '../../lib/home3d/scene-boxes';
import { cn } from '../../lib/utils';
import { useAssistantStore } from '../../store/useAssistantStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useDevicesStore, type Device } from '../../store/useDevicesStore';
import type { Home } from '../../store/useHomesStore';
import {
  isDirty,
  useLayoutEditorStore,
  type EditorMode,
} from '../../store/useLayoutEditorStore';
import { useReplayStore } from '../../store/useReplayStore';
import { centroid, polygonBounds } from '../../vendor/home-layout';
import type { HomeLayoutDoc } from '../../vendor/home-layout';
import type { Command } from '../map/MarkerQuickActions';
import { PlanDetailsPanel } from '../map/PlanSidePanel';
import { useDetailsReturn, useMarkerPing } from '../map/useDeviceListLinks';
import { DeviceChips } from './DeviceChips';
import { LensLegend, LensRoomLabels } from './LensOverlay';
import { ReplayBar } from './ReplayBar';
import { EditorModeBar } from './editor/EditorModeBar';
import { EditorPanel } from './editor/EditorPanel';
import { SaveBar } from './editor/SaveBar';
import { useEditorShortcuts } from './editor/useEditorShortcuts';
import { useEditorTools } from './editor/useEditorTools';
import { RoomCard } from './RoomCard';
import { RoomDeviceList } from './RoomDeviceList';
import { BakedShadows } from './scene/BakedShadows';
import {
  CameraRig,
  ZOOM_STEP,
  type RigApi,
  type RigFocus,
} from './scene/CameraRig';
import { ChipProjector, type ChipAnchor } from './scene/ChipProjector';
import { DeviceLights } from './scene/DeviceLights';
import { FloorPointer } from './scene/FloorPointer';
import { Ghosts } from './scene/Ghosts';
import { LevelMeshes } from './scene/LevelMeshes';
import { useStableSet } from './useStableSet';
import { useThemePalette } from './useThemePalette';
import { ViewerControls } from './ViewerControls';

const WALLS_KEY = 'home3d-walls';

function readStoredWallMode(): WallMode {
  try {
    return readWallMode(localStorage.getItem(WALLS_KEY));
  } catch {
    return 'cutaway';
  }
}

export interface Home3DViewerProps {
  home: Home;
  doc: HomeLayoutDoc;
  /** The template preview: look only, no devices to open, nothing saved. */
  preview?: boolean;
  /** The user may edit (MANAGER, ADMIN): the mode bar and the editor. */
  editable?: boolean;
}

/** What the camera frames on a level with no rooms yet (8 × 8 m). */
const EMPTY_BOUNDS = { minX: -4, maxX: 4, minZ: -4, maxZ: 4 };

const NO_KEYS: ReadonlySet<string> = new Set();

/** Lens room labels sit this far (m) over the floor. */
const LABEL_LIFT = 0.3;

/**
 * The 3D "dollhouse" of a home: an isometric view of one level (those below
 * faded), walls up, cut away or down, furniture and live devices. Beside it,
 * the devices by room, a room's card or a device's details.
 */
export default function Home3DViewer({
  home,
  doc,
  preview = false,
  editable = false,
}: Home3DViewerProps) {
  const { t } = useTranslation();
  const palette = useThemePalette();
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const hintId = useId();
  const rig = useRef<RigApi>(null);
  const chipRefs = useRef(new Map<string, HTMLElement>());
  const lensLabelRefs = useRef(new Map<string, HTMLElement>());
  const labelRef = useRef<HTMLDivElement>(null);

  const session = useLayoutEditorStore((s) =>
    editable && !preview ? s.sessions[home.id] : undefined,
  );
  const mode: EditorMode = session?.mode ?? 'view';
  const editing = mode !== 'view';
  const assisting = mode === 'assistant';
  const editor = useLayoutEditorStore.getState;
  // The design assistant at work, or its suggestion awaiting review: the
  // scene shows it, and nothing else may change the draft meanwhile.
  const turn = useAssistantStore((s) =>
    session ? s.sessions[home.id] : undefined,
  );
  const suggesting = !!turn && turn.phase !== 'idle';

  // The replay belongs to the view: editing (or leaving) closes it.
  useEffect(() => {
    const replays = useReplayStore.getState();
    if (editing && replays.homeId === home.id) replays.close();
  }, [editing, home.id]);
  useEffect(
    () => () => {
      const replays = useReplayStore.getState();
      if (replays.homeId === home.id) replays.close();
    },
    [home.id],
  );

  // In an edit mode the floating chat steps aside (one assistant at a time).
  useEffect(() => {
    if (!editing) return;
    const store = useLayoutEditorStore.getState();
    store.setOnScreen(home.id);
    return () => store.setOnScreen(null);
  }, [editing, home.id]);

  const devicesById = useDevicesStore((s) => s.devices);
  const deviceIds = useDevicesStore((s) => s.devicesByHome[home.id]);
  const liveData = useDevicesStore((s) => s.devicesData);
  // The replay of the last day, while its bar is open on this home: the
  // scene shows the moment chosen, and nothing can be controlled.
  const replaying = useReplayStore((s) => s.homeId === home.id);
  const replay = useReplayStore((s) =>
    s.homeId === home.id && s.status === 'ready' ? s.replay : null,
  );
  // The moment whose scene is shown: it only moves when something changed,
  // so the player's ticks do not redraw the whole view.
  const frameTime = useReplayStore((s) =>
    replay ? replayFrameTime(replay, s.time) : 0,
  );
  const devicesData = useMemo(
    () => (replay ? replayData(replay, frameTime, liveData) : liveData),
    [replay, frameTime, liveData],
  );
  const role = useAuthStore((s) => s.user?.role);
  const { canControl } = devicePermissions(role);
  const handleCommand = useMemo<Command | undefined>(
    () =>
      canControl && !replaying
        ? (deviceId, command) => void sendDeviceCommand(t, deviceId, command)
        : undefined,
    [canControl, replaying, t],
  );
  // Only this home's devices: a placement of anything else draws nothing.
  const homeDevices = useMemo(
    () =>
      (deviceIds ?? [])
        .map((id) => devicesById[id])
        .filter((d): d is Device => Boolean(d)),
    [deviceIds, devicesById],
  );
  const devices = useMemo(
    () => Object.fromEntries(homeDevices.map((d) => [d.id, d])),
    [homeDevices],
  );

  const levels = useMemo(
    () => [...doc.levels].sort((a, b) => a.elevation - b.elevation),
    [doc.levels],
  );
  const [levelChoice, setLevelChoice] = useState<string | null>(null);
  const level = levels.find((l) => l.id === levelChoice) ?? levels[0];

  const kindOf = useCallback(
    (id: string) => (devices[id] ? deviceKind(devices[id]) : undefined),
    [devices],
  );
  const tools = useEditorTools({
    homeId: home.id,
    session,
    level,
    kindOf,
    labelRef,
  });
  useEditorShortcuts(home.id, editing && !assisting, tools.consume);
  const [azimuth, setAzimuth] = useState(0);
  const [wallMode, setWallModeState] = useState<WallMode>(() =>
    preview ? 'cutaway' : readStoredWallMode(),
  );
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [popoverId, setPopoverId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const { ping, firePing } = useMarkerPing();
  const detailsReturn = useDetailsReturn(panelRef);
  // A device to bring to the middle, once its level is shown and framed.
  const [focus, setFocus] = useState<RigFocus | null>(null);
  // What the home is coloured by: only while viewing (editing shows the
  // design itself).
  const [lens, setLens] = useState<Lens>('off');
  const activeLens: Lens = !preview && mode === 'view' ? lens : 'off';

  const setWallMode = (mode: WallMode) => {
    setWallModeState(mode);
    if (preview) return;
    try {
      localStorage.setItem(WALLS_KEY, mode);
    } catch {
      // Storage unavailable: the choice lasts for this visit.
    }
  };

  const shown = useMemo(
    () => levels.filter((l) => l.elevation <= (level?.elevation ?? 0)),
    [levels, level],
  );

  // What the camera frames: the rooms of the shown levels.
  const box = useMemo<{ min: Vec3; max: Vec3 }>(() => {
    const ids = new Set(shown.map((l) => l.id));
    const points = doc.rooms
      .filter((r) => ids.has(r.levelId))
      .flatMap((r) => r.polygon);
    const b = points.length ? polygonBounds(points) : EMPTY_BOUNDS;
    const floor = level?.elevation ?? 0;
    return {
      min: [b.minX, floor, b.minZ],
      max: [b.maxX, floor + (level?.height ?? 2.6), b.maxZ],
    };
  }, [doc.rooms, shown, level]);
  const center: [number, number] = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  // Viewing: framed again when the home changes. Editing: only per level,
  // so drawing never moves the camera.
  const frameKey = editing
    ? `edit|${level?.id}`
    : `${level?.id}|${box.min.join()}|${box.max.join()}`;

  // The shadow plane covers the whole home on every level: its size never
  // changes with the level, so its render targets are made once.
  const shadowArea = useMemo(() => {
    const points = doc.rooms.flatMap((r) => r.polygon);
    const b = points.length ? polygonBounds(points) : EMPTY_BOUNDS;
    return {
      x: (b.minX + b.maxX) / 2,
      z: (b.minZ + b.maxZ) / 2,
      scale: Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 1.3 + 2,
    };
  }, [doc.rooms]);

  // In world coordinates: a placement's height is above its own floor.
  const placements = useMemo(
    () =>
      level
        ? doc.devices
            .filter((p) => p.levelId === level.id && devices[p.deviceId])
            .map((p) => placementToWorld(p, level.elevation))
        : [],
    [doc.devices, level, devices],
  );
  // What the suggestion changes, against the draft it started from.
  const suggestedFrom = suggesting ? (turn?.base ?? null) : null;
  const suggested =
    suggesting && turn?.compare === 'after' ? (turn.preview ?? null) : null;
  const diff = useMemo(
    () =>
      suggestedFrom && suggested ? diffDocs(suggestedFrom, suggested) : null,
    [suggestedFrom, suggested],
  );
  const removedBoxes = useMemo<SceneBox[]>(() => {
    const base = suggestedFrom;
    if (!diff || !base || !level || diff.removed.size === 0) return [];
    return [
      ...base.walls
        .filter(
          (w) => w.levelId === level.id && diff.removed.has(`wall:${w.id}`),
        )
        .flatMap((w) =>
          wallBoxes(w, level.height, w.height ?? level.height, level.elevation),
        ),
      ...base.items
        .filter(
          (i) => i.levelId === level.id && diff.removed.has(`item:${i.id}`),
        )
        .flatMap((i) => itemBoxes(i, level.elevation).map((p) => p.box)),
    ];
  }, [diff, suggestedFrom, level]);
  const suggestedKeys = useMemo<ReadonlySet<string>>(
    () => (diff ? new Set([...diff.added, ...diff.moved]) : NO_KEYS),
    [diff],
  );

  const fx = useMemo(
    () =>
      level
        ? liveEffects(doc, level.id, devices, devicesData)
        : {
            openDoors: new Set<string>(),
            alertRooms: new Set<string>(),
            motionRooms: new Set<string>(),
          },
    [doc, level, devices, devicesData],
  );
  // Every reading makes new sets: keep the old ones while nothing changed,
  // so the meshes (and the baked shadows) are not rebuilt.
  const openDoors = useStableSet(fx.openDoors);
  const alertRooms = useStableSet(fx.alertRooms);
  const motionRooms = useStableSet(fx.motionRooms);
  const openDoorsKey = [...openDoors].sort().join(',');

  const lensed = useMemo(
    () =>
      lensView(
        level ? activeLens : 'off',
        doc,
        level?.id ?? '',
        devices,
        devicesData,
      ),
    [activeLens, doc, level, devices, devicesData],
  );
  // A reading that changes no colour keeps the floors as they are.
  const roomColorsKey = [...lensed.rooms]
    .map(([id, m]) => `${id}\t${m.color}`)
    .sort()
    .join('\n');
  const roomColors = useMemo<ReadonlyMap<string, string>>(
    () =>
      new Map(
        roomColorsKey
          ? roomColorsKey
              .split('\n')
              .map((line) => line.split('\t') as [string, string])
          : [],
      ),
    [roomColorsKey],
  );
  const chipAnchors = useMemo<ChipAnchor[]>(
    () => placements.map((p) => ({ id: p.deviceId, position: p.position })),
    [placements],
  );
  const labelAnchors = useMemo<ChipAnchor[]>(() => {
    if (!level || roomColors.size === 0) return [];
    return doc.rooms
      .filter((r) => r.levelId === level.id && roomColors.has(r.id))
      .map((r) => {
        const [x, z] = centroid(r.polygon);
        return { id: r.id, position: [x, level.elevation, z] as const };
      });
  }, [doc.rooms, level, roomColors]);

  // The view moved: a popover would point at where its device was.
  const onMove = useCallback(() => setPopoverId(null), []);

  const locate = (deviceId: string) => {
    const p = doc.devices.find((d) => d.deviceId === deviceId);
    if (!p) return;
    setDetailsId(null);
    if (p.levelId !== level?.id) setLevelChoice(p.levelId);
    // The rig centres it after re-framing the new level, then reports back.
    setFocus({ deviceId, x: p.position[0], z: p.position[2] });
  };

  // Centred: its chip rings and opens its popover once the chips have
  // followed (next frame).
  const onFocused = useCallback(
    (f: RigFocus) => {
      setFocus(null);
      firePing(f.deviceId);
      requestAnimationFrame(() => setPopoverId(f.deviceId));
    },
    [firePing],
  );

  /**
   * A list's › (the home's or a room's): the details in the panel; closing
   * them goes back to that list. A chip in view rings.
   */
  const openDetailsFromList = (deviceId: string) => {
    detailsReturn.opened(deviceId, true);
    setPopoverId(null);
    setDetailsId(deviceId);
    firePing(deviceId);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return; // Not while on a chip.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const api = rig.current;
    const actions: Record<string, () => void> = {
      q: () => setAzimuth((a) => rotateAzimuth(a, -1)),
      e: () => setAzimuth((a) => rotateAzimuth(a, 1)),
      '+': () => api?.zoomBy(ZOOM_STEP),
      '=': () => api?.zoomBy(ZOOM_STEP),
      '-': () => api?.zoomBy(1 / ZOOM_STEP),
      '0': () => api?.fit(),
      ArrowLeft: () => api?.pan(-1, 0),
      ArrowRight: () => api?.pan(1, 0),
      ArrowUp: () => api?.pan(0, 1),
      ArrowDown: () => api?.pan(0, -1),
    };
    const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!action) return;
    e.preventDefault();
    action();
  };

  if (!level) return null;

  const detailsDevice = detailsId ? devices[detailsId] : undefined;
  // Motion shows as a soft accent on the floor (no animation: it would
  // keep the GPU busy for as long as someone is in the room).
  const motionTint = mixHex(palette.accent, palette.background, 0.4);

  const selection = session?.selection ?? null;
  const showChips = !preview && (mode === 'view' || mode === 'devices');

  // From lg up the canvas takes the height left under its toolbars (the
  // camera re-frames on resize). A template preview keeps its proportions.
  const fill = !preview;
  const scene = (
    <div className={cn('flex min-w-0 flex-col gap-2', fill && 'lg:min-h-0')}>
      {session && (
        <EditorModeBar
          mode={mode}
          disabled={suggesting}
          onMode={(m) => {
            editor().setMode(home.id, m);
            setSelectedRoomId(null);
            setDetailsId(null);
            setPopoverId(null);
          }}
        />
      )}
      {session && (editing || isDirty(session)) && (
        <SaveBar homeId={home.id} locked={suggesting} />
      )}
      <ViewerControls
        onRotate={(step) => setAzimuth((a) => rotateAzimuth(a, step))}
        onZoom={(dir) =>
          rig.current?.zoomBy(dir > 0 ? ZOOM_STEP : 1 / ZOOM_STEP)
        }
        onFit={() => rig.current?.fit()}
        wallMode={wallMode}
        onWallMode={setWallMode}
        levels={levels}
        levelId={level.id}
        onLevel={(id) => {
          setLevelChoice(id);
          setSelectedRoomId(null);
          setPopoverId(null);
        }}
        lens={lens}
        onLens={preview || editing ? undefined : setLens}
        replaying={replaying}
        onReplay={
          preview || editing
            ? undefined
            : () => {
                const replays = useReplayStore.getState();
                if (replaying) replays.close();
                else {
                  setPopoverId(null);
                  void replays.open(home.id);
                }
              }
        }
      />
      {replaying && <ReplayBar homeId={home.id} />}
      <div
        role="application"
        tabIndex={0}
        aria-label={t('home3d.canvasLabel', { name: home.name })}
        aria-describedby={hintId}
        onKeyDown={onKeyDown}
        style={{ cursor: tools.cursor }}
        className={cn(
          'relative aspect-[4/3] w-full touch-none overflow-hidden rounded-xl border border-border bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:aspect-[5/3]',
          fill && 'lg:aspect-auto lg:min-h-[20rem] lg:flex-1',
        )}
      >
        <Canvas
          orthographic
          frameloop="demand"
          dpr={[1, 1.5]}
          camera={{ position: [40, 40, 40], zoom: 20, near: 0.1, far: 400 }}
        >
          <hemisphereLight
            args={[palette.sky, palette.ground, palette.dark ? 1.7 : 2]}
          />
          <directionalLight
            position={[center[0] + 8, level.elevation + 18, center[1] + 12]}
            intensity={palette.dark ? 1.1 : 1.5}
          />
          <CameraRig
            apiRef={rig}
            azimuth={azimuth}
            box={box}
            frameKey={frameKey}
            editing={editing}
            reducedMotion={reducedMotion}
            onMove={onMove}
            focus={focus}
            onFocused={onFocused}
          />
          {editing && session && !assisting && (
            <FloorPointer
              elevation={level.elevation}
              accept={tools.accept}
              track={tools.track}
              onEvent={tools.onEvent}
            />
          )}
          {removedBoxes.length > 0 && (
            <Ghosts
              boxes={removedBoxes}
              ok={false}
              accent={palette.accent}
              alert={palette.alert}
            />
          )}
          {tools.ghost && (
            <Ghosts
              boxes={tools.ghost.boxes}
              ok={tools.ghost.ok}
              accent={palette.accent}
              alert={palette.alert}
            />
          )}
          {shown.map((l) => (
            <LevelMeshes
              key={l.id}
              doc={doc}
              level={l}
              wallMode={wallMode}
              azimuth={azimuth}
              palette={palette}
              dim={l.id !== level.id}
              selectedRoomId={
                editing
                  ? selection?.kind === 'room'
                    ? selection.id
                    : null
                  : selectedRoomId
              }
              onRoomClick={
                // Editing, FloorPointer picks (see useEditorTools); talking
                // to the assistant, a room is what "this" means, one of
                // the suggestion's too (the doc shown).
                preview || l.id !== level.id
                  ? undefined
                  : assisting
                    ? turn?.phase === 'running'
                      ? undefined
                      : (id) =>
                          editor().select(home.id, { kind: 'room', id }, doc)
                    : editing
                      ? undefined
                      : (id) => {
                          setSelectedRoomId(id);
                          setDetailsId(null);
                        }
              }
              pickable={editing && !assisting && l.id === level.id}
              selectedKeys={
                l.id !== level.id
                  ? undefined
                  : assisting
                    ? suggestedKeys
                    : tools.selectedKeys
              }
              alertKeys={
                l.id === level.id && !assisting ? tools.alertKeys : undefined
              }
              openDoors={l.id === level.id ? openDoors : undefined}
              alertRooms={l.id === level.id ? alertRooms : undefined}
              tintRooms={
                l.id !== level.id
                  ? undefined
                  : diff && diff.addedRooms.size > 0
                    ? diff.addedRooms
                    : motionRooms
              }
              tint={motionTint}
              roomColors={l.id === level.id ? roomColors : undefined}
            />
          ))}
          <DeviceLights
            placements={placements}
            devices={devices}
            devicesData={devicesData}
            dark={palette.dark}
          />
          {showChips && (
            <ChipProjector chips={chipRefs} anchors={chipAnchors} />
          )}
          {labelAnchors.length > 0 && (
            <ChipProjector
              chips={lensLabelRefs}
              anchors={labelAnchors}
              lift={LABEL_LIFT}
            />
          )}
          <BakedShadows
            x={shadowArea.x}
            y={level.elevation + 0.005}
            z={shadowArea.z}
            scale={shadowArea.scale}
            opacity={palette.dark ? 0.55 : 0.4}
            bake={`${level.id}|${wallMode}|${azimuth}|${openDoorsKey}`}
            // A drag preview is not baked: only what is committed (or the
            // assistant's suggestion, while it is shown).
            layout={suggesting ? doc : (session?.doc ?? doc)}
          />
        </Canvas>
        <div
          ref={labelRef}
          hidden={!tools.label}
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 z-10 whitespace-nowrap rounded-md border border-border bg-popover/95 px-1.5 py-0.5 text-xs font-medium text-popover-foreground shadow-sm"
        >
          {tools.label}
        </div>
        {activeLens !== 'off' && (
          <LensRoomLabels view={lensed} labelRefs={lensLabelRefs} />
        )}
        {showChips && (
          <DeviceChips
            placements={placements}
            devices={devices}
            devicesData={devicesData}
            chipRefs={chipRefs}
            popoverId={popoverId}
            onPopover={setPopoverId}
            ping={ping}
            onCommand={handleCommand}
            onDetails={(id) => {
              detailsReturn.opened(id, false);
              setSelectedRoomId(null);
              setDetailsId(id);
            }}
            {...(mode === 'devices'
              ? {
                  onSelect: (id: string) =>
                    editor().select(home.id, { kind: 'device', id }),
                  selectedId:
                    selection?.kind === 'device' ? selection.id : null,
                }
              : {})}
            lensMarks={activeLens !== 'off' ? lensed.devices : undefined}
          />
        )}
        <LensLegend lens={activeLens} view={lensed} />
      </div>
      <p id={hintId} className="text-xs text-muted-foreground">
        {assisting
          ? t('home3d.assistant.canvasHint')
          : editing
            ? t('home3d.edit.canvasHint')
            : t('home3d.hint')}
      </p>
    </div>
  );

  if (preview) return scene;

  return (
    <SidePanelLayout
      panelRef={panelRef}
      reveal={editing ? `edit:${mode}` : (detailsId ?? selectedRoomId)}
      panel={
        <>
          {editing && session ? (
            <EditorPanel
              homeId={home.id}
              mode={mode}
              session={session}
              level={level}
              devices={homeDevices}
              onLevel={(id) => {
                setLevelChoice(id);
                setPopoverId(null);
              }}
            />
          ) : detailsDevice ? (
            <PlanDetailsPanel
              device={detailsDevice}
              deviceData={devicesData[detailsDevice.id]}
              onClose={() => {
                setDetailsId(null);
                detailsReturn.closed(detailsDevice.id);
              }}
              onCommand={handleCommand}
            />
          ) : selectedRoomId ? (
            <RoomCard
              doc={doc}
              roomId={selectedRoomId}
              devices={devices}
              devicesData={devicesData}
              onCommand={handleCommand}
              onLocate={locate}
              onDetails={openDetailsFromList}
              onClose={() => setSelectedRoomId(null)}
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
      {scene}
    </SidePanelLayout>
  );
}
