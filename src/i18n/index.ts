import { useState } from 'react';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import es from './es';
import en from './en';
import gl from './gl';

export type AppLanguage = 'es' | 'en' | 'gl';
export type LanguageMode = 'auto' | AppLanguage;

const STORAGE_KEY = 'app_language_mode';

export const resources = {
  es: { translation: es },
  en: { translation: en },
  gl: { translation: gl },
} as const;

function detectSystemLanguage(): AppLanguage {
  if (typeof navigator === 'undefined') return 'es';
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const lang of langs) {
    const code = lang?.toLowerCase().split('-')[0];
    if (code === 'gl') return 'gl';
    if (code === 'en') return 'en';
    if (code === 'es') return 'es';
  }
  return 'es';
}

export function getLanguageMode(): LanguageMode {
  if (typeof window === 'undefined') return 'auto';
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === 'es' || saved === 'en' || saved === 'gl' || saved === 'auto') {
    return saved;
  }
  return 'auto';
}

export function resolveLanguage(mode: LanguageMode): AppLanguage {
  return mode === 'auto' ? detectSystemLanguage() : mode;
}

export function setLanguageMode(mode: LanguageMode): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, mode);
  }
  void i18n.changeLanguage(resolveLanguage(mode));
}

export function useLanguage(): [LanguageMode, (mode: LanguageMode) => void] {
  const [mode, setMode] = useState<LanguageMode>(() => getLanguageMode());

  const update = (next: LanguageMode) => {
    setLanguageMode(next);
    setMode(next);
  };

  return [mode, update];
}

void i18n.use(initReactI18next).init({
  resources,
  lng: resolveLanguage(getLanguageMode()),
  fallbackLng: 'es',
  interpolation: { escapeValue: false },
  returnNull: false,
});

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: typeof es };
  }
}

export default i18n;
