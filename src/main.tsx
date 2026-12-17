import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/heebo';
import './styles.css';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';

// Updates. The browser only looks for a new version when the app is opened from scratch, and an
// installed app on a phone is usually just brought back from the background. So look again every
// time it comes back to the screen (at most every 2 minutes); a new version reloads the app at once,
// right as it is opened, before anything is typed.
registerSW({
  immediate: true,
  onRegisteredSW(_url, reg) {
    if (!reg) return;
    let last = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - last < 120_000) return;
      last = Date.now();
      reg.update().catch(() => undefined);
    });
  },
});

// Ask the browser never to evict this app's data (it lives only on this device).
navigator.storage?.persist?.().catch(() => undefined);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
