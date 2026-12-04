import { useMemo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Power,
  AlertTriangle,
  Trash2,
  ChevronDown,
  BarChart3,
  Edit,
  MoreVertical,
  Star,
  Tv as TvIcon,
  WifiOff,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { formatDate, formatRelativeTimeShort } from '../../lib/format';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '../ui/dropdown-menu';
import { Tooltip } from '../ui/tooltip';
import { cn } from '../../lib/utils';
import { Feature } from './Feature';
import DeviceImage from './DeviceImage';
import LearnIRModal from './LearnIRModal';
import CommandSelector from './CommandSelector';
import TvRemoteModal from './TvRemoteModal';
import { DevicePrimary } from './DevicePrimary';
import { BatteryMeter, SignalBars } from './DeviceMeters';
import { useFavorites } from '../../store/useFavoritesStore';
import { useAuthStore } from '../../store/useAuthStore';
import { devicePermissions } from '../../lib/device-permissions';
import type { Device, DeviceData } from '../../store/useDevicesStore';
import {
  getDeviceExposes,
  getDeviceFooterMeta,
  getDeviceIcon,
  getDeviceMeta,
  isMediaDevice,
} from '../../lib/device-capabilities';
import {
  cardExposes,
  headlineOf,
  listedExposes,
} from '../../lib/device-card-layout';

interface DeviceCardProps {
  device: Device;
  deviceData?: DeviceData;
  onCommand?: (deviceId: string, command: Record<string, unknown>) => void;
  onRename?: (deviceId: string, newName: string) => void;
  onRemove?: (deviceId: string) => void;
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
  const { canManage } = devicePermissions(useAuthStore((s) => s.user?.role));
  const [isExpanded, setIsExpanded] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState(device.name);
  const [showLearnIR, setShowLearnIR] = useState(false);
  const [showCommands, setShowCommands] = useState(false);
  const [showRemote, setShowRemote] = useState(false);

  const data = deviceData?.data || {};
  const lastUpdateTimestamp = deviceData?.timestamp;
  // Protocol-agnostic capabilities (zigbee exposes pass through; HA derived from config).
  const exposes = useMemo(() => getDeviceExposes(device), [device]);

  // User-facing properties (diagnostics live in the footer), minus what the
  // headline already shows: its switch and its key readings.
  const rawData = deviceData?.data;
  const mainExposes = useMemo(
    () => listedExposes(cardExposes(exposes), headlineOf(device, rawData ?? {})),
    [exposes, device, rawData],
  );

  // Prefer the SSE/last-data timestamp — `data.last_seen` is reported by the
  // device and is omitted from many heartbeats, so it lags behind reality.
  const lastSeen =
    lastUpdateTimestamp ?? (data.last_seen as string | number | undefined);

  const footer = getDeviceFooterMeta(device, data);
  const offline = footer.online === false;
  const favorites = useFavorites();
  const isFavorite = favorites.ids.includes(device.id);
  const displayName = device.name || device.unique_id;
  const propertiesId = `device-${device.id}-properties`;
  const { vendor, model, description } = getDeviceMeta(device);
  const modelLine = [vendor, model].filter(Boolean).join(' · ');
  const lastSeenText = lastSeen
    ? formatRelativeTimeShort(lastSeen)
    : t('devices.card.never');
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
    <Card
      className={cn(
        'group relative bg-card/50 transition-colors duration-300 border-border/50 hover:border-primary/30',
        offline && 'bg-card/30',
      )}
    >
      <CardContent className="p-0 flex flex-col">
        {/* Header */}
        <div className="p-3 pb-2">
          <div className="flex items-start gap-3">
            <DeviceImage
              device={device}
              className={cn(
                'h-11 w-11 rounded-lg shrink-0',
                offline && 'opacity-60 grayscale',
              )}
              FallbackIcon={getDeviceIcon(device)}
            />

            <div className="flex-1 min-w-0">
              {isEditing ? (
                <input
                  type="text"
                  value={editName}
                  aria-label={t('devices.card.rename')}
                  onChange={(e) => setEditName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRename();
                    if (e.key === 'Escape') {
                      setEditName(device.name);
                      setIsEditing(false);
                    }
                  }}
                  onBlur={handleRename}
                  autoFocus
                  className="w-full h-7 text-sm bg-background border border-border rounded px-2 focus:outline-none focus:ring-1 focus:ring-primary"
                />
              ) : (
                <h3 className="flex items-start gap-1.5 font-semibold leading-tight text-foreground">
                  {/* Up to two lines: a long name wraps rather than losing its end. */}
                  <span className="line-clamp-2 break-words" title={displayName}>
                    {displayName}
                  </span>
                  {isFavorite && (
                    <Star
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 fill-warning text-warning"
                      aria-label={t('devices.card.favoriteBadge')}
                    />
                  )}
                </h3>
              )}
              {/* One line: the status never wraps, the time gives way. */}
              <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                {footer.online !== undefined && (
                  <span
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-medium',
                      footer.online ? 'text-success' : 'text-destructive',
                    )}
                  >
                    {footer.online ? (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-success"
                        aria-hidden="true"
                      />
                    ) : (
                      <WifiOff className="h-3 w-3" aria-hidden="true" />
                    )}
                    {footer.online
                      ? t('devices.card.online')
                      : t('devices.card.offline')}
                  </span>
                )}
                {footer.online !== undefined && (
                  <span aria-hidden="true">·</span>
                )}
                <span
                  className="min-w-0 truncate"
                  title={t('devices.card.lastSeen', {
                    time: lastSeen ? formatDate(lastSeen) : t('devices.card.never'),
                  })}
                >
                  {lastSeenText}
                </span>
              </p>
              <p
                className="mt-0.5 truncate text-xs text-muted-foreground/80"
                title={[modelLine, description].filter(Boolean).join('\n')}
              >
                {modelLine}
              </p>
            </div>

            <DropdownMenu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              aria-label={t('devices.card.actions')}
              // Renaming focuses the inline input: don't pull focus back.
              onCloseAutoFocus={(e) => {
                if (isEditing) e.preventDefault();
              }}
              trigger={
                <Button
                  variant="ghost"
                  size="icon"
                  className="-mr-1 -mt-1 h-8 w-8 shrink-0"
                  aria-label={t('devices.card.actions')}
                >
                  <MoreVertical className="h-4 w-4" />
                </Button>
              }
            >
              <DropdownMenuItem onSelect={() => navigate(`/devices/${device.id}`)}>
                <BarChart3 className="h-4 w-4" />
                {t('devices.card.history')}
              </DropdownMenuItem>
              {favorites.canEdit && (
                <DropdownMenuItem onSelect={() => favorites.toggle(device.id)}>
                  <Star
                    className={cn(
                      'h-4 w-4',
                      isFavorite && 'fill-warning text-warning',
                    )}
                  />
                  {isFavorite
                    ? t('devices.card.unfavorite')
                    : t('devices.card.favorite')}
                </DropdownMenuItem>
              )}
              {onRename && (
                <DropdownMenuItem
                  onSelect={() => {
                    setEditName(device.name);
                    setIsEditing(true);
                  }}
                >
                  <Edit className="h-4 w-4" />
                  {t('devices.card.rename')}
                </DropdownMenuItem>
              )}
              {onRemove && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => onRemove(device.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                    {t('devices.card.remove')}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenu>
          </div>
        </div>

        {/* Headline: main switch and key readings */}
        <DevicePrimary
          device={device}
          data={data}
          onChange={onCommand ? handleChange : undefined}
          className="px-3 pb-3"
        />

        {/* Media remote (TVs and other media devices) */}
        {isMedia && onCommand && (
          <div className="px-3 pb-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowRemote(true)}
              className="w-full"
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

        {/* IR Remote Controls: sending needs control, learning needs MANAGER */}
        {onCommand && exposes.some((e) => e.name === 'learn_ir_code') && (
          <div className="flex flex-col gap-2 px-3 pb-3">
            {canManage && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowLearnIR(true)}
              >
                {t('devices.card.learnIR')}
              </Button>
            )}
            <Button
              variant="default"
              size="sm"
              onClick={() => setShowCommands(true)}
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
              canManage={canManage}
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

        {/* Properties (collapsible) */}
        {mainExposes.length > 0 && (
          <div className="border-t border-border/30 px-2 py-2">
            <button
              type="button"
              onClick={() => setIsExpanded(!isExpanded)}
              aria-expanded={isExpanded}
              aria-controls={propertiesId}
              className="flex w-full items-center justify-between rounded-md px-1 py-1 text-xs font-medium uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t('devices.card.properties', { count: mainExposes.length })}
              <ChevronDown
                className={cn(
                  'h-4 w-4 transition-transform',
                  isExpanded && 'rotate-180',
                )}
                aria-hidden="true"
              />
              <span className="sr-only">
                {isExpanded
                  ? t('devices.card.hideProperties')
                  : t('devices.card.showProperties')}
              </span>
            </button>

            {isExpanded && (
              <div
                id={propertiesId}
                className="mt-1 max-h-[390px] space-y-1 overflow-y-auto custom-scrollbar"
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
              </div>
            )}
          </div>
        )}

        {/* Footer: signal, battery, power source, warnings */}
        <div className="mt-auto border-t border-border/30 bg-background/20 px-3 py-2">
          <div className="flex items-center gap-3">
            {/* Link / signal quality (linkquality for zigbee, wifi_rssi for HA) */}
            <SignalBars
              signal={footer.signal}
              detail={t('devices.card.networkType', {
                type: t(`devices.networkRole.${footer.typeLabel}`, {
                  defaultValue: footer.typeLabel,
                }),
              })}
            />

            {footer.hasBattery && footer.battery !== undefined && (
              <BatteryMeter level={footer.battery} />
            )}

            {footer.isMains && (
              <Tooltip content={t('devices.card.acPowered')}>
                <span
                  className="inline-flex items-center text-muted-foreground"
                  role="img"
                  aria-label={t('devices.card.acPowered')}
                >
                  <Power className="h-3.5 w-3.5" />
                </span>
              </Tooltip>
            )}

            {(data.battery_low === true ||
              data.tamper === true ||
              data.device_fault === true) && (
              <span className="ml-auto inline-flex min-w-0 items-center gap-1 text-warning">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate text-xs font-medium">
                  {[
                    data.battery_low === true && t('devices.card.lowBattery'),
                    data.tamper === true && t('devices.card.tamperAlert'),
                    data.device_fault === true && t('devices.card.deviceFault'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
