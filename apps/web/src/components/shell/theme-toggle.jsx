'use client';

import { Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

/** "Dark" / "Light" switch (top bar and login page). */
export function ThemeToggle({ className, wide = false }) {
  const { theme, toggle } = useTheme();
  const dark = theme === 'dark';
  return (
    <Button
      type="button"
      variant="outline"
      onClick={toggle}
      aria-pressed={dark}
      className={cn('h-9 gap-1.5 font-semibold', wide && 'w-full', className)}
    >
      {dark ? (
        <Sun className="size-4" aria-hidden="true" />
      ) : (
        <Moon className="size-4" aria-hidden="true" />
      )}
      {wide ? (dark ? 'Switch to light mode' : 'Switch to dark mode') : dark ? 'Light' : 'Dark'}
    </Button>
  );
}
