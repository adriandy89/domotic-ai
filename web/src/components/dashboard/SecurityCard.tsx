import {
  ChevronRight,
  Droplets,
  Flame,
  ShieldAlert,
  ShieldCheck,
  DoorOpen,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { SecurityIssue, SecurityKind } from '../../lib/dashboard-summary';
import { cn } from '../../lib/utils';
import type { Home } from '../../store/useHomesStore';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';

const KIND: Record<
  SecurityKind,
  { Icon: typeof Flame; label: string; tone: string }
> = {
  smoke: {
    Icon: Flame,
    label: 'dashboard.security.smoke',
    tone: 'text-destructive',
  },
  gas: {
    Icon: Flame,
    label: 'dashboard.security.gas',
    tone: 'text-destructive',
  },
  waterLeak: {
    Icon: Droplets,
    label: 'dashboard.security.waterLeak',
    tone: 'text-destructive',
  },
  open: {
    Icon: DoorOpen,
    label: 'dashboard.security.open',
    tone: 'text-warning',
  },
};

interface SecurityCardProps {
  issues: SecurityIssue[];
  homes: Record<string, Home>;
  className?: string;
}

/** One big status (all closed / N issues) and the list of what is wrong. */
export function SecurityCard({ issues, homes, className }: SecurityCardProps) {
  const { t } = useTranslation();
  const secure = issues.length === 0;
  const critical = issues.some((i) => i.kind !== 'open');
  const multiHome = new Set(issues.map((i) => i.device.home_id)).size > 1;

  return (
    <Card className={cn('bg-card/40', className)}>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-3">
        <CardTitle className="text-lg">
          {t('dashboard.security.title')}
        </CardTitle>
        <Link
          to="/reports/security"
          className="inline-flex items-center gap-0.5 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('dashboard.network.viewReport')}
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          className={cn(
            'flex items-center gap-4 rounded-xl p-4',
            secure
              ? 'bg-success/10'
              : critical
                ? 'bg-destructive/10'
                : 'bg-warning/10',
          )}
          role="status"
        >
          <span
            className={cn(
              'flex h-12 w-12 shrink-0 items-center justify-center rounded-full',
              secure
                ? 'bg-success/15 text-success'
                : critical
                  ? 'bg-destructive/15 text-destructive'
                  : 'bg-warning/15 text-warning',
            )}
          >
            {secure ? (
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            ) : (
              <ShieldAlert
                className={cn(
                  'h-6 w-6',
                  critical && 'motion-safe:animate-pulse',
                )}
                aria-hidden="true"
              />
            )}
          </span>
          <div className="min-w-0">
            <p className="font-display text-lg font-semibold text-foreground">
              {secure
                ? t('dashboard.security.systemSecure')
                : t('dashboard.security.issues', { count: issues.length })}
            </p>
            <p className="text-sm text-muted-foreground">
              {secure
                ? t('dashboard.security.allSecure')
                : t('dashboard.security.attention')}
            </p>
          </div>
        </div>

        {!secure && (
          <ul className="max-h-56 space-y-1.5 overflow-y-auto custom-scrollbar">
            {issues.map(({ device, kind }) => {
              const { Icon, label, tone } = KIND[kind];
              return (
                <li
                  key={`${device.id}-${kind}`}
                  className="flex items-center justify-between gap-3 rounded-lg bg-background/40 px-3 py-2"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon
                      className={cn('h-4 w-4 shrink-0', tone)}
                      aria-hidden="true"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {device.name}
                      </span>
                      {multiHome && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {homes[device.home_id]?.name}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className={cn('shrink-0 text-xs font-semibold', tone)}>
                    {t(label)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
