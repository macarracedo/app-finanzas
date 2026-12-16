import { useEffect, useState } from 'react';

export type ThemeMode = 'auto' | 'light' | 'dark';

const STORAGE_KEY = 'app_theme_mode';

function getSystemDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function getThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'auto';
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === 'light' || saved === 'dark' || saved === 'auto') {
    return saved;
  }
  return 'auto';
}

export function applyTheme(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const resolved = mode === 'auto' ? (getSystemDark() ? 'dark' : 'light') : mode;
  document.documentElement.setAttribute('data-theme', resolved);
  const favicon = document.getElementById('app-favicon') as HTMLLinkElement | null;
  if (favicon) {
    favicon.href =
      resolved === 'dark' ? '/assets/icons/negative/favicon.ico' : '/assets/icons/positive/favicon.ico';
  }
}

export function setThemeMode(mode: ThemeMode): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, mode);
  }
  applyTheme(mode);
}

export function initTheme(): void {
  applyTheme(getThemeMode());
  if (typeof window === 'undefined' || !window.matchMedia) return;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (getThemeMode() === 'auto') {
      applyTheme('auto');
    }
  };
  media.addEventListener('change', onChange);
}

export function useTheme(): [ThemeMode, (mode: ThemeMode) => void] {
  const [mode, setMode] = useState<ThemeMode>(() => getThemeMode());

  useEffect(() => {
    applyTheme(mode);
  }, [mode]);

  const update = (next: ThemeMode) => {
    setThemeMode(next);
    setMode(next);
  };

  return [mode, update];
}

export function getResolvedTheme(): 'light' | 'dark' {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
  }
  const mode = getThemeMode();
  return mode === 'auto' ? (getSystemDark() ? 'dark' : 'light') : mode;
}

export function useResolvedTheme(): 'light' | 'dark' {
  const [resolved, setResolved] = useState<'light' | 'dark'>(() => getResolvedTheme());

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const observer = new MutationObserver(() => {
      setResolved(getResolvedTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, []);

  return resolved;
}

/** Returns the positive image by default (light theme) and the negative one in dark theme. */
export function getThemedImage(positiveSrc: string, negativeSrc?: string): string {
  return getResolvedTheme() === 'dark' && negativeSrc ? negativeSrc : positiveSrc;
}
