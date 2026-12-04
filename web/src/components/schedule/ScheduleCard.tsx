import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../ui/card';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import { DropdownMenu, DropdownMenuItem } from '../ui/dropdown-menu';
import { formatDate } from '../../lib/format';
import {
  Edit,
  Trash2,
  MoreVertical,
  CalendarClock,
  Home,
  Repeat,
  CalendarDays,
  Clock,
  Zap,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import type {
  Schedule,
  ScheduleDay,
  ScheduleFrequency,
} from '../../store/useSchedulesStore';
import { useHomesStore } from '../../store/useHomesStore';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';

interface ScheduleCardProps {
  schedule: Schedule;
  onToggle: (id: string, active: boolean) => void;
  onDelete: (id: string) => void;
  onEdit?: (id: string) => void;
}

const DAY_KEY: Record<
  ScheduleDay,
  'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat'
> = {
  SUNDAY: 'sun',
  MONDAY: 'mon',
  TUESDAY: 'tue',
  WEDNESDAY: 'wed',
  THURSDAY: 'thu',
  FRIDAY: 'fri',
  SATURDAY: 'sat',
};

const FREQ_META: Record<
  ScheduleFrequency,
  { icon: React.ElementType; color: string }
> = {
  ONCE: { icon: Clock, color: 'bg-info/10 text-info' },
  DAILY: { icon: Repeat, color: 'bg-success/10 text-success' },
  // Neutral: chart colours are too light for small text in some styles.
  CUSTOM: { icon: CalendarDays, color: 'bg-muted text-foreground' },
};

export default function ScheduleCard({
  schedule,
  onToggle,
  onDelete,
  onEdit,
}: ScheduleCardProps) {
  const { t } = useTranslation();
  const [isToggling, setIsToggling] = useState(false);

  const formatTriggerDate = (
    frequency: ScheduleFrequency,
    date?: string | null,
    days?: ScheduleDay[],
  ): string => {
    if (!date) return '—';
    const time = formatDate(date, { hour: '2-digit', minute: '2-digit' });
    if (frequency === 'ONCE') {
      return `${formatDate(date, { month: 'short', day: 'numeric' })} · ${time}`;
    }
    if (frequency === 'DAILY') {
      return `${t('schedules.card.everyDay')} · ${time}`;
    }
    if (frequency === 'CUSTOM') {
      if (!days || days.length === 0)
        return `${time} · ${t('schedules.card.noDays')}`;
      return `${days
        .map((day) => t(`common.weekdayShort.${DAY_KEY[day]}`))
        .join(', ')} · ${time}`;
    }
    return time;
  };
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const { homes } = useHomesStore();

  const handleToggle = async () => {
    setIsToggling(true);
    await onToggle(schedule.id, !schedule.active);
    setIsToggling(false);
  };

  const handleDelete = async () => {
    await onDelete(schedule.id);
    setShowDeleteDialog(false);
  };

  const homeName =
    homes[schedule.home_id]?.name || t('schedules.card.unknownHome');
  const freq = FREQ_META[schedule.frequency];
  const FreqIcon = freq.icon;
  const trigger = formatTriggerDate(
    schedule.frequency,
    schedule.date,
    schedule.days,
  );

  return (
    <>
      <Card
        className={cn(
          'group relative flex h-full flex-col border-border/50 bg-card/50 transition-colors duration-300 hover:border-primary/30',
          schedule.active && 'border-success/30 hover:border-success/50',
        )}
      >
        <div className="flex items-start gap-3 p-4 pb-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            {/* Up to two lines: long names wrap instead of losing their end. */}
            <h3
              className="line-clamp-2 break-words font-semibold leading-tight text-foreground"
              title={schedule.name}
            >
              {schedule.name}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium',
                  freq.color,
                )}
              >
                <FreqIcon className="h-3 w-3" aria-hidden="true" />
                {t(`schedules.freq.${schedule.frequency}`)}
              </span>
            </div>
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <CalendarClock className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{trigger}</span>
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {/* role=switch announces on/off; the name says which schedule. */}
            <Switch
              checked={schedule.active}
              disabled={isToggling}
              onCheckedChange={() => void handleToggle()}
              aria-label={schedule.name}
              title={schedule.active ? t('common.active') : t('common.inactive')}
            />
            <DropdownMenu
              aria-label={t('common.actions')}
              trigger={
                <Button
                  variant="ghost"
                  size="icon"
                  className="-mr-1 h-8 w-8"
                  aria-label={t('common.actions')}
                >
                  <MoreVertical className="h-4 w-4" />
                </Button>
              }
            >
              {onEdit && (
                <DropdownMenuItem onSelect={() => onEdit(schedule.id)}>
                  <Edit className="h-4 w-4" />
                  {t('common.edit')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => setShowDeleteDialog(true)}
              >
                <Trash2 className="h-4 w-4" />
                {t('common.delete')}
              </DropdownMenuItem>
            </DropdownMenu>
          </div>
        </div>

        {/* Stats */}
        <div className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1.5 px-4 pb-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Zap className="h-4 w-4 text-info" aria-hidden="true" />
            <span className="font-semibold text-foreground tabular-nums">
              {schedule._count?.actions ?? 0}
            </span>
            {t('schedules.card.actions')}
          </span>
          {schedule.frequency === 'CUSTOM' && schedule.days.length > 0 && (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
              {t('schedules.card.days', { count: schedule.days.length })}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/30 px-4 py-2.5 text-xs text-muted-foreground">
          <span className="shrink-0 whitespace-nowrap">
            {schedule.updated_at
              ? t('schedules.card.updated', {
                  date: formatDate(schedule.updated_at, {
                    month: 'short',
                    day: 'numeric',
                  }),
                })
              : null}
          </span>
          <span
            className="inline-flex min-w-0 items-center gap-1.5 rounded bg-muted/50 px-2 py-0.5"
            title={homeName}
          >
            <Home className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{homeName}</span>
          </span>
        </div>
      </Card>

      {/* Delete Confirmation Dialog */}
      <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('schedules.card.deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t('common.confirmDelete', { name: schedule.name })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowDeleteDialog(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button variant="destructive" onClick={handleDelete}>
              {t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
