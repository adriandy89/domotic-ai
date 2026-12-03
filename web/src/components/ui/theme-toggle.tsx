import { Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useThemeStore } from '../../store/useThemeStore';
import { Button } from './button';

export function ThemeToggle() {
  const { t } = useTranslation();
  const resolved = useThemeStore((s) => s.resolved);
  const setTheme = useThemeStore((s) => s.setTheme);

  return (
    <Button
      variant="ghost"
      size="icon"
      // Toggle against what is painted, so the first click from "system" always changes something.
      onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}
      className="rounded-full"
      aria-label={t('common.toggleTheme')}
    >
      <Sun className="h-[1.2rem] w-[1.2rem] rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0 text-warning" />
      <Moon className="absolute h-[1.2rem] w-[1.2rem] rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100 text-primary" />
    </Button>
  );
}
