import { useTranslation } from 'react-i18next';
import type { EditorMode } from '../../../store/useLayoutEditorStore';
import { Badge } from '../../ui/badge';
import { SegmentedControl } from '../../ui/segmented-control';

const MODES: readonly EditorMode[] = ['view', 'build', 'decorate', 'devices'];

/**
 * View · Build · Decorate · Devices, for who may edit the home (MANAGER,
 * ADMIN). The design assistant is shown, disabled, until it exists.
 */
export function EditorModeBar({
  mode,
  onMode,
}: {
  mode: EditorMode;
  onMode: (mode: EditorMode) => void;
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
      />
      <span
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"
        aria-disabled="true"
      >
        {t('home3d.edit.modes.assistant')}
        <Badge variant="secondary">{t('home3d.empty.soon')}</Badge>
      </span>
    </div>
  );
}
