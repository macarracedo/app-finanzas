import { useState } from 'react';

export type ViewMode = 'cards' | 'table';

const STORAGE_KEY = 'app_default_view_mode';

export function getDefaultViewMode(): ViewMode {
  if (typeof window === 'undefined') return 'cards';
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === 'cards' || saved === 'table') return saved;
  return 'cards';
}

export function setDefaultViewMode(mode: ViewMode): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, mode);
  }
}

export function useDefaultViewMode(): [ViewMode, (mode: ViewMode) => void] {
  const [mode, setMode] = useState<ViewMode>(() => getDefaultViewMode());

  const update = (next: ViewMode) => {
    setDefaultViewMode(next);
    setMode(next);
  };

  return [mode, update];
}
