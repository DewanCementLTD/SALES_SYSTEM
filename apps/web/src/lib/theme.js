'use client';

// Light / dark theme (look of the DCL_Sales frontend, 30 Nov 2026). The choice is a per-browser
// convenience kept in localStorage; theme-script.js applies it before the first paint (no flash).
import { useCallback, useSyncExternalStore } from 'react';
import { THEME_KEY as KEY } from './theme-script';

const listeners = new Set();
const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const current = () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light');

/** @returns {{ theme: 'light'|'dark', toggle: () => void }} */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, current, () => 'light');
  const toggle = useCallback(() => {
    const next = current() === 'dark' ? 'light' : 'dark';
    document.documentElement.classList.toggle('dark', next === 'dark');
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* storage blocked: the choice lasts for this page only */
    }
    for (const fn of listeners) fn();
  }, []);
  return { theme, toggle };
}
