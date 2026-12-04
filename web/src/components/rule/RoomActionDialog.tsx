import { DoorOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ROOM_ACTIONS,
  roomActionResults,
  type RoomAction,
} from '../../lib/rules/room-actions';
import type { Device } from '../../store/useDevicesStore';
import { useHomeLayoutStore } from '../../store/useHomeLayoutStore';
import type { Result } from '../../store/useRulesStore';
import { deviceRooms } from '../../vendor/home-layout';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Label } from '../ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';

export interface RoomActionDialogProps {
  homeId: string;
  /** The home's devices. */
  devices: readonly Device[];
  onAdd: (results: Omit<Result, 'id'>[]) => void;
}

/**
 * Adds one command result per device of a room of the home's 3D layout
 * (lights on/off, everything off, covers). The rule keeps those devices:
 * it does not follow later changes to the room.
 */
export function RoomActionDialog({
  homeId,
  devices,
  onAdd,
}: RoomActionDialogProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [roomId, setRoomId] = useState('');
  const [action, setAction] = useState<RoomAction>('lightsOff');
  const entry = useHomeLayoutStore((s) => s.layouts[homeId]);
  const failed = useHomeLayoutStore((s) => s.failed[homeId] ?? false);
  const doc = entry?.data ?? null;
  // Read afresh on every opening: someone may have moved the walls since.
  const load = () => void useHomeLayoutStore.getState().fetchLayout(homeId);

  const levels = useMemo(
    () => new Map((doc?.levels ?? []).map((l) => [l.id, l.name])),
    [doc],
  );
  const results = useMemo(() => {
    if (!doc || !roomId) return [];
    const roomOf = deviceRooms(doc);
    const inRoom = devices.filter(
      (d) => !d.disabled && roomOf.get(d.id) === roomId,
    );
    return roomActionResults(inRoom, action);
  }, [doc, roomId, devices, action]);
  const names = results
    .map((r) => devices.find((d) => d.id === r.device_id)?.name)
    .filter(Boolean)
    .join(', ');

  const close = () => {
    setOpen(false);
    setRoomId('');
  };

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="gap-1"
        disabled={!homeId}
        onClick={() => {
          setOpen(true);
          load();
        }}
      >
        <DoorOpen className="h-4 w-4" aria-hidden="true" />
        {t('rules.form.roomAction.button')}
      </Button>
      <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
        <DialogContent onClose={close}>
          <DialogHeader>
            <DialogTitle>{t('rules.form.roomAction.title')}</DialogTitle>
            <DialogDescription>
              {t('rules.form.roomAction.description')}
            </DialogDescription>
          </DialogHeader>
          {!doc && failed ? (
            <div className="flex items-center gap-2" role="alert">
              <p className="text-sm text-destructive">
                {t('rules.form.roomAction.failed')}
              </p>
              <Button size="sm" variant="outline" onClick={load}>
                {t('rules.form.roomAction.retry')}
              </Button>
            </div>
          ) : !doc || doc.rooms.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {entry === undefined
                ? t('rules.form.roomAction.loading')
                : t('rules.form.roomAction.noLayout')}
            </p>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>{t('rules.form.roomAction.room')}</Label>
                <Select value={roomId} onValueChange={setRoomId}>
                  <SelectTrigger>
                    <SelectValue
                      placeholder={t('rules.form.roomAction.selectRoom')}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {doc.rooms.map((room) => (
                      <SelectItem key={room.id} value={room.id}>
                        {levels.size > 1
                          ? `${room.name} · ${levels.get(room.levelId) ?? ''}`
                          : room.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>{t('rules.form.roomAction.action')}</Label>
                <Select
                  value={action}
                  onValueChange={(v) => setAction(v as RoomAction)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROOM_ACTIONS.map((a) => (
                      <SelectItem key={a} value={a}>
                        {t(`rules.form.roomAction.actions.${a}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {roomId && (
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  {results.length > 0
                    ? t('rules.form.roomAction.devices', {
                        count: results.length,
                        names,
                      })
                    : t('rules.form.roomAction.none')}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {t('rules.form.roomAction.note')}
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={results.length === 0}
              onClick={() => {
                onAdd(results);
                close();
              }}
            >
              {t('rules.form.roomAction.add', { count: results.length })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
