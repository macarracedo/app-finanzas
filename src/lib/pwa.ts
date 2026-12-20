import { useEffect, useState } from 'react';
import { BRANCH_NAME, BRANCH_NAME_ENUM } from '../information';

export type PwaIconStyle = 'circle' | 'transparent';

const ICON_STYLE_STORAGE_KEY = 'pwa_icon_style';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function isProPwaEnvironment(): boolean {
  if (typeof window === 'undefined') return BRANCH_NAME === BRANCH_NAME_ENUM.PRO;
  return BRANCH_NAME === BRANCH_NAME_ENUM.PRO && window.location.hostname !== 'gdg-private-dev.web.app';
}

export function getSavedPwaIconStyle(): PwaIconStyle {
  if (typeof window === 'undefined') return 'circle';
  try {
    return window.localStorage.getItem(ICON_STYLE_STORAGE_KEY) === 'transparent' ? 'transparent' : 'circle';
  } catch {
    return 'circle';
  }
}

/** Updates the active manifest and Apple touch icon according to branch (dev vs main) and user icon choice. */
export function applyPwaManifest(style?: PwaIconStyle): void {
  if (typeof document === 'undefined') return;
  const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  const appleIconLink = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  const isPro = isProPwaEnvironment();

  if (!isPro) {
    if (manifestLink) manifestLink.href = '/manifest-dev.webmanifest';
    if (appleIconLink) appleIconLink.href = '/assets/icons/pwa/dev-circle-apple-180.png';
    return;
  }

  const chosen = style ?? getSavedPwaIconStyle();
  try {
    window.localStorage.setItem(ICON_STYLE_STORAGE_KEY, chosen);
  } catch {
    /* ignore storage errors */
  }
  if (manifestLink) {
    manifestLink.href = chosen === 'transparent' ? '/manifest-transparent.webmanifest' : '/manifest.webmanifest';
  }
  if (appleIconLink) {
    appleIconLink.href = '/assets/icons/pwa/apple-touch-icon.png';
  }
}

/** Registers the PWA service worker and applies the branch-specific manifest. */
export function registerServiceWorker(): void {
  applyPwaManifest();
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Tracks PWA installability via beforeinstallprompt and exposes icon style selection + install trigger. */
export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState<boolean>(() => isStandaloneMode());
  const [iconStyle, setIconStyleState] = useState<PwaIconStyle>(() => getSavedPwaIconStyle());
  const isPro = isProPwaEnvironment();

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  function setIconStyle(next: PwaIconStyle) {
    setIconStyleState(next);
    applyPwaManifest(next);
  }

  async function install(): Promise<boolean> {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }

  return {
    canInstall: Boolean(deferredPrompt) && !installed,
    installed,
    isPro,
    iconStyle,
    setIconStyle,
    install,
  };
}
