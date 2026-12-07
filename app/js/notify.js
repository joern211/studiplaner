// Systembenachrichtigungen über den Service Worker. Es gibt keinen Server: Benachrichtigungen
// entstehen, wenn die App offen ist oder geöffnet wird, und – wo der Browser es erlaubt
// (Chrome/Android, installierte App) – zusätzlich per „Periodic Background Sync“ aus dem
// lokal gespeicherten Plan. Nichts davon verlässt das Gerät.
const DATA_CACHE = 'studiplaner-data';
const scheduleUrl = () => new URL('__erinnerungen.json', location.href).href;
const notifiedUrl = () => new URL('__benachrichtigt.json', location.href).href;

export function notifySupport() {
  if (!('serviceWorker' in navigator)) return 'unsupported';
  if (!('Notification' in window)) {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    return ios ? 'ios-browser' : 'unsupported';
  }
  return Notification.permission; // default | granted | denied
}

export async function requestNotify() {
  if (!('Notification' in window)) return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}

async function registration() {
  const reg = await navigator.serviceWorker.getRegistration();
  if (reg && reg.active) return reg;
  return Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 3000))]);
}

async function readJSON(url, fallback) {
  try {
    const c = await caches.open(DATA_CACHE);
    const res = await c.match(url);
    return res ? await res.json() : fallback;
  } catch { return fallback; }
}
async function writeJSON(url, value) {
  try {
    const c = await caches.open(DATA_CACHE);
    await c.put(url, new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } }));
  } catch { /* Cache nicht verfügbar */ }
}

export const notificationText = (r, hide) => (hide
  ? { title: 'StudiPlaner', body: r.kind === 'block' ? 'Ein Lernblock beginnt bald.' : r.kind === 'tag' ? 'Dein Tagesüberblick ist da.' : 'Erinnerung an eine Frist.' }
  : { title: r.title, body: r.body });

/** Zeigt Benachrichtigungen, die noch nicht (auch nicht vom Service Worker) gezeigt wurden. */
export async function showReminders(list, hide) {
  if (!list.length || notifySupport() !== 'granted') return 0;
  const reg = await registration();
  if (!reg) return 0;
  const done = await readJSON(notifiedUrl(), {});
  let n = 0;
  for (const r of list) {
    if (done[r.key]) continue;
    const { title, body } = notificationText(r, hide);
    try {
      await reg.showNotification(title, { body, tag: r.key, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { taskId: r.taskId || null } });
      done[r.key] = new Date().toISOString();
      n++;
    } catch { /* z. B. Berechtigung zurückgezogen */ }
  }
  await writeJSON(notifiedUrl(), pruneNotified(done));
  return n;
}

export async function testNotification(hide) {
  const reg = await registration();
  if (!reg || notifySupport() !== 'granted') return false;
  const t = hide ? { title: 'StudiPlaner', body: 'Test: Benachrichtigungen funktionieren.' } : { title: 'StudiPlaner: Test', body: 'Benachrichtigungen funktionieren. Erinnerungen kommen zu den eingestellten Zeiten.' };
  await reg.showNotification(t.title, { body: t.body, tag: 'test', icon: 'icons/icon-192.png' });
  return true;
}

/** Plan der nächsten Erinnerungen für den Service Worker hinterlegen (nur lokal im Cache). */
export async function syncSchedule(list, hide) {
  if (!('caches' in window)) return;
  const entries = list.slice(0, 150).map((r) => ({ key: r.key, ms: r.ms, taskId: r.taskId || null, ...notificationText(r, hide) }));
  await writeJSON(scheduleUrl(), { updated: Date.now(), entries });
}

/** Hintergrundprüfung anmelden, wo verfügbar (Chrome/Android mit installierter App). */
export async function registerBackgroundCheck() {
  try {
    const reg = await registration();
    if (!reg || !('periodicSync' in reg)) return false;
    const p = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (p.state !== 'granted') return false;
    await reg.periodicSync.register('studiplaner-erinnerungen', { minInterval: 60 * 60 * 1000 });
    return true;
  } catch { return false; }
}

function pruneNotified(done) {
  const cutoff = Date.now() - 60 * 86400000;
  for (const [k, at] of Object.entries(done)) if (Date.parse(at) < cutoff) delete done[k];
  return done;
}
