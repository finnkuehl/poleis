// Registers the service worker (offline play). Only in the normal production build:
// never in dev (it would cache the dev server) and never in director mode.

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || import.meta.env.MODE === 'regie') return;
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    // Relative to the page; BASE_URL is "/poleis/" on GitHub Pages
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .catch((error: unknown) => console.warn('Service worker not registered', error));
  });
}
