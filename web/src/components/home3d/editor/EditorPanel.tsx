import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Device } from '../../../store/useDevicesStore';
import {
  useLayoutEditorStore,
  type EditorMode,
  type EditorSession,
} from '../../../store/useLayoutEditorStore';
import type { Level } from '../../../vendor/home-layout';
import { Button } from '../../ui/button';
import { AssistantPanel } from './AssistantPanel';
import { BuildPanel } from './BuildPanel';
import { DecoratePanel } from './DecoratePanel';
import { DevicesPanel } from './DevicesPanel';

export interface EditorPanelProps {
  homeId: string;
  mode: Exclude<EditorMode, 'view'>;
  session: EditorSession;
  level: Level;
  /** The home's devices. */
  devices: readonly Device[];
  onLevel: (levelId: string | null) => void;
}

/**
 * Opens the design assistant about what is selected: the selection goes
 * along as what "this" means.
 */
function AskAssistant({
  homeId,
  session,
}: {
  homeId: string;
  session: EditorSession;
}) {
  const { t } = useTranslation();
  if (!session.selection) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      className="w-full gap-1.5"
      onClick={() => {
        const editor = useLayoutEditorStore.getState();
        const selection = session.selection;
        editor.setMode(homeId, 'assistant');
        editor.select(homeId, selection);
      }}
    >
      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
      {t('home3d.assistant.ask')}
    </Button>
  );
}

/** The side panel of an edit mode: its tools and what is selected. */
export function EditorPanel({
  homeId,
  mode,
  session,
  level,
  devices,
  onLevel,
}: EditorPanelProps) {
  switch (mode) {
    case 'build':
      return (
        <div className="space-y-3">
          <BuildPanel
            homeId={homeId}
            session={session}
            level={level}
            onLevel={onLevel}
          />
          <AskAssistant homeId={homeId} session={session} />
        </div>
      );
    case 'decorate':
      return (
        <div className="space-y-3">
          <DecoratePanel homeId={homeId} session={session} />
          <AskAssistant homeId={homeId} session={session} />
        </div>
      );
    case 'devices':
      return (
        <div className="space-y-3">
          <DevicesPanel
            homeId={homeId}
            session={session}
            level={level}
            devices={devices}
          />
          <AskAssistant homeId={homeId} session={session} />
        </div>
      );
    case 'assistant':
      return (
        <AssistantPanel
          homeId={homeId}
          session={session}
          level={level}
          devices={devices}
        />
      );
  }
}
