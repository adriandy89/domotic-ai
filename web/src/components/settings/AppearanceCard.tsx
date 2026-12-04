import { Check, Monitor, Moon, Palette, Sun } from 'lucide-react';
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { rovingIndex } from '../../lib/roving';
import { cn } from '../../lib/utils';
import { useThemeStore } from '../../store/useThemeStore';
import {
  THEME_MODES,
  THEME_STYLES,
  type ThemeMode,
} from '../../themes/registry';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../ui/card';
import { SegmentedControl } from '../ui/segmented-control';
import { ThemePreview } from './ThemePreview';

const MODE_ICONS: Record<ThemeMode, typeof Sun> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
};

export default function AppearanceCard() {
  const { t } = useTranslation();
  const theme = useThemeStore((s) => s.theme);
  const style = useThemeStore((s) => s.style);
  const resolved = useThemeStore((s) => s.resolved);
  const setTheme = useThemeStore((s) => s.setTheme);
  const setStyle = useThemeStore((s) => s.setStyle);
  const modeLabelId = useId();
  const styleLabelId = useId();
  const styleRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedStyle = THEME_STYLES.indexOf(style);

  const onStyleKeyDown = (e: React.KeyboardEvent) => {
    const next = rovingIndex(selectedStyle, e.key, THEME_STYLES.length);
    if (next === null) return;
    e.preventDefault();
    setStyle(THEME_STYLES[next]);
    styleRefs.current[next]?.focus();
  };

  return (
    <Card className="border-border">
      <CardHeader className="flex flex-row items-center space-x-2 pb-3">
        <div className="p-3 bg-primary/10 rounded-full">
          <Palette className="h-8 w-8 text-primary" />
        </div>
        <div>
          <CardTitle className="text-xl">
            {t('settings.appearance.title')}
          </CardTitle>
          <CardDescription>
            {t('settings.appearance.description')}
          </CardDescription>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        <section className="space-y-2">
          <h3 id={modeLabelId} className="text-sm font-medium">
            {t('settings.appearance.mode')}
          </h3>
          <SegmentedControl
            aria-labelledby={modeLabelId}
            value={theme}
            onValueChange={setTheme}
            className="w-full max-w-md"
            options={THEME_MODES.map((mode) => {
              const Icon = MODE_ICONS[mode];
              return {
                value: mode,
                icon: <Icon className="h-4 w-4" />,
                label: t(`common.themeMode.${mode}`),
              };
            })}
          />
          <p className="text-xs text-muted-foreground">
            {t('settings.appearance.modeHint')}
          </p>
        </section>

        <section className="space-y-2">
          <div>
            <h3 id={styleLabelId} className="text-sm font-medium">
              {t('settings.appearance.style')}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t('settings.appearance.styleHint')}
            </p>
          </div>
          <div
            role="radiogroup"
            aria-labelledby={styleLabelId}
            onKeyDown={onStyleKeyDown}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            {THEME_STYLES.map((id, i) => {
              const checked = id === style;
              return (
                <button
                  key={id}
                  ref={(el) => {
                    styleRefs.current[i] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  aria-labelledby={`${styleLabelId}-${id}-name`}
                  aria-describedby={`${styleLabelId}-${id}-desc`}
                  tabIndex={checked ? 0 : -1}
                  onClick={() => setStyle(id)}
                  className={cn(
                    'flex flex-col gap-2 rounded-xl border p-2 text-left transition-colors',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                    checked
                      ? 'border-primary ring-2 ring-primary/40'
                      : 'border-border hover:border-primary/50',
                  )}
                >
                  <ThemePreview style={id} />
                  <span className="flex items-start justify-between gap-2 px-1 pb-1">
                    <span className="min-w-0">
                      {/* The name is set in the style's own display font. */}
                      <span
                        id={`${styleLabelId}-${id}-name`}
                        data-style={id}
                        data-theme={resolved}
                        className="block font-display text-sm font-semibold"
                      >
                        {t(`settings.appearance.styles.${id}.name`)}
                      </span>
                      <span
                        id={`${styleLabelId}-${id}-desc`}
                        className="block text-xs text-muted-foreground"
                      >
                        {t(`settings.appearance.styles.${id}.description`)}
                      </span>
                    </span>
                    {checked && (
                      <span className="shrink-0 rounded-full bg-primary p-0.5 text-primary-foreground">
                        <Check className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </CardContent>
    </Card>
  );
}
