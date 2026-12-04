import { Move, RotateCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { deviceLists } from '../../../lib/home3d/device-placing';
import { cn } from '../../../lib/utils';
import type { Device } from '../../../store/useDevicesStore';
import {
  useLayoutEditorStore,
  type EditorSession,
} from '../../../store/useLayoutEditorStore';
import { MOUNTS, roomAt, snapAngle } from '../../../vendor/home-layout';
import type { DevicePlacement, Level } from '../../../vendor/home-layout';
import { Button } from '../../ui/button';
import { ChoiceField, NumberField, PanelSection } from './fields';
import { useEditorDispatch } from './useEditorShortcuts';

/**
 * Devices mode's panel: the selected device (mount, height, turn, move,
 * take out), the home's devices still to place (pick one, then click where
 * it goes) and those placed. Only this home's devices are ever listed.
 */
export function DevicesPanel({
  homeId,
  session,
  level,
  devices,
}: {
  homeId: string;
  session: EditorSession;
  level: Level;
  /** The home's devices. */
  devices: readonly Device[];
}) {
  const { t } = useTranslation();
  const editor = useLayoutEditorStore.getState;
  const { doc, selection, placing } = session;
  const byId = new Map(devices.map((d) => [d.id, d]));
  const { placed, unplaced } = deviceLists(
    devices.map((d) => d.id),
    doc,
  );
  const inHand = placing?.kind === 'device' ? placing.deviceId : null;
  const selected =
    selection?.kind === 'device'
      ? doc.devices.find((p) => p.deviceId === selection.id)
      : undefined;
  const roomName = (p: DevicePlacement) => {
    const id = roomAt(doc, p.levelId, [p.position[0], p.position[2]]);
    return doc.rooms.find((r) => r.id === id)?.name;
  };

  const pick = (deviceId: string) => {
    const p = doc.devices.find((d) => d.deviceId === deviceId);
    editor().setPlacing(
      homeId,
      inHand === deviceId
        ? null
        : { kind: 'device', deviceId, rotation: p?.rotation ?? 0 },
    );
  };

  const deviceButton = (id: string, onClick: () => void, pressed: boolean) => {
    const device = byId.get(id);
    const p = doc.devices.find((d) => d.deviceId === id);
    const where = p ? roomName(p) : undefined;
    return (
      <button
        type="button"
        aria-pressed={pressed}
        onClick={onClick}
        className={cn(
          'flex w-full flex-col items-start rounded-lg border border-border px-2 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          pressed ? 'border-primary bg-primary/10' : 'hover:bg-muted',
        )}
      >
        <span className="truncate">{device?.name ?? id}</span>
        {where && (
          <span className="text-xs text-muted-foreground">{where}</span>
        )}
      </button>
    );
  };

  return (
    <div className="space-y-3">
      {selected && byId.has(selected.deviceId) && (
        <DeviceProps
          homeId={homeId}
          placement={selected}
          name={byId.get(selected.deviceId)?.name ?? selected.deviceId}
          level={level}
          moving={inHand === selected.deviceId}
          onMove={() => pick(selected.deviceId)}
        />
      )}
      {inHand && (
        <p className="px-1 text-xs text-muted-foreground" aria-live="polite">
          {t('home3d.edit.devices.placing', {
            name: byId.get(inHand)?.name ?? '',
          })}
        </p>
      )}
      {devices.length === 0 ? (
        <p className="px-1 text-sm text-muted-foreground">
          {t('home3d.edit.devices.none')}
        </p>
      ) : (
        <>
          <PanelSection title={t('home3d.edit.devices.unplaced')}>
            {unplaced.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t('home3d.edit.devices.allPlaced')}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {unplaced.map((id) => (
                  <li key={id}>
                    {deviceButton(id, () => pick(id), inHand === id)}
                  </li>
                ))}
              </ul>
            )}
          </PanelSection>
          {placed.length > 0 && (
            <PanelSection title={t('home3d.edit.devices.placed')}>
              <ul className="space-y-1.5">
                {placed.map((id) => (
                  <li key={id}>
                    {deviceButton(
                      id,
                      () => editor().select(homeId, { kind: 'device', id }),
                      selection?.kind === 'device' && selection.id === id,
                    )}
                  </li>
                ))}
              </ul>
            </PanelSection>
          )}
        </>
      )}
    </div>
  );
}

function DeviceProps({
  homeId,
  placement,
  name,
  level,
  moving,
  onMove,
}: {
  homeId: string;
  placement: DevicePlacement;
  name: string;
  level: Level;
  moving: boolean;
  onMove: () => void;
}) {
  const { t } = useTranslation();
  const dispatch = useEditorDispatch(homeId);
  const place = (change: Partial<DevicePlacement>) =>
    dispatch([{ op: 'device.place', placement: { ...placement, ...change } }]);
  const [x, y, z] = placement.position;

  return (
    <PanelSection title={name}>
      <div className="grid grid-cols-2 gap-2">
        <ChoiceField
          label={t('home3d.edit.devices.mount')}
          value={placement.mount}
          options={MOUNTS.map((m) => ({
            value: m,
            label: t(`home3d.mounts.${m}`),
          }))}
          onChange={(mount) => place({ mount })}
        />
        <NumberField
          label={t('home3d.edit.devices.height')}
          value={y}
          step={0.05}
          min={0}
          max={level.height}
          onCommit={(v) => v !== null && place({ position: [x, v, z] })}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button
          variant="outline"
          size="icon"
          className="h-8 w-8"
          aria-label={t('home3d.edit.devices.rotate')}
          title={t('home3d.edit.devices.rotate')}
          onClick={() =>
            place({ rotation: snapAngle(placement.rotation + 15) })
          }
        >
          <RotateCw className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          aria-pressed={moving}
          onClick={onMove}
        >
          <Move className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {t('home3d.edit.devices.move')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            dispatch([{ op: 'device.unplace', deviceId: placement.deviceId }])
          }
        >
          <X className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {t('home3d.edit.devices.unplace')}
        </Button>
      </div>
    </PanelSection>
  );
}
