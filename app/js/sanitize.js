// Strenge Eingangsprüfung für alles, was von außen kommt (Import, Backup, localStorage).
// Übernommen werden nur bekannte Felder mit gültigem Typ/Format. Freitexte werden später
// beim Anzeigen immer maskiert; Felder, die direkt in Klassen/Attribute gelangen
// (Bereich, Status, Datum, Uhrzeit, ids), sind hier auf feste Werte/Formate beschränkt.
// Gültige Daten bleiben unverändert (gleicher Hash beim erneuten Import).

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID = /^[A-Za-z0-9._:-]{1,80}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}([T ][0-9:.]{4,12}Z?)?$/;

export const LIMITS = { items: 5000, blocks: 200, exceptions: 400, text: 4000, short: 300, fileBytes: 5 * 1024 * 1024 };

const ENUM = {
  type: ['task', 'event', 'presence'],
  area: ['studium', 'ausbildung'],
  status: ['offen', 'in_arbeit', 'erledigt', 'wartet'],
  eventStatus: ['fest', 'vorlaeufig', 'offen'],
  freq: ['weekly'],
};

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = LIMITS.short) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v).slice(0, max) : '');
const date = (v) => (typeof v === 'string' && DATE.test(v) ? v : null);
const time = (v) => (typeof v === 'string' && TIME.test(v) ? v : null);
const bool = (v) => v === true;
const oneOf = (v, list, def) => (list.includes(v) ? v : def);
const int = (v, min, max, def) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(max, Math.max(min, Math.round(Number(v)))) : def);
const stamp = (v) => (typeof v === 'string' && STAMP.test(v) ? v : null);
export const isId = (v) => typeof v === 'string' && ID.test(v);

/** Kopiert nur vorhandene Schlüssel: fehlende Felder werden nicht ergänzt (Hash bleibt gleich). */
function copy(src, spec) {
  const out = {};
  for (const [k, fn] of Object.entries(spec)) {
    if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
    out[k] = src[k] === null ? null : fn(src[k]);
  }
  return out;
}

const ORIGIN = { source: (v) => str(v, 120), hash: (v) => str(v, 40), importedAt: stamp, pendingHash: (v) => str(v, 40) };
const DUE = { date, time, tentative: bool, open: bool, note: (v) => str(v) };
const SUBMITTED = { date, note: (v) => str(v) };
const days = (v, max = 7) => (Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= max))].slice(0, 10) : null);

const BLOCK = {
  id: (v) => v, title: (v) => str(v), notes: (v) => str(v, LIMITS.text), minutes: (v) => int(v, 5, 600, 60),
  date, time, done: bool, doneAt: stamp, repeat: bool, notBefore: date, plan: (v) => str(v), repeatOf: (v) => (isId(v) ? v : null),
};
const COMMON = {
  id: (v) => v, type: (v) => v, area: (v) => oneOf(v, ENUM.area, 'studium'), module: (v) => str(v, 120), category: (v) => str(v, 80),
  title: (v) => str(v), notes: (v) => str(v, LIMITS.text), unclear: (v) => (typeof v === 'string' ? str(v, 1000) : null),
  edited: bool, created: stamp, origin: (v) => (isObj(v) ? copy(v, ORIGIN) : null),
};
const TASK = {
  ...COMMON, status: (v) => oneOf(v, ENUM.status, 'offen'), prevStatus: (v) => oneOf(v, ENUM.status, null), priority: (v) => int(v, 1, 3, 2),
  due: (v) => (isObj(v) ? copy(v, DUE) : null), notBefore: date, submittable: bool,
  submitted: (v) => (isObj(v) ? copy(v, SUBMITTED) : null),
  blocks: (v) => (Array.isArray(v) ? v.filter((b) => isObj(b) && isId(b.id)).slice(0, LIMITS.blocks).map((b) => copy(b, BLOCK)) : []),
  remindDays: (v) => days(v, 60),
};
const EXCEPTION = {
  title: (v) => str(v), start: time, end: time, module: (v) => str(v, 120), category: (v) => str(v, 80),
  eventStatus: (v) => oneOf(v, ENUM.eventStatus, null), location: (v) => str(v), cancelled: bool, note: (v) => str(v, 1000),
};
function exceptions(v) {
  const out = {};
  if (!isObj(v)) return out;
  for (const [k, ex] of Object.entries(v).slice(0, LIMITS.exceptions)) if (DATE.test(k) && isObj(ex)) out[k] = copy(ex, EXCEPTION);
  return out;
}
const RECUR = { freq: (v) => oneOf(v, ENUM.freq, 'weekly'), until: date, exceptions };
const EVENT = {
  ...COMMON, location: (v) => str(v), date, endDate: date, start: time, end: time,
  eventStatus: (v) => oneOf(v, ENUM.eventStatus, 'fest'), recur: (v) => (isObj(v) ? copy(v, RECUR) : null), blocksDay: bool,
};
const UNCLEAR_DAY = { start: time, end: time, note: (v) => str(v, 1000) };
function unclearDays(v) {
  const out = {};
  if (!isObj(v)) return out;
  for (const [k, d] of Object.entries(v)) if (/^[1-7]$/.test(k) && isObj(d)) out[k] = copy(d, UNCLEAR_DAY);
  return out;
}
const PRESENCE = {
  ...COMMON, from: date, until: date, weekdays: (v) => (days(v) || []).filter((d) => d >= 1), start: (v) => time(v) || '07:00', end: (v) => time(v) || '17:00',
  fullDays: (v) => (days(v) || []).filter((d) => d >= 1), noneBeforeIfUniStartsBy: time, unclearDays, eventStatus: (v) => oneOf(v, ENUM.eventStatus, 'fest'),
};

