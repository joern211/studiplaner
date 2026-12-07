// Service Worker: hält die App-Dateien offline bereit. Persönliche Daten liegen
// ausschließlich im localStorage des Browsers und werden hier nie berührt –
// ein Update tauscht nur die App-Dateien aus. Für Erinnerungen legt die App einen
// kleinen Plan (Zeitpunkt + Text) im lokalen Cache „studiplaner-data“ ab.
const VERSION = 'studiplaner-1.1.0';
const DATA_CACHE = 'studiplaner-data';
const FILES = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/app.js',
  './js/dates.js',
  './js/model.js',
  './js/plan.js',
  './js/importer.js',
  './js/sanitize.js',
  './js/reminders.js',
  './js/insights.js',
  './js/notify.js',
  './js/crypto.js',
  './js/ics.js',
  './js/store.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('studiplaner-') && k !== VERSION && k !== DATA_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    if (req.mode === 'navigate') {
      const hit = await cache.match('./index.html');
      if (hit) return hit;
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      return await fetch(req);
    } catch (err) {
      if (req.mode === 'navigate') return (await cache.match('./')) || Response.error();
      return Response.error();
    }
  })());
});

// ---------- Erinnerungen im Hintergrund (wo der Browser es unterstützt) ----------
const url = (name) => new URL(name, self.registration.scope).href;
async function readJSON(name, fallback) {
  try {
    const res = await (await caches.open(DATA_CACHE)).match(url(name));
    return res ? await res.json() : fallback;
  } catch { return fallback; }
}
async function checkReminders() {
  const plan = await readJSON('__erinnerungen.json', { entries: [] });
  const done = await readJSON('__benachrichtigt.json', {});
  const now = Date.now();
  let changed = false;
  for (const r of plan.entries || []) {
    if (done[r.key] || r.ms > now || r.ms < now - 12 * 3600000) continue;
    await self.registration.showNotification(String(r.title).slice(0, 200), { body: String(r.body || '').slice(0, 500), tag: r.key, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { taskId: r.taskId || null } });
    done[r.key] = new Date(now).toISOString();
    changed = true;
  }
  if (changed) await (await caches.open(DATA_CACHE)).put(url('__benachrichtigt.json'), new Response(JSON.stringify(done), { headers: { 'content-type': 'application/json' } }));
}
self.addEventListener('periodicsync', (e) => {
  if (e.tag === 'studiplaner-erinnerungen') e.waitUntil(checkReminders());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = e.notification.data && e.notification.data.taskId;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = all.find((c) => c.url.startsWith(self.registration.scope));
    if (client) {
      await client.focus();
      if (id) client.postMessage({ type: 'open-task', id });
      return;
    }
    await self.clients.openWindow(id ? `./?aufgabe=${encodeURIComponent(id)}` : './');
  })());
});
