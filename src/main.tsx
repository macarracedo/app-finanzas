import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import App from './App';
import './styles.css';
import { BRANCH_NAME, CURRENT_VERSION } from './information';
import { initTheme } from './lib/theme';
import { registerServiceWorker } from './lib/pwa';

initTheme();
registerServiceWorker();

const DEV_SITE_ORIGIN = 'https://gdg-private-dev.web.app';

if (typeof window !== 'undefined') {
  const devMatch = window.location.pathname.match(/^(.*?)\/dev\/?$/);
  if (devMatch) {
    const cleanPath = devMatch[1] || '/';
    if (window.location.origin === DEV_SITE_ORIGIN) {
      window.history.replaceState(null, '', `${cleanPath}${window.location.search}${window.location.hash}`);
    } else {
      window.location.replace(`${DEV_SITE_ORIGIN}${cleanPath}${window.location.search}${window.location.hash}`);
    }
  }
  console.log(`v${CURRENT_VERSION}\n${BRANCH_NAME.toUpperCase()}`);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
