import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '../../lib/utils';

export type KpiTone =
  'primary' | 'success' | 'warning' | 'destructive' | 'info' | 'muted';

const TONES: Record<KpiTone, string> = {
  primary: 'bg-primary/10 text-primary',
  success: 'bg-success/10 text-success',
  warning: 'bg-warning/10 text-warning',
  destructive: 'bg-destructive/10 text-destructive',
  info: 'bg-info/10 text-info',
  muted: 'bg-muted text-muted-foreground',
};

interface KpiTileProps {
  icon: LucideIcon;
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  tone: KpiTone;
  /** Makes the whole tile a link. */
  to?: string;
}

/** A dashboard headline number: tinted icon, value, one line of context. */
export function KpiTile({
  icon: Icon,
  label,
  value,
  detail,
  tone,
  to,
}: KpiTileProps) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <span className={cn('rounded-lg p-1.5', TONES[tone])}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <p className="mt-2 font-display text-2xl font-semibold leading-none tabular-nums text-foreground">
        {value}
      </p>
      {detail && (
        <p className="mt-1.5 truncate text-xs text-muted-foreground">
          {detail}
        </p>
      )}
    </>
  );
  const className =
    'surface block rounded-xl border border-border p-4 transition-colors';
  return to ? (
    <Link
      to={to}
      className={cn(
        className,
        'hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
