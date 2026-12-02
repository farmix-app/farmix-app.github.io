/* Service worker de FARMIX 1.0.
   Guarda en el teléfono el lector de cajas (fe/) para que el escáner abra al instante y funcione sin internet:
   - fe/vendor/** (motor y modelos de lectura, no cambian): primero lo guardado.
   - fe/*.js (módulos del escáner): lo guardado al instante y se actualiza en segundo plano.
   Lo demás va directo a la red, como antes. */
const CACHE = 'farmix-fe-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('farmix-fe-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url); if (u.origin !== location.origin || !u.pathname.includes('/fe/')) return;
  const fijo = u.pathname.includes('/fe/vendor/');
  e.respondWith((async () => {
    const c = await caches.open(CACHE), hit = await c.match(r, { ignoreSearch: true });
    const red = fetch(r).then(res => { if (res && res.ok && res.type === 'basic') c.put(r, res.clone()); return res; });
    if (hit) { if (!fijo) e.waitUntil(red.catch(() => {})); return hit; }
    return red;
  })());
});
