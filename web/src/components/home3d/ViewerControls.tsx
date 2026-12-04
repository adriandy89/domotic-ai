import {
  History,
  Layers,
  Maximize,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { WALL_MODES, type WallMode } from '../../lib/home3d/cutaway';
import { LENSES, type Lens } from '../../lib/home3d/lenses';
import type { Level } from '../../vendor/home-layout';
import { Button } from '../ui/button';
import { SegmentedControl } from '../ui/segmented-control';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';

interface ViewerControlsProps {
  onRotate: (step: 1 | -1) => void;
  onZoom: (direction: 1 | -1) => void;
  onFit: () => void;
  wallMode: WallMode;
  onWallMode: (mode: WallMode) => void;
  levels: Level[];
  levelId: string;
  onLevel: (id: string) => void;
  /** The lens picker, when the view offers one (not while editing). */
  lens?: Lens;
  onLens?: (lens: Lens) => void;
  /** The replay toggle, when the view offers one (not while editing). */
  replaying?: boolean;
  onReplay?: () => void;
}

const WALL_LABEL = {
  up: 'home3d.toolbar.wallsUp',
  cutaway: 'home3d.toolbar.wallsCutaway',
  down: 'home3d.toolbar.wallsDown',
} as const;

/** Turn, zoom, fit, wall mode and level of the 3D view. */
export function ViewerControls({
  onRotate,
  onZoom,
  onFit,
  wallMode,
  onWallMode,
  levels,
  levelId,
  onLevel,
  lens = 'off',
  onLens,
  replaying = false,
  onReplay,
}: ViewerControlsProps) {
  const { t } = useTranslation();
  const icon = (label: string, onClick: () => void, Icon: typeof ZoomIn) => (
    <Button
      variant="ghost"
      size="icon"
      className="h-9 w-9"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </Button>
  );

  return (
    <div
      role="group"
      aria-label={t('home3d.toolbar.label')}
      className="flex flex-wrap items-center gap-2"
    >
      <div className="flex items-center gap-1">
        {icon(t('home3d.toolbar.rotateLeft'), () => onRotate(-1), RotateCcw)}
        {icon(t('home3d.toolbar.rotateRight'), () => onRotate(1), RotateCw)}
      </div>
      <SegmentedControl
        size="sm"
        aria-label={t('home3d.toolbar.walls')}
        value={wallMode}
        onValueChange={onWallMode}
        options={WALL_MODES.map((mode) => ({
          value: mode,
          label: t(WALL_LABEL[mode]),
        }))}
      />
      {levels.length > 1 && (
        <SegmentedControl
          size="sm"
          aria-label={t('home3d.toolbar.level')}
          value={levelId}
          onValueChange={onLevel}
          options={levels.map((level) => ({
            value: level.id,
            label: level.name,
          }))}
        />
      )}
      {onLens && (
        <Select value={lens} onValueChange={(v) => onLens(v as Lens)}>
          <SelectTrigger
            className="h-9 w-auto gap-1.5"
            aria-label={t('home3d.lens.label')}
            title={t('home3d.lens.label')}
          >
            <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LENSES.map((l) => (
              <SelectItem key={l} value={l}>
                {t(`home3d.lens.options.${l}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {onReplay && (
        <Button
          variant={replaying ? 'secondary' : 'outline'}
          size="sm"
          className="h-9 gap-1.5"
          aria-pressed={replaying}
          title={t('home3d.replay.button')}
          onClick={onReplay}
        >
          <History className="h-4 w-4" aria-hidden="true" />
          {t('home3d.replay.label')}
        </Button>
      )}
      <div className="ml-auto flex items-center gap-1">
        {icon(t('home3d.toolbar.zoomOut'), () => onZoom(-1), ZoomOut)}
        {icon(t('home3d.toolbar.zoomIn'), () => onZoom(1), ZoomIn)}
        {icon(t('home3d.toolbar.fit'), onFit, Maximize)}
      </div>
    </div>
  );
}
