import { useTranslation } from 'react-i18next';
import type { ResolvedMode, ThemeStyle } from '../../themes/registry';

const MODES: readonly ResolvedMode[] = ['light', 'dark'];

/**
 * A miniature app painted with a style's real tokens: light half and dark
 * half side by side. Each half sets its own data-style/data-theme, so the CSS
 * variables resolve for that style whatever the app is using. Only token
 * classes (never `dark:`), so the app's own mode does not leak in.
 */
export function ThemePreview({ style }: { style: ThemeStyle }) {
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-2 overflow-hidden rounded-lg border border-border"
    >
      {MODES.map((mode) => (
        <MiniApp key={mode} style={style} mode={mode} />
      ))}
    </div>
  );
}

function MiniApp({ style, mode }: { style: ThemeStyle; mode: ResolvedMode }) {
  const { i18n } = useTranslation();
  const temperature = new Intl.NumberFormat(i18n.language, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(21.5);

  return (
    <div data-style={style} data-theme={mode} className="app-canvas flex h-28">
      {/* Sidebar */}
      <div className="flex w-1/4 flex-col gap-1.5 border-r border-border bg-sidebar p-1.5">
        <div className="h-2.5 w-2.5 rounded-sm bg-brand" />
        <div className="h-1.5 rounded-full bg-primary" />
        <div className="h-1.5 w-4/5 rounded-full bg-muted-foreground/30" />
        <div className="h-1.5 w-3/5 rounded-full bg-muted-foreground/30" />
      </div>

      {/* Content */}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-1.5">
        <div className="h-2 w-1/2 rounded-full bg-foreground/80" />
        <div className="surface flex flex-1 flex-col justify-between rounded-md border border-border p-1.5">
          <div className="flex items-center justify-between gap-1">
            <span className="font-mono text-[11px] font-semibold leading-none tabular-nums text-card-foreground">
              {`${temperature}°`}
            </span>
            <span className="flex h-3 w-5 shrink-0 items-center justify-end rounded-full bg-primary p-[2px]">
              <span className="h-2 w-2 rounded-full bg-primary-foreground" />
            </span>
          </div>
          <div className="flex items-center gap-1">
            <span className="h-1.5 w-5 rounded-full bg-success" />
            <span className="h-1.5 w-3 rounded-full bg-warning" />
            <span className="h-1.5 w-2 rounded-full bg-destructive" />
          </div>
        </div>
        <div className="flex gap-1">
          <div className="h-3 flex-1 rounded-sm bg-primary shadow-glow" />
          <div className="h-3 w-1/3 rounded-sm border border-border bg-card" />
        </div>
      </div>
    </div>
  );
}
