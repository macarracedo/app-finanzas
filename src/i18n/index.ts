import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import es from './es';

// Start in Spanish; add more languages by creating `xx.ts` with the same shape as `es`
// and registering it here. The active language follows OrganizationSettings.locale.
export const resources = {
  es: { translation: es },
} as const;

void i18n.use(initReactI18next).init({
  resources,
  lng: 'es',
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
