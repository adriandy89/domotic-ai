import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import { DropdownMenu, DropdownMenuItem } from '../ui/dropdown-menu';
import { formatDate } from '../../lib/format';
import {
  Edit,
  Trash2,
  MoreVertical,
  Zap,
  GitBranch,
  Home,
  HeartPulse,
  CalendarClock,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import type { Rule, WeekDay } from '../../store/useRulesStore';
import { ruleHasCareSignals, minutesToHhmm } from '../../lib/rule-templates';
import { useHomesStore } from '../../store/useHomesStore';

// WeekDay enum -> common.weekdayShort.* i18n key.
const DAY_KEY: Record<WeekDay, string> = {
  SUNDAY: 'sun',
  MONDAY: 'mon',
  TUESDAY: 'tue',
  WEDNESDAY: 'wed',
  THURSDAY: 'thu',
  FRIDAY: 'fri',
  SATURDAY: 'sat',
};
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';

interface RuleCardProps {
  rule: Rule;
  onToggle: (id: string, active: boolean) => void;
  onDelete: (id: string) => void;
  onEdit?: (id: string) => void;
}

export default function RuleCard({
  rule,
  onToggle,
  onDelete,
  onEdit,
}: RuleCardProps) {
  const { t } = useTranslation();
  const [isToggling, setIsToggling] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const { homes } = useHomesStore();

  const handleToggle = async () => {
    setIsToggling(true);
    await onToggle(rule.id, !rule.active);
    setIsToggling(false);
  };

  const handleDelete = async () => {
    await onDelete(rule.id);
    setShowDeleteDialog(false);
  };

  const homeName = homes[rule.home_id]?.name || t('rules.card.unknownHome');
  // Only the types the form offers have a label; any other (SPECIFIC, which
  // the engine does not run, or a future one) shows as stored, never as one
  // of these.
  const typeLabel =
    rule.type === 'ONCE'
      ? t('rules.form.once')
      : rule.type === 'RECURRENT'
        ? t('rules.form.recurrent')
        : String(rule.type);
  const isCare = ruleHasCareSignals(rule);

  // Compact "when to execute" summary (only when the window gate is enabled).
  const windowTime = rule.window_active
    ? rule.window_all_day
      ? t('rules.card.allDay')
      : `${minutesToHhmm(rule.window_start)}–${minutesToHhmm(rule.window_end)}`
    : null;
  const windowDaysLabel =
    rule.window_active && (rule.window_days?.length ?? 0) > 0
      ? rule.window_days!
          .map((d) => t(`common.weekdayShort.${DAY_KEY[d]}`))
          .join(', ')
      : null;

  return (
    <>
      <Card
        className={cn(
          'group relative flex h-full flex-col border-border/50 bg-card/50 transition-colors duration-300 hover:border-primary/30',
          rule.active && 'border-success/30 hover:border-success/50',
        )}
      >
        <div className="flex items-start gap-3 p-4 pb-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            {/* Up to two lines: long names wrap instead of losing their end. */}
            <h3
              className="line-clamp-2 break-words font-semibold leading-tight text-foreground"
              title={rule.name}
            >
              {rule.name}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge>{typeLabel}</Badge>
              {isCare && (
                <Badge variant="destructive" className="gap-1">
                  <HeartPulse className="h-3 w-3" aria-hidden="true" />
                  {t('rules.care.badge')}
                </Badge>
              )}
            </div>
            {rule.description && (
              <p
                className="truncate text-xs text-muted-foreground"
                title={rule.description}
              >
                {rule.description}
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {/* role=switch announces on/off; the name says which rule. */}
            <Switch
              checked={rule.active}
              disabled={isToggling}
              onCheckedChange={() => void handleToggle()}
              aria-label={rule.name}
              title={rule.active ? t('common.active') : t('common.inactive')}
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
                <DropdownMenuItem onSelect={() => onEdit(rule.id)}>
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
            <GitBranch className="h-4 w-4 text-warning" aria-hidden="true" />
            <span className="font-semibold text-foreground tabular-nums">
              {rule._count.conditions}
            </span>
            {t('rules.card.conditions')}
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Zap className="h-4 w-4 text-info" aria-hidden="true" />
            <span className="font-semibold text-foreground tabular-nums">
              {rule._count.results}
            </span>
            {t('rules.card.actions')}
          </span>
          {windowTime && (
            <span
              className="inline-flex min-w-0 items-center gap-1.5"
              title={windowDaysLabel || t('rules.form.window.everyDay')}
            >
              <CalendarClock
                className="h-4 w-4 shrink-0 text-chart-1"
                aria-hidden="true"
              />
              <span className="truncate">
                {windowDaysLabel
                  ? `${windowDaysLabel} · ${windowTime}`
                  : windowTime}
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/30 px-4 py-2.5 text-xs text-muted-foreground">
          <span className="shrink-0 whitespace-nowrap">
            {rule.timestamp ? formatDate(rule.timestamp) : '—'}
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
            <DialogTitle>{t('rules.card.deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t('common.confirmDelete', { name: rule.name })}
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
