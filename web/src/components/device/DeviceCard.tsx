import { useMemo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Battery,
  Wifi,
  Power,
  AlertTriangle,
  Trash2,
  ChevronDown,
  ChevronUp,
  BarChart3,
  Edit,
  MoreVertical,
  Tv as TvIcon,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { formatRelativeTime } from '../../lib/format';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { cn } from '../../lib/utils';
import { Feature } from './Feature';
import DeviceImage from './DeviceImage';
import LearnIRModal from './LearnIRModal';
import CommandSelector from './CommandSelector';
import TvRemoteModal from './TvRemoteModal';
import type { Device, DeviceData } from '../../store/useDevicesStore';
import {
  getDeviceExposes,
  getDeviceFooterMeta,
  getDeviceIcon,
  getDeviceMeta,
  isMediaDevice,
} from '../../lib/device-capabilities';

interface DeviceCardProps {
  device: Device;
  deviceData?: DeviceData;
  onCommand?: (deviceId: string, command: Record<string, unknown>) => void;
  onRename?: (deviceId: string, newName: string) => void;
  onRemove?: (deviceId: string) => void;
}

// Get battery status color
function getBatteryColor(battery?: number): string {
  if (battery === undefined) return 'text-muted-foreground';
  if (battery <= 10) return 'text-destructive';
  if (battery <= 30) return 'text-warning';
  return 'text-success';
}

export default function DeviceCard({
  device,
  deviceData,
  onCommand,
  onRename,
  onRemove,
}: DeviceCardProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [isExpanded, setIsExpanded] = useState(true);
  const [showActions, setShowActions] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState(device.name);
  const [showLearnIR, setShowLearnIR] = useState(false);
  const [showCommands, setShowCommands] = useState(false);
  const [showRemote, setShowRemote] = useState(false);

  const data = deviceData?.data || {};
  const lastUpdateTimestamp = deviceData?.timestamp;
  // Protocol-agnostic capabilities (zigbee exposes pass through; HA derived from config).
  const exposes = useMemo(() => getDeviceExposes(device), [device]);

  // Separate main exposes from diagnostic (diagnostic shown in footer)
  const mainExposes = useMemo(() => {
    const hiddenExposes = [
      'linkquality',
      'learn_ir_code',
      'learned_ir_code',
      'ir_code_to_send',
    ];
    return exposes.filter(
      (expose) =>
        expose.category !== 'diagnostic' &&
        !hiddenExposes.includes(expose.name),
    );
  }, [exposes]);

  // Prefer the SSE/last-data timestamp — `data.last_seen` is reported by the
  // device and is omitted from many heartbeats, so it lags behind reality.
  const lastSeen =
    lastUpdateTimestamp ?? (data.last_seen as string | number | undefined);

  const footer = getDeviceFooterMeta(device, data);
  const { vendor, model, description } = getDeviceMeta(device);
  const isMedia = useMemo(() => isMediaDevice(device), [device]);

  // Handle feature change
  const handleChange = useCallback(
    (property: string, value: unknown) => {
      if (!onCommand) return;
      onCommand(device.id, { [property]: value });
    },
    [onCommand, device.id],
  );

  // Handle rename
  const handleRename = useCallback(() => {
    if (onRename && editName !== device.name) {
      onRename(device.id, editName);
    }
    setIsEditing(false);
  }, [onRename, editName, device.id, device.name]);

  return (
    <Card className="bg-card/50 hover:bg-card/70 transition-all duration-300 border-border/50 hover:border-primary/30 group relative h-full">
      <CardContent className="p-0 h-full flex flex-col">
        {/* Header */}
        <div className="p-3 border-b border-border/30">
          <div className="flex items-start gap-3">
            {/* Device Image */}
            <DeviceImage
              device={device}
              className="h-10 w-10 rounded-lg shrink-0"
              FallbackIcon={getDeviceIcon(device)}
            />

            {/* Device Info */}
            <div className="flex-1 min-w-0">
              {isEditing ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleRename()}
                    onBlur={handleRename}
                    autoFocus
                    className="flex-1 h-7 text-sm bg-background border border-border rounded px-2 focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
              ) : (
                <div className="font-semibold text-foreground truncate flex items-center gap-1.5">
                  {footer.online !== undefined && (
                    <span
                      className={cn(
                        'h-2 w-2 rounded-full shrink-0',
                        footer.online ? 'bg-success' : 'bg-muted-foreground/40',
                      )}
                      title={footer.online ? t('common.online') : t('common.offline')}
                    />
                  )}
                  <span className="truncate">{device.name || device.unique_id}</span>
                </div>
              )}
              <p className="text-xs text-muted-foreground truncate">
                {vendor} • {model}
              </p>
              {description && (
                <p
                  className="text-xs text-muted-foreground/70 truncate mt-0.5"
                  title={description}
                >
                  {description}
                </p>
              )}
              <p className="text-xs text-muted-foreground/60 mt-1">
                {t('devices.card.lastSeen', {
                  time: lastSeen
                    ? formatRelativeTime(lastSeen)
                    : t('devices.card.never'),
                })}
              </p>
            </div>

            {/* Action buttons */}
            <div className="flex items-center gap-1 shrink-0">
              {(onRename && onRemove) && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => setShowActions(!showActions)}
                  title={t('devices.card.actions')}
                >
                  <MoreVertical className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>

          {/* Action dropdown */}
          {showActions && (
            <div className="absolute right-4 top-14 z-10 bg-card border border-border rounded-lg shadow-lg p-1 min-w-[140px]">
              <button
                onClick={() => {
                  navigate(`/devices/${device.id}`);
                  setShowActions(false);
                }}
                className="flex items-center gap-2 w-full px-3 py-2 text-sm text-foreground hover:bg-accent rounded-md transition-colors"
              >
                <BarChart3 className="h-4 w-4" />
                {t('devices.card.history')}
              </button>
              <button
                onClick={() => {
                  setIsEditing(true);
                  setShowActions(false);
                }}
                className="flex items-center gap-2 w-full px-3 py-2 text-sm text-foreground hover:bg-accent rounded-md transition-colors"
              >
                <Edit className="h-4 w-4" />
                {t('devices.card.rename')}
              </button>
              <button
                onClick={() => {
                  onRemove?.(device.id);
                  setShowActions(false);
                }}
                className="flex items-center gap-2 w-full px-3 py-2 text-sm text-destructive hover:bg-destructive/10 rounded-md transition-colors"
              >
                <Trash2 className="h-4 w-4" />
                {t('devices.card.remove')}
              </button>
            </div>
          )}
        </div>

        {/* Media remote (TVs and other media devices) */}
        {isMedia && onCommand && (
          <div className="px-3 py-2 border-b border-border/30">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowRemote(true)}
              className="w-full text-xs h-7"
            >
              <TvIcon className="h-3.5 w-3.5 mr-1.5" />
              {t('devices.card.remote')}
            </Button>

            <TvRemoteModal
              device={device}
              data={data}
              isOpen={showRemote}
              onClose={() => setShowRemote(false)}
              onChange={handleChange}
            />
          </div>
        )}

        {/* IR Remote Controls */}
        {exposes.some((e) => e.name === 'learn_ir_code') && (
          <div className="px-3 py-4 flex flex-col gap-4 border-b border-border/30">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowLearnIR(true)}
              className="text-xs h-7"
            >
              {t('devices.card.learnIR')}
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={() => setShowCommands(true)}
              className="text-xs h-7 bg-success hover:bg-success/90 text-success-foreground"
            >
              {t('devices.card.learnedCommands', {
                count: device.learned_commands?.length || 0,
              })}
            </Button>

            <LearnIRModal
              deviceId={device.id}
              isOpen={showLearnIR}
              onClose={() => setShowLearnIR(false)}
              onCommand={(cmd) =>
                handleChange('learn_ir_code', cmd.learn_ir_code)
              }
              learnedIrCode={data.learned_ir_code as string}
            />

            <CommandSelector
              deviceId={device.id}
              commands={device.learned_commands || []}
              isOpen={showCommands}
              onClose={() => setShowCommands(false)}
              onCommand={(cmd) => {
                if (onCommand) {
                  onCommand(device.id, cmd);
                }
              }}
            />
          </div>
        )}

        {/* Features/Exposes */}
        {mainExposes.length > 0 && (
          <div className="p-2 flex-1">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                {t('devices.card.properties', { count: mainExposes.length })}
              </span>
              <button
                onClick={() => setIsExpanded(!isExpanded)}
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                {isExpanded ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
            </div>

            {isExpanded && (
              <div
                className="space-y-0 max-h-[390px] overflow-y-auto"
                style={{ scrollbarWidth: 'thin' }}
              >
                {mainExposes.map((expose, i) => (
                  <Feature
                    // `light`/`switch` exposes carry no top-level property or
                    // name (only their sub-features do), so fall back to a
                    // type+index key to keep it unique.
                    key={expose.property || expose.name || `${expose.type}-${i}`}
                    expose={expose}
                    value={data[expose.property]}
                    onChange={handleChange}
                    data={data}
                  />
                ))}

                {mainExposes.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    {t('devices.card.noProperties')}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Footer with badges - pushed to bottom */}
        <div className="mt-auto px-3 py-2 bg-background/20 border-t border-border/30">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {/* Link / signal quality (linkquality for zigbee, wifi_rssi for HA) */}
              <div
                className={cn('flex items-center gap-1', footer.signal.color)}
                title={t('devices.card.signal', {
                  label: t(`devices.signalLevel.${footer.signal.level}`),
                })}
              >
                <Wifi className="h-3.5 w-3.5" />
                <span className="text-xs font-medium">{footer.signal.value}</span>
              </div>

              {/* Battery (if applicable) */}
              {footer.hasBattery && (
                <div
                  className={cn(
                    'flex items-center gap-1',
                    getBatteryColor(footer.battery),
                  )}
                  title={t('devices.card.battery')}
                >
                  <Battery className="h-3.5 w-3.5" />
                  <span className="text-xs font-medium">
                    {footer.battery !== undefined
                      ? `${footer.battery}%`
                      : t('common.na')}
                  </span>
                </div>
              )}

              {/* Power source indicator for mains */}
              {footer.isMains && (
                <div
                  className="flex items-center gap-1 text-primary"
                  title={t('devices.card.acPowered')}
                >
                  <Power className="h-3.5 w-3.5" />
                  <span className="text-xs font-medium">AC</span>
                </div>
              )}
            </div>

            {/* Device type badge */}
            <span className="text-xs px-2 py-0.5 bg-muted/50 rounded text-muted-foreground">
              {t(`devices.networkRole.${footer.typeLabel}`, {
                defaultValue: footer.typeLabel,
              })}
            </span>
          </div>

          {/* Warning indicators */}
          {(data.battery_low === true ||
            data.tamper === true ||
            data.device_fault === true) && (
              <div className="mt-2 flex items-center gap-1 text-warning">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span className="text-xs">
                  {[
                    data.battery_low === true && t('devices.card.lowBattery'),
                    data.tamper === true && t('devices.card.tamperAlert'),
                    data.device_fault === true && t('devices.card.deviceFault'),
                  ]
                    .filter(Boolean)
                    .join(' • ')}
                </span>
              </div>
            )}
        </div>
      </CardContent>
    </Card>
  );
}