/** Einzelnen Eintrag prüfen; ungültige Einträge (ohne id/Typ/Datum) ergeben null. */
export function sanitizeItem(it) {
  if (!isObj(it) || !isId(it.id) || !ENUM.type.includes(it.type)) return null;
  const spec = it.type === 'task' ? TASK : it.type === 'event' ? EVENT : PRESENCE;
  const out = copy(it, spec);
  if (it.type === 'presence' && (!out.from || !out.until)) return null;
  if (it.type === 'event' && !out.date) return null;
  return out;
}

export function sanitizeItems(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const it of list.slice(0, LIMITS.items)) {
    const s = sanitizeItem(it);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}

const SETTINGS = {
  theme: (v) => oneOf(v, ['auto', 'dark', 'light'], 'auto'), weg: (v) => int(v, 0, 240, 15), pause: (v) => int(v, 0, 240, 30),
  minWindow: (v) => int(v, 15, 480, 60), studyStart: (v) => time(v) || '08:00', studyEnd: (v) => time(v) || '21:30',
  buffer: (v) => int(v, 0, 120, 10), blockMinutes: (v) => int(v, 10, 240, 60), studyDays: (v) => (days(v) || []).filter((d) => d >= 1),
  remindDays: (v) => days(v, 60) || [], remindTime: (v) => time(v) || '08:00', remindHours: (v) => int(v, 0, 48, 0),
  remindBlocks: (v) => int(v, 0, 120, 0), dailyTime: (v) => time(v), notify: bool, hideContent: bool,
  features: (v) => {
    const out = {};
    if (isObj(v)) for (const [k, x] of Object.entries(v)) if (/^[a-zA-Z]{1,30}$/.test(k)) out[k] = x === true;
    return out;
  },
};
export function sanitizeSettings(s, defaults) {
  return { ...defaults, ...(isObj(s) ? copy(s, SETTINGS) : {}), features: { ...defaults.features, ...(isObj(s) && isObj(s.features) ? SETTINGS.features(s.features) : {}) } };
}

const META = {
  created: stamp, lastBackup: stamp,
  imports: (v) => (Array.isArray(v) ? v.filter(isObj).slice(-20).map((i) => ({ source: str(i.source, 120), title: str(i.title, 200), at: stamp(i.at), counts: isObj(i.counts) ? copy(i.counts, { add: (n) => int(n, 0, 1e5, 0), update: (n) => int(n, 0, 1e5, 0), keep: (n) => int(n, 0, 1e5, 0), same: (n) => int(n, 0, 1e5, 0), deleted: (n) => int(n, 0, 1e5, 0) }) : {} })) : []),
  reminders: (v) => {
    const out = { seen: {}, dismissed: {} };
    if (!isObj(v)) return out;
    for (const k of ['seen', 'dismissed']) if (isObj(v[k])) for (const [key, at] of Object.entries(v[k]).slice(-2000)) if (/^[A-Za-z0-9._:|-]{1,160}$/.test(key) && typeof at === 'string') out[k][key] = at.slice(0, 30);
    return out;
  },
};
export function sanitizeMeta(m, defaults) {
  return { ...defaults, ...(isObj(m) ? copy(m, META) : {}) };
}
export const sanitizeIds = (v) => (Array.isArray(v) ? [...new Set(v.filter(isId))].slice(0, LIMITS.items) : []);
