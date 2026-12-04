import { Monitor, Moon, Palette, Sun } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useThemeStore } from '../../store/useThemeStore';
import {
  THEME_MODES,
  normalizeMode,
  type ThemeMode,
} from '../../themes/registry';
import { Button } from './button';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from './dropdown-menu';

const MODE_ICONS: Record<ThemeMode, typeof Sun> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
};

interface ThemeToggleProps {
  /** Show "More styles…" (links to Settings › Appearance; needs a session). */
  showStylesLink?: boolean;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'left' | 'right';
}

/** Theme menu: light / dark / system, plus a shortcut to the style gallery. */
export function ThemeToggle({
  showStylesLink = true,
  side = 'bottom',
  align = 'right',
}: ThemeToggleProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);

  return (
    <DropdownMenu
      open={open}
      onOpenChange={setOpen}
      side={side}
      align={align}
      aria-label={t('common.themeMenu')}
      trigger={
        <Button
          variant="ghost"
          size="icon"
          className="relative rounded-full"
          aria-label={t('common.themeMenu')}
        >
          <Sun className="h-[1.2rem] w-[1.2rem] rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0 text-warning" />
          <Moon className="absolute h-[1.2rem] w-[1.2rem] rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100 text-primary" />
        </Button>
      }
    >
      <DropdownMenuRadioGroup
        value={theme}
        onValueChange={(value) => setTheme(normalizeMode(value))}
      >
        {THEME_MODES.map((mode) => {
          const Icon = MODE_ICONS[mode];
          return (
            <DropdownMenuRadioItem key={mode} value={mode}>
              <Icon className="h-4 w-4 text-muted-foreground" />
              {t(`common.themeMode.${mode}`)}
            </DropdownMenuRadioItem>
          );
        })}
      </DropdownMenuRadioGroup>
      {showStylesLink && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => navigate('/settings?tab=appearance')}
          >
            <Palette className="h-4 w-4 text-muted-foreground" />
            {t('common.themeMode.moreStyles')}
          </DropdownMenuItem>
        </>
      )}
    </DropdownMenu>
  );
}
