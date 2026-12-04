import {
  AppWindow,
  DoorOpen,
  MousePointer2,
  PenLine,
  Plus,
  RectangleVertical,
  Square,
  Trash2,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatMeters } from '../../../lib/home3d/measure';
import { OPENING_DEFAULTS } from '../../../lib/home3d/opening-defaults';
import { cn } from '../../../lib/utils';
import {
  useLayoutEditorStore,
  type BuildTool,
  type EditorSession,
} from '../../../store/useLayoutEditorStore';
import {
  addLevelOp,
  fitOpening,
  FLOOR_MATERIALS,
  HINGES,
  LIMITS,
  OPENING_KINDS,
  polygonArea,
  removeOps,
  ROOM_KINDS,
  segmentLength,
} from '../../../vendor/home-layout';
import type {
  HomeLayoutDoc,
  Level,
  Opening,
  Room,
  Wall,
} from '../../../vendor/home-layout';
import { Button } from '../../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../ui/dialog';
import {
  ChoiceField,
  ColorSwatches,
  NumberField,
  PanelSection,
  TextField,
} from './fields';
import { useEditorDispatch } from './useEditorShortcuts';

const TOOLS: readonly { tool: BuildTool; icon: ReactNode }[] = [
  { tool: 'select', icon: <MousePointer2 className="h-4 w-4" aria-hidden /> },
  { tool: 'room', icon: <Square className="h-4 w-4" aria-hidden /> },
  { tool: 'wall', icon: <PenLine className="h-4 w-4" aria-hidden /> },
  { tool: 'door', icon: <DoorOpen className="h-4 w-4" aria-hidden /> },
  { tool: 'window', icon: <AppWindow className="h-4 w-4" aria-hidden /> },
  { tool: 'gap', icon: <RectangleVertical className="h-4 w-4" aria-hidden /> },
];

/**
 * Build mode's panel: the tools (select, room, wall, door, window, gap),
 * what the room tool draws, the selected room, wall or opening, and the
 * level shown (name, height, add, delete).
 */
