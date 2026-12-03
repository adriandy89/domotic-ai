import { useTranslation } from 'react-i18next';
import type { ResolvedMode, ThemeStyle } from '../../themes/registry';

const MODES: readonly ResolvedMode[] = ['light', 'dark'];

/**
 * A miniature app painted with a style's real tokens: light half and dark
 * half side by side. Each half sets its own data-style/data-theme, so the CSS
 * variables resolve for that style whatever the app is using. Only token
 * classes (never `dark:`), so the app's own mode does not leak in.
 * Built from spans: it sits inside a <button>, which only allows phrasing
 * content (flex/grid children are blockified, so the layout is the same).
 */
export function ThemePreview({ style }: { style: ThemeStyle }) {
  return (
    <span
      aria-hidden="true"
      className="grid grid-cols-2 overflow-hidden rounded-lg border border-border"
    >
      {MODES.map((mode) => (
        <MiniApp key={mode} style={style} mode={mode} />
      ))}
    </span>
  );
}

function MiniApp({ style, mode }: { style: ThemeStyle; mode: ResolvedMode }) {
  const { i18n } = useTranslation();
  const temperature = new Intl.NumberFormat(i18n.language, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(21.5);

  return (
    <span data-style={style} data-theme={mode} className="app-canvas flex h-28">
      {/* Sidebar */}
      <span className="flex w-1/4 flex-col gap-1.5 border-r border-border bg-sidebar p-1.5">
        <span className="h-2.5 w-2.5 rounded-sm bg-brand" />
        <span className="h-1.5 rounded-full bg-primary" />
        <span className="h-1.5 w-4/5 rounded-full bg-muted-foreground/30" />
        <span className="h-1.5 w-3/5 rounded-full bg-muted-foreground/30" />
      </span>

      {/* Content */}
      <span className="flex min-w-0 flex-1 flex-col gap-1.5 p-1.5">
        <span className="h-2 w-1/2 rounded-full bg-foreground/80" />
        <span className="surface flex flex-1 flex-col justify-between rounded-md border border-border p-1.5">
          <span className="flex items-center justify-between gap-1">
            <span className="font-mono text-[11px] font-semibold leading-none tabular-nums text-card-foreground">
              {`${temperature}°`}
            </span>
            <span className="flex h-3 w-5 shrink-0 items-center justify-end rounded-full bg-primary p-[2px]">
              <span className="h-2 w-2 rounded-full bg-primary-foreground" />
            </span>
          </span>
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-5 rounded-full bg-success" />
            <span className="h-1.5 w-3 rounded-full bg-warning" />
            <span className="h-1.5 w-2 rounded-full bg-destructive" />
          </span>
        </span>
        <span className="flex gap-1">
          <span className="h-3 flex-1 rounded-sm bg-primary shadow-glow" />
          <span className="h-3 w-1/3 rounded-sm border border-border bg-card" />
        </span>
      </span>
    </span>
  );
}
