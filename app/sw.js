/* Service worker mínimo de la versión web de demostración del MVP 1.0 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