export function BuildPanel({
  homeId,
  session,
  level,
  onLevel,
}: {
  homeId: string;
  session: EditorSession;
  level: Level;
  /** Show another level (a new one), or the first (null). */
  onLevel: (levelId: string | null) => void;
}) {
  const { t } = useTranslation();
  const editor = useLayoutEditorStore.getState;
  const { doc, selection, tool } = session;

  const room =
    selection?.kind === 'room'
      ? doc.rooms.find((r) => r.id === selection.id)
      : undefined;
  const wall =
    selection?.kind === 'wall' || selection?.kind === 'opening'
      ? doc.walls.find(
          (w) =>
            w.id ===
            (selection.kind === 'wall' ? selection.id : selection.wallId),
        )
      : undefined;
  const opening =
    selection?.kind === 'opening'
      ? wall?.openings.find((o) => o.id === selection.id)
      : undefined;

  return (
    <div className="space-y-3">
      <div
        role="toolbar"
        aria-label={t('home3d.edit.tools.label')}
        className="grid grid-cols-3 gap-1.5"
      >
        {TOOLS.map(({ tool: id, icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={tool === id}
            onClick={() => editor().setTool(homeId, id)}
            className={cn(
              'flex flex-col items-center gap-1 rounded-lg border border-border px-2 py-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              tool === id
                ? 'border-primary bg-primary/10 text-foreground'
                : 'text-muted-foreground hover:bg-muted',
            )}
          >
            {icon}
            {t(`home3d.edit.tools.${id}`)}
          </button>
        ))}
      </div>
      <p className="px-1 text-xs text-muted-foreground" aria-live="polite">
        {t(`home3d.edit.toolHints.${tool}`)}
      </p>
      {tool === 'room' && (
        <ChoiceField
          label={t('home3d.edit.roomKind')}
          value={session.roomKind}
          options={ROOM_KINDS.map((k) => ({
            value: k,
            label: t(`home3d.rooms.${k}`),
          }))}
          onChange={(k) => editor().setRoomKind(homeId, k)}
        />
      )}

      {room && <RoomProps homeId={homeId} doc={doc} room={room} />}
      {wall && !opening && (
        <WallProps homeId={homeId} doc={doc} wall={wall} level={level} />
      )}
      {wall && opening && (
        <OpeningProps
          homeId={homeId}
          wall={wall}
          opening={opening}
          level={level}
        />
      )}
      <LevelProps homeId={homeId} doc={doc} level={level} onLevel={onLevel} />
    </div>
  );
}

function perimeter(poly: [number, number][]): number {
  return poly.reduce(
    (sum, p, i) => sum + segmentLength(p, poly[(i + 1) % poly.length]),
    0,
  );
}

function RoomProps({
  homeId,
  doc,
  room,
}: {
  homeId: string;
  doc: HomeLayoutDoc;
  room: Room;
}) {
  const { t, i18n } = useTranslation();
  const dispatch = useEditorDispatch(homeId);
  const update = (patch: Partial<Pick<Room, 'name' | 'kind' | 'floor'>>) =>
    dispatch([{ op: 'room.update', id: room.id, patch }]);
  const fmt = (v: number) => formatMeters(v, i18n.language);
  const remove = (withWalls: boolean) =>
    dispatch(removeOps(doc, { kind: 'room', id: room.id, withWalls }));

  return (
    <PanelSection title={t('home3d.edit.room.title')}>
      <TextField
        label={t('home3d.edit.room.name')}
        value={room.name}
        maxLength={LIMITS.nameLength}
        onCommit={(name) => update({ name })}
      />
      <ChoiceField
        label={t('home3d.edit.room.kind')}
        value={room.kind}
        options={ROOM_KINDS.map((k) => ({
          value: k,
          label: t(`home3d.rooms.${k}`),
        }))}
        onChange={(kind) => update({ kind })}
      />
      <ChoiceField
        label={t('home3d.edit.room.floor')}
        value={room.floor}
        options={FLOOR_MATERIALS.map((f) => ({
          value: f,
          label: t(`home3d.floors.${f}`),
        }))}
        onChange={(floor) => update({ floor })}
      />
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">
            {t('home3d.edit.room.area')}
          </dt>
          <dd>
            {t('home3d.edit.squareMeters', {
              value: fmt(polygonArea(room.polygon)),
            })}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">
            {t('home3d.edit.room.perimeter')}
          </dt>
          <dd>
            {t('home3d.edit.meters', { value: fmt(perimeter(room.polygon)) })}
          </dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button variant="destructive" size="sm" onClick={() => remove(true)}>
          <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {t('home3d.edit.room.deleteWithWalls')}
        </Button>
        <Button variant="outline" size="sm" onClick={() => remove(false)}>
          {t('home3d.edit.room.deleteOnly')}
        </Button>
      </div>
    </PanelSection>
  );
}

function WallProps({
  homeId,
  doc,
  wall,
  level,
}: {
  homeId: string;
  doc: HomeLayoutDoc;
  wall: Wall;
  level: Level;
}) {
  const { t, i18n } = useTranslation();
  const dispatch = useEditorDispatch(homeId);
  const editor = useLayoutEditorStore.getState;
  const fmt = (v: number) => formatMeters(v, i18n.language);
  const update = (
    patch: Partial<{
      thickness: number;
      height: number | null;
      color: string | null;
    }>,
  ) => dispatch([{ op: 'wall.update', id: wall.id, patch: patch as never }]);

  return (
    <PanelSection title={t('home3d.edit.wall.title')}>
      <p className="text-sm">
        <span className="text-xs text-muted-foreground">
          {t('home3d.edit.wall.length')}{' '}
        </span>
        {t('home3d.edit.meters', { value: fmt(segmentLength(wall.a, wall.b)) })}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label={t('home3d.edit.wall.thickness')}
          value={wall.thickness}
          min={LIMITS.wallMinThickness}
          max={LIMITS.wallMaxThickness}
          onCommit={(v) => v !== null && update({ thickness: v })}
        />
        <NumberField
          label={t('home3d.edit.wall.height')}
          value={wall.height ?? null}
          min={LIMITS.levelMinHeight}
          max={LIMITS.levelMaxHeight}
          allowEmpty
          onCommit={(v) => update({ height: v })}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {t('home3d.edit.wall.heightHint', { height: fmt(level.height) })}
      </p>
      <ColorSwatches
        label={t('home3d.edit.color')}
        value={wall.color}
        onChange={(color) => update({ color })}
      />
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          {t('home3d.edit.wall.openings')}
        </p>
        {wall.openings.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('home3d.edit.wall.noOpenings')}
          </p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {wall.openings.map((o) => (
              <li key={o.id}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    editor().select(homeId, {
                      kind: 'opening',
                      wallId: wall.id,
                      id: o.id,
                    })
                  }
                >
                  {`${t(`home3d.openings.${o.kind}`)} · ${t(
                    'home3d.edit.meters',
                    { value: fmt(o.width) },
                  )}`}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Button
        variant="destructive"
        size="sm"
        onClick={() => dispatch(removeOps(doc, { kind: 'wall', id: wall.id }))}
      >
        <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
        {t('home3d.edit.delete')}
      </Button>
    </PanelSection>
  );
}

function OpeningProps({
  homeId,
  wall,
  opening,
  level,
}: {
  homeId: string;
  wall: Wall;
  opening: Opening;
  level: Level;
}) {
  const { t, i18n } = useTranslation();
  const dispatch = useEditorDispatch(homeId);
  const fmt = (v: number) => formatMeters(v, i18n.language);
  const top = wall.height ?? level.height;
  const update = (patch: Record<string, unknown>) =>
    dispatch([
      {
        op: 'opening.update',
        wallId: wall.id,
        id: opening.id,
        patch: patch as never,
      },
    ]);

  // Wider or narrower around its centre, slid clear of its neighbours.
  const resize = (width: number) => {
    const fit = fitOpening(
      wall,
      opening.offset + opening.width / 2,
      width,
      opening.id,
    );
    if ('error' in fit) {
      toast.error(t('home3d.edit.noSpace', { free: fmt(fit.free) }));
      return;
    }
    update({ width, offset: fit.offset });
  };

  return (
    <PanelSection title={t(`home3d.openings.${opening.kind}`)}>
      <ChoiceField
        label={t('home3d.edit.opening.kind')}
        value={opening.kind}
        options={OPENING_KINDS.map((k) => ({
          value: k,
          label: t(`home3d.openings.${k}`),
        }))}
        onChange={(kind) => {
          const d = OPENING_DEFAULTS[kind];
          update({
            kind,
            sill: d.sill,
            height: Math.min(
              d.height,
              Math.round((top - d.sill) * 1000) / 1000,
            ),
            ...(kind !== 'door' && opening.hinge ? { hinge: null } : {}),
          });
        }}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label={t('home3d.edit.opening.width')}
          value={opening.width}
          min={0.3}
          onCommit={(v) => v !== null && resize(v)}
        />
        <NumberField
          label={t('home3d.edit.opening.height')}
          value={opening.height}
          min={0.3}
          max={top}
          onCommit={(v) => v !== null && update({ height: v })}
        />
        {opening.kind === 'window' && (
          <NumberField
            label={t('home3d.edit.opening.sill')}
            value={opening.sill}
            min={0}
            max={top}
            onCommit={(v) => v !== null && update({ sill: v })}
          />
        )}
        <NumberField
          label={t('home3d.edit.opening.position')}
          value={opening.offset}
          min={0}
          onCommit={(v) => v !== null && update({ offset: v })}
        />
      </div>
      {opening.kind === 'door' && (
        <ChoiceField
          label={t('home3d.edit.opening.hinge')}
          value={opening.hinge ?? 'left'}
          options={HINGES.map((h) => ({
            value: h,
            label: t(
              h === 'left'
                ? 'home3d.edit.opening.hingeLeft'
                : 'home3d.edit.opening.hingeRight',
            ),
          }))}
          onChange={(hinge) => update({ hinge })}
        />
      )}
      <Button
        variant="destructive"
        size="sm"
        onClick={() =>
          dispatch([{ op: 'opening.remove', wallId: wall.id, id: opening.id }])
        }
      >
        <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
        {t('home3d.edit.delete')}
      </Button>
    </PanelSection>
  );
}

function LevelProps({
  homeId,
  doc,
  level,
  onLevel,
}: {
  homeId: string;
  doc: HomeLayoutDoc;
  level: Level;
  onLevel: (levelId: string | null) => void;
}) {
  const { t } = useTranslation();
  const dispatch = useEditorDispatch(homeId);
  const [confirm, setConfirm] = useState(false);
  const addOp = addLevelOp(
    doc,
    t('home3d.levels.upper', { n: doc.levels.length }),
  );
  const update = (patch: { name?: string; height?: number }) =>
    dispatch([{ op: 'level.update', id: level.id, patch }]);

  return (
    <PanelSection title={t('home3d.edit.level.title')}>
      <div className="grid grid-cols-2 gap-2">
        <TextField
          label={t('home3d.edit.level.name')}
          value={level.name}
          maxLength={LIMITS.nameLength}
          onCommit={(name) => update({ name })}
        />
        <NumberField
          label={t('home3d.edit.level.height')}
          value={level.height}
          step={0.05}
          min={LIMITS.levelMinHeight}
          max={LIMITS.levelMaxHeight}
          onCommit={(v) => v !== null && update({ height: v })}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={!addOp}
          onClick={() => {
            if (addOp?.op === 'level.add' && dispatch([addOp]).ok)
              onLevel(addOp.level.id);
          }}
        >
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {t('home3d.edit.level.add')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={doc.levels.length <= 1}
          onClick={() => setConfirm(true)}
        >
          <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {t('home3d.edit.level.remove')}
        </Button>
      </div>
      {!addOp && (
        <p className="text-xs text-muted-foreground">
          {t('home3d.edit.level.full', { max: LIMITS.levels })}
        </p>
      )}
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('home3d.edit.level.removeTitle', { name: level.name })}
            </DialogTitle>
            <DialogDescription>
              {t('home3d.edit.level.removeDescription')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              {t('home3d.edit.level.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirm(false);
                if (
                  dispatch(removeOps(doc, { kind: 'level', id: level.id })).ok
                )
                  onLevel(null);
              }}
            >
              {t('home3d.edit.level.removeConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PanelSection>
  );
}
