import type { Device } from '../../../store/useDevicesStore';
import type {
  EditorMode,
  EditorSession,
} from '../../../store/useLayoutEditorStore';
import type { Level } from '../../../vendor/home-layout';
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
        <BuildPanel
          homeId={homeId}
          session={session}
          level={level}
          onLevel={onLevel}
        />
      );
    case 'decorate':
      return <DecoratePanel homeId={homeId} session={session} />;
    case 'devices':
      return (
        <DevicesPanel
          homeId={homeId}
          session={session}
          level={level}
          devices={devices}
        />
      );
  }
}
