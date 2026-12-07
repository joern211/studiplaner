// Import mit Vorschau, Backup und Wiederherstellung (ohne DOM).
// Wiederholter Import erkennt Einträge über ihre stabile id: keine Duplikate,
// eigene Änderungen und Erledigt-/Eingereicht-Status bleiben erhalten.
import { DEFAULT_SETTINGS } from './model.js';

export const SCHEMA = 1;

export function defaultState() {
  return { schema: SCHEMA, items: [], deletedIds: [], settings: { ...DEFAULT_SETTINGS }, meta: { created: new Date().toISOString(), lastBackup: null, imports: [] } };
}

export function normalizeState(s) {
  const d = defaultState();
  if (!s || typeof s !== 'object') return d;
  return {
    schema: SCHEMA,
    items: Array.isArray(s.items) ? s.items : [],
    deletedIds: Array.isArray(s.deletedIds) ? s.deletedIds : [],
    settings: { ...d.settings, ...(s.settings || {}) },
    meta: { ...d.meta, ...(s.meta || {}) },
  };
}

export function hashItem(item) {
  const str = stableStringify(item);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}
function stableStringify(v) {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  return JSON.stringify(v);
}

/** Erkennt Dateityp und prüft die Struktur. */
export function inspectFile(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object') return { kind: null, errors: ['Keine gültige JSON-Datei.'] };
  if (obj.format === 'studiplaner-backup') {
    if (!obj.state || !Array.isArray(obj.state.items)) errors.push('Backup enthält keine Einträge.');
    return { kind: 'backup', errors };
  }
  if (obj.format === 'studiplaner-import') {
    if (!Array.isArray(obj.items)) errors.push('Importdatei enthält keine Einträge.');
    if (!obj.source) errors.push('Importdatei ohne Quellenkennung (source).');
    (obj.items || []).forEach((it, i) => {
      if (!it.id) errors.push(`Eintrag ${i + 1}: id fehlt.`);
      if (!['task', 'event', 'presence'].includes(it.type)) errors.push(`Eintrag ${it.id || i + 1}: unbekannter Typ.`);
    });
    const ids = new Set();
    for (const it of obj.items || []) { if (ids.has(it.id)) errors.push(`Doppelte id ${it.id}.`); ids.add(it.id); }
    return { kind: 'import', errors };
  }
  return { kind: null, errors: ['Unbekanntes Dateiformat – erwartet wird eine StudiPlaner-Import- oder Backup-Datei.'] };
}

/** Vorschau: was würde ein Import ändern? */
export function previewImport(state, file) {
  const local = new Map(state.items.map((i) => [i.id, i]));
  const deleted = new Set(state.deletedIds || []);
  const res = { add: [], update: [], keep: [], same: [], deleted: [], unclear: [], skipped: file.skipped || [], notes: file.notes || [] };
  for (const it of file.items) {
    const h = hashItem(it);
    if (it.unclear) res.unclear.push(it);
    if (deleted.has(it.id) && !local.has(it.id)) { res.deleted.push(it); continue; }
    const cur = local.get(it.id);
    if (!cur) { res.add.push(it); continue; }
    if (cur.origin && cur.origin.hash === h) { res.same.push(it); continue; }
    if (cur.edited) { res.keep.push(it); continue; }
    res.update.push(it);
  }
  return res;
}

/** Führt den Import aus und gibt einen neuen Zustand zurück. */
export function applyImport(state, file, nowIso = new Date().toISOString()) {
  const next = structuredClone(state);
  const idx = new Map(next.items.map((i, n) => [i.id, n]));
  const deleted = new Set(next.deletedIds || []);
  const counts = { add: 0, update: 0, keep: 0, same: 0, deleted: 0 };
  for (const src of file.items) {
    const h = hashItem(src);
    const origin = { source: file.source, hash: h, importedAt: nowIso };
    if (!idx.has(src.id)) {
      if (deleted.has(src.id)) { counts.deleted++; continue; }
      next.items.push({ ...structuredClone(src), edited: false, origin });
      idx.set(src.id, next.items.length - 1);
      counts.add++;
      continue;
    }
    const cur = next.items[idx.get(src.id)];
    if (cur.origin && cur.origin.hash === h) { counts.same++; continue; }
    if (cur.edited) { cur.origin = { ...(cur.origin || {}), source: file.source, pendingHash: h }; counts.keep++; continue; }
    next.items[idx.get(src.id)] = mergeItem(cur, src, origin);
    counts.update++;
  }
  next.meta.imports = [...(next.meta.imports || []), { source: file.source, title: file.title || file.source, at: nowIso, counts }].slice(-20);
  return { state: next, counts };
}

/** Übernimmt Quelländerungen, erhält aber den Arbeitsstand (Status, Abhaken, Einplanung, Ausnahmen). */
export function mergeItem(cur, src, origin) {
  const out = { ...structuredClone(src), edited: false, origin };
  if (src.type === 'task') {
    out.status = cur.status;
    out.submitted = cur.submitted;
    out.priority = cur.priority ?? src.priority;
    const localBlocks = new Map((cur.blocks || []).map((b) => [b.id, b]));
    out.blocks = (src.blocks || []).map((b) => {
      const l = localBlocks.get(b.id);
      if (!l) return { ...b };
      localBlocks.delete(b.id);
      return { ...b, done: l.done, doneAt: l.doneAt, date: l.date, time: l.time, minutes: l.minutes ?? b.minutes };
    });
    // lokal ergänzte Blöcke (eigene Teilaufgaben, Wiederholungen) bleiben erhalten
    for (const l of localBlocks.values()) out.blocks.push(l);
  }
  if (src.type === 'event' && src.recur) {
    out.recur = { ...src.recur, exceptions: { ...(src.recur.exceptions || {}), ...((cur.recur && cur.recur.exceptions) || {}) } };
  }
  return out;
}

export function makeBackup(state, nowIso = new Date().toISOString()) {
  return { format: 'studiplaner-backup', version: SCHEMA, exported: nowIso, app: 'StudiPlaner', state };
}
export function restoreBackup(obj) {
  return normalizeState(obj.state);
}
