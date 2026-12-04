import { useTranslation } from 'react-i18next';
import type { Device } from '../../store/useDevicesStore';
import { DevicePrimary } from '../device/DevicePrimary';
import { Button } from '../ui/button';

export type Command = (
  deviceId: string,
  command: Record<string, unknown>,
) => void;

/**
 * A device marker's popover (2D plan and 3D view): its main control, then a
 * way to the full details.
 */
export function MarkerQuickActions({
  device,
  data,
  status,
  titleId,
  onCommand,
  onDetails,
}: {
  device: Device;
  data: Record<string, unknown>;
  status: string;
  titleId: string;
  onCommand?: Command;
  onDetails: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <p id={titleId} className="truncate font-semibold text-foreground">
          {device.name || device.unique_id}
        </p>
        {status && <p className="text-xs text-muted-foreground">{status}</p>}
      </div>
      <DevicePrimary
        device={device}
        data={data}
        onChange={
          onCommand
            ? (property, value) => onCommand(device.id, { [property]: value })
            : undefined
        }
      />
      <Button
        variant="outline"
        size="sm"
        className="w-full"
        onClick={onDetails}
      >
        {t('map.marker.details')}
      </Button>
    </div>
  );
}
