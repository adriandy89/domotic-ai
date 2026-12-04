import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardFooter, CardHeader } from '../ui/card';
import { Button } from '../ui/button';
import { formatDate } from '../../lib/format';
import {
  Edit,
  Power,
  PowerOff,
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
  const [showActions, setShowActions] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const { homes } = useHomesStore();

  useEffect(() => {
    if (!showActions) return;
    const onClickOutside = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) {
        setShowActions(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [showActions]);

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

  return (
    <>
      <Card
        className={cn(
          'bg-card/50 hover:bg-card/70 transition-all duration-300 border-border/50 hover:border-primary/30 group relative h-full flex flex-col',
          schedule.active && 'border-success/30 hover:border-success/50',
        )}
      >
        <CardHeader className="p-4 pb-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-semibold text-foreground truncate">
                  {schedule.name}
                </h3>
                <div
                  className={cn(
                    'text-xs rounded px-2 py-0.5 flex items-center gap-1',
                    freq.color,
                  )}
                >
                  <FreqIcon className="w-3 h-3" />
                  {t(`schedules.freq.${schedule.frequency}`)}
                </div>
              </div>
              <p className="text-xs text-muted-foreground line-clamp-1 truncate h-4 flex items-center gap-1.5">
                <CalendarClock className="w-3 h-3 inline" />
                {formatTriggerDate(
                  schedule.frequency,
                  schedule.date,
                  schedule.days,
                )}
              </p>
            </div>

            {/* Actions Menu */}
            <div className="relative" ref={actionsRef}>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setShowActions(!showActions)}
              >
                <MoreVertical className="h-4 w-4" />
              </Button>

              {showActions && (
                <div className="absolute right-0 top-8 z-50 bg-card border border-border rounded-lg shadow-lg p-1 min-w-[120px]">
                  {onEdit && (
                    <button
                      onClick={() => {
                        onEdit(schedule.id);
                        setShowActions(false);
                      }}
                      className="flex items-center gap-2 w-full px-3 py-2 text-sm text-foreground hover:bg-accent rounded-md transition-colors"
                    >
                      <Edit className="h-4 w-4" />
                      {t('common.edit')}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setShowDeleteDialog(true);
                      setShowActions(false);
                    }}
                    className="flex items-center gap-2 w-full px-3 py-2 text-sm text-destructive hover:bg-destructive/10 rounded-md transition-colors"
                  >
                    <Trash2 className="h-4 w-4" />
                    {t('common.delete')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex-1 p-4 pt-2">
          <div className="flex items-center gap-4">
            {/* Stats */}
            <div className="flex-1 flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-1.5 text-sm">
                <Zap className="w-4 h-4 text-info" />
                <span className="text-muted-foreground">
                  {schedule._count?.actions ?? 0}
                </span>
                <span className="text-xs text-muted-foreground/70">
                  {t('schedules.card.actions')}
                </span>
              </div>
              {schedule.frequency === 'CUSTOM' && schedule.days.length > 0 && (
                <div className="flex items-center gap-1 text-xs text-muted-foreground/80">
                  <CalendarDays className="w-3 h-3" />
                  {t('schedules.card.days', { count: schedule.days.length })}
                </div>
              )}
            </div>

            {/* Power Toggle */}
            <Button
              className={cn(
                'w-14 h-14 rounded-full flex flex-col items-center justify-center cursor-pointer transition-all duration-300',
                schedule.active
                  ? 'bg-linear-to-b from-success/80 to-success shadow-[0_0_20px_color-mix(in_oklab,var(--success)_40%,transparent)] hover:shadow-[0_0_25px_color-mix(in_oklab,var(--success)_60%,transparent)]'
                  : 'bg-linear-to-b from-muted to-muted-foreground/50 opacity-60 hover:opacity-80',
                isToggling && 'opacity-50 scale-95',
              )}
              onClick={handleToggle}
              disabled={isToggling}
              variant="ghost"
            >
              <div
                className={cn(
                  'flex flex-col items-center gap-0.5',
                  schedule.active ? 'text-success-foreground' : 'text-foreground',
                )}
              >
                {schedule.active ? (
                  <Power className="w-5 h-5" />
                ) : (
                  <PowerOff className="w-5 h-5" />
                )}
                <span className="text-[10px] font-medium">
                  {schedule.active ? 'ON' : 'OFF'}
                </span>
              </div>
            </Button>
          </div>
        </CardContent>

        <CardFooter className="p-4 pt-2 border-t border-border/30">
          <div className="flex items-center justify-between w-full text-xs text-muted-foreground">
            <div className="flex items-center gap-1.5">
              {schedule.updated_at && (
                <span>
                  {t('schedules.card.updated', {
                    date: formatDate(schedule.updated_at, {
                      month: 'short',
                      day: 'numeric',
                    }),
                  })}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 px-2 py-0.5 bg-muted/50 rounded text-muted-foreground">
              <Home className="w-3 h-3" />
              <span>{homeName}</span>
            </div>
          </div>
        </CardFooter>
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
