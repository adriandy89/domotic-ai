import { useTranslation } from 'react-i18next';
import type { EditorMode } from '../../../store/useLayoutEditorStore';
import { SegmentedControl } from '../../ui/segmented-control';

const MODES: readonly EditorMode[] = [
  'view',
  'build',
  'decorate',
  'devices',
  'assistant',
];

/**
 * View · Build · Decorate · Devices · Assistant, for who may edit the home
 * (MANAGER, ADMIN). Locked while the design assistant works or its
 * suggestion awaits review.
 */
export function EditorModeBar({
  mode,
  onMode,
  disabled = false,
}: {
  mode: EditorMode;
  onMode: (mode: EditorMode) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedControl
        aria-label={t('home3d.edit.modes.label')}
        value={mode}
        onValueChange={onMode}
        options={MODES.map((m) => ({
          value: m,
          label: t(`home3d.edit.modes.${m}`),
        }))}
        className="flex-wrap"
        disabled={disabled}
      />
    </div>
  );
}
