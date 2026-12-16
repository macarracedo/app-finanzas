import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import App from './App';
import './styles.css';
import { BRANCH_NAME, CURRENT_VERSION } from './information';
import { initTheme } from './lib/theme';

initTheme();

if (typeof window !== 'undefined') {
  console.log(`v${CURRENT_VERSION}\n${BRANCH_NAME.toUpperCase()}`);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
