// Datenmodell und reine Kalenderlogik (ohne DOM).
import { addDays, diffDays, toMin, fromMin, weekday, isDate } from './dates.js';

export const AREAS = { studium: 'Studium', ausbildung: 'Ausbildung' };

export const CATEGORIES = {
  studium: ['Übungsabgabe', 'Peer-Review', 'Test', 'Klausur', 'Praktikum', 'Praktikumsabgabe', 'Vortrag', 'Organisation'],
  ausbildung: ['E-Technik', 'LabVIEW', 'Prüfungsvorbereitung', 'Abschlussprüfung'],
};
export const EVENT_EXTRA_CATEGORIES = ['Vorlesung', 'Übung', 'Praktikum', 'Prüfung', 'Sonstiges'];

export const STATUS = { offen: 'Offen', in_arbeit: 'In Arbeit', erledigt: 'Erledigt', wartet: 'Wartet auf Rückmeldung' };
export const EVENT_STATUS = { fest: 'Bestätigt', vorlaeufig: 'Vorläufig', offen: 'Offen / ungeklärt' };
export const PRIORITY = { 1: 'Niedrig', 2: 'Normal', 3: 'Hoch' };

export const DEFAULT_SETTINGS = {
  theme: 'auto',        // auto | dark | light
  weg: 15,              // Minuten Weg zwischen Uni und Betrieb
  pause: 30,            // Minuten Pause nach Uni-Ende vor Anwesenheit
  minWindow: 60,        // kürzestes sinnvolles Anwesenheitsfenster
  studyStart: '08:00',  // frühester Beginn für Lernblöcke
  studyEnd: '21:30',    // spätestes Ende für Lernblöcke
  buffer: 10,           // Puffer um Termine bei der Blocksuche
  blockMinutes: 60,
  studyDays: [1, 2, 3, 4, 5, 6, 7], // Tage, an denen Lernblöcke vorgeschlagen werden (1 = Mo)
  // Erinnerungen
  remindDays: [7, 3, 1, 0], // Tage vor einer Frist (0 = am Fristtag)
  remindTime: '08:00',      // Uhrzeit dieser Erinnerungen
  remindHours: 2,           // zusätzlich x Stunden vor Fristen mit Uhrzeit (0 = aus)
  remindBlocks: 0,          // Minuten vor einem eingeplanten Block (0 = aus)
  dailyTime: null,          // Tagesüberblick um HH:MM (null = aus)
  notify: false,            // Systembenachrichtigungen gewünscht
  hideContent: false,       // Benachrichtigungen ohne Titel (Sperrbildschirm)
  features: {},             // Schalter, siehe FEATURES (fehlend = Standardwert)
};

/** Abschaltbare Funktionen (Mehr → Einstellungen). */
export const FEATURES = [
  { key: 'reminders', label: 'Erinnerungen an Fristen', desc: 'Hinweise vor Fristen und Blöcken – in der App und als Benachrichtigung.', def: true },
  { key: 'recommendation', label: 'Blockempfehlung', desc: 'Schlägt auf „Heute“ den nächsten Lernblock mit freier Lücke vor.', def: true },
  { key: 'countdown', label: 'Prüfungs-Countdown', desc: 'Tage bis zu Klausuren, Tests, Vorträgen und Prüfungen.', def: true },
  { key: 'stats', label: 'Wochenfortschritt', desc: 'Erledigte Blöcke, Lernzeit und Serie der aktiven Tage.', def: true },
  { key: 'focus', label: 'Lern-Timer', desc: 'Timer für einen Block starten; danach direkt abhaken.', def: true },
  { key: 'search', label: 'Suche', desc: 'Lupe oben: Aufgaben, Termine und Blöcke durchsuchen.', def: true },
  { key: 'presence', label: 'Anwesenheit (z. B. E-Technik)', desc: 'Anwesenheitsfenster anzeigen und bei der Blocksuche berücksichtigen.', def: true },
  { key: 'overdue', label: 'Überfällig-Liste', desc: 'Überfällige Aufgaben und verpasste Blöcke auf „Heute“.', def: true },
  { key: 'monthOnToday', label: 'Monatskalender auf „Heute“', desc: 'Kompakter Monatsüberblick unten auf „Heute“.', def: true },
  { key: 'backupReminder', label: 'Backup-Erinnerung', desc: 'Hinweis, wenn das letzte Backup älter als 7 Tage ist.', def: true },
  { key: 'vibrate', label: 'Vibration beim Abhaken', desc: 'Kurzes Feedback (nur Android).', def: true },
];
/** Ist eine Funktion eingeschaltet? */
export function feature(state, key) {
  const f = state && state.settings && state.settings.features;
  if (f && typeof f[key] === 'boolean') return f[key];
  const d = FEATURES.find((x) => x.key === key);
  return d ? d.def : true;
}
export const EXAM_CATEGORIES = ['Klausur', 'Test', 'Vortrag', 'Abschlussprüfung', 'Prüfung'];

export function uid(prefix = 'x') {
  const r = (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${r}`;
}

export function newTask(p = {}) {
  return {
    id: uid('t'), type: 'task', area: 'studium', module: '', category: 'Übungsabgabe', title: '', notes: '',
    status: 'offen', priority: 2, due: null, notBefore: null, submittable: false, submitted: null,
    blocks: [], unclear: null, edited: false, created: new Date().toISOString(), ...p,
  };
}
export function newBlock(p = {}) {
  return { id: uid('b'), title: '', notes: '', minutes: 60, date: null, time: null, done: false, doneAt: null, repeat: false, notBefore: null, plan: '', ...p };
}
export function newEvent(p = {}) {
  return {
    id: uid('e'), type: 'event', area: 'studium', module: '', category: 'Vorlesung', title: '', notes: '', location: '',
    date: null, endDate: null, start: null, end: null, eventStatus: 'fest', recur: null, blocksDay: false,
    unclear: null, edited: false, ...p,
  };
}

export const isOpenStatus = (t) => t.status === 'offen' || t.status === 'in_arbeit';
export const tasks = (state) => state.items.filter((i) => i.type === 'task');
export const events = (state) => state.items.filter((i) => i.type === 'event');
export const presences = (state) => state.items.filter((i) => i.type === 'presence');
export const findItem = (state, id) => state.items.find((i) => i.id === id);

/** Termin-Vorkommen eines Eintrags an einem Tag (oder null). Berücksichtigt Serien und Ausnahmen. */
export function occurrenceOn(ev, date) {
  if (!isDate(ev.date)) return null;
  if (ev.recur && ev.recur.freq === 'weekly') {
    if (date < ev.date || (ev.recur.until && date > ev.recur.until)) return null;
    if (weekday(date) !== weekday(ev.date)) return null;
    const ex = (ev.recur.exceptions || {})[date];
    const base = { ev, date, seriesDate: date, title: ev.title, start: ev.start, end: ev.end, module: ev.module, area: ev.area,
      category: ev.category, eventStatus: ev.eventStatus, location: ev.location, cancelled: false, exception: null, dayIndex: 0, dayCount: 1 };
    if (!ex) return base;
    return { ...base, ...pick(ex, ['title', 'start', 'end', 'module', 'category', 'eventStatus', 'location']), cancelled: !!ex.cancelled, exception: ex };
  }
  const end = ev.endDate && ev.endDate > ev.date ? ev.endDate : ev.date;
  if (date < ev.date || date > end) return null;
  return { ev, date, seriesDate: null, title: ev.title, start: ev.start, end: ev.end, module: ev.module, area: ev.area, category: ev.category,
    eventStatus: ev.eventStatus, location: ev.location, cancelled: false, exception: null,
    dayIndex: diffDays(ev.date, date), dayCount: diffDays(ev.date, end) + 1 };
}
function pick(o, keys) {
  const r = {};
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') r[k] = o[k];
  return r;
}

/** Anwesenheitsfenster (z. B. E-Technik in Uni-Lücken) für einen Tag. */
export function presenceOn(rule, date, state, settings = DEFAULT_SETTINGS) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  if (date < rule.from || date > rule.until) return null;
  const wd = weekday(date);
  if (!rule.weekdays.includes(wd)) return null;
  const ws = toMin(rule.start), we = toMin(rule.end);
  const unclear = (rule.unclearDays || {})[wd] || null;
  if ((rule.fullDays || []).includes(wd)) return { rule, date, windows: [{ start: ws, end: we }], full: true, unclear };
  const uni = events(state)
    .filter((e) => e.area === 'studium')
    .map((e) => occurrenceOn(e, date))
    .filter((o) => o && !o.cancelled && o.start && o.end)
    .map((o) => ({ s: toMin(o.start), e: toMin(o.end), title: o.title }))
    .sort((a, b) => a.s - b.s);
  const busy = uni.map((u) => ({ s: u.s - s.weg, e: u.e + s.weg + s.pause }));
  if (uni.length && rule.noneBeforeIfUniStartsBy && uni[0].s <= toMin(rule.noneBeforeIfUniStartsBy)) busy.push({ s: ws, e: uni[0].s });
  const windows = subtract({ start: ws, end: we }, busy).filter((w) => w.end - w.start >= s.minWindow);
  return { rule, date, windows, full: false, unclear, uni };
}

/** Zieht belegte Intervalle von einem Fenster ab. */
export function subtract(win, busy) {
  let free = [{ ...win }];
  for (const b of busy) {
    const next = [];
    for (const f of free) {
      if (b.e <= f.start || b.s >= f.end) { next.push(f); continue; }
      if (b.s > f.start) next.push({ start: f.start, end: b.s });
      if (b.e < f.end) next.push({ start: b.e, end: f.end });
    }
    free = next;
  }
  return free.filter((f) => f.end > f.start);
}

/**
 * Alle Einträge eines Tages: Termine, Anwesenheit, Fristen, eingeplante Blöcke.
 * Liefert { timed, untimed } – Einträge ohne Uhrzeit bilden eine eigene Gruppe.
 */
export function dayEntries(state, date) {
  const out = [];
  for (const ev of events(state)) {
    const o = occurrenceOn(ev, date);
    if (!o) continue;
    out.push({ kind: 'termin', id: ev.id, date, title: o.title, area: o.area, module: o.module, category: o.category,
      start: o.start, end: o.end, status: o.eventStatus, cancelled: o.cancelled, series: !!ev.recur, location: o.location,
      dayIndex: o.dayIndex, dayCount: o.dayCount, unclear: ev.unclear, exception: o.exception, blocksDay: ev.blocksDay });
  }
  for (const rule of feature(state, 'presence') ? presences(state) : []) {
    const p = presenceOn(rule, date, state, state.settings);
    if (!p) continue;
    for (const w of p.windows) out.push({ kind: 'praesenz', id: rule.id, date, title: rule.title, area: rule.area, module: rule.module,
      category: rule.category, start: fromMin(w.start), end: fromMin(w.end), status: rule.eventStatus, full: p.full });
    if (p.unclear) out.push({ kind: 'praesenz', id: rule.id, date, title: `${rule.title}: ungeklärt`, area: rule.area, module: rule.module,
      category: rule.category, start: p.unclear.start || null, end: p.unclear.end || null, status: 'offen', note: p.unclear.note, unclearWindow: true });
  }
  for (const t of tasks(state)) {
    if (t.due && t.due.date === date) out.push({ kind: 'frist', id: t.id, date, title: t.title, area: t.area, module: t.module,
      category: t.category, start: t.due.time || null, end: null, status: t.due.tentative ? 'vorlaeufig' : 'fest',
      done: t.status === 'erledigt' || !!t.submitted, taskStatus: t.status, submitted: !!t.submitted, timeOpen: !t.due.time });
    for (const b of t.blocks) if (b.date === date) out.push({ kind: 'block', id: t.id, blockId: b.id, date, title: b.title || t.title,
      taskTitle: t.title, area: t.area, module: t.module, category: t.category, start: b.time || null,
      end: b.time ? fromMin(toMin(b.time) + (b.minutes || 60)) : null, minutes: b.minutes, done: b.done });
  }
  const timed = out.filter((e) => e.start && !(e.kind === 'termin' && e.dayCount > 1 && !e.start)).sort((a, b) => a.start.localeCompare(b.start) || order(a) - order(b));
  const untimed = out.filter((e) => !e.start).sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title, 'de'));
  return { timed, untimed, all: out };
}
const ORDER = { termin: 0, praesenz: 1, frist: 2, block: 3 };
const order = (e) => ORDER[e.kind] ?? 9;

/** Zeitpunkt einer Frist als vergleichbarer Schlüssel 'YYYY-MM-DD HH:MM' (ohne Uhrzeit: Tagesende). */
export function dueKey(t) {
  if (!t.due || !t.due.date) return null;
  return `${t.due.date} ${t.due.time || '23:59'}`;
}
export function isTaskActive(t) {
  return isOpenStatus(t) && !t.submitted;
}
export function isOverdue(t, now) {
  const k = dueKey(t);
  return !!k && isTaskActive(t) && k < `${now.date} ${fromMin(now.min)}`;
}
export function overdueBlocks(state, now) {
  const r = [];
  for (const t of tasks(state)) {
    if (!isTaskActive(t)) continue;
    for (const b of t.blocks) {
      if (b.done || !b.date) continue;
      const endKey = b.time ? `${b.date} ${fromMin(toMin(b.time) + (b.minutes || 60))}` : `${b.date} 23:59`;
      if (endKey < `${now.date} ${fromMin(now.min)}`) r.push({ task: t, block: b });
    }
  }
  return r;
}
export function nextDeadline(state, now) {
  const nowKey = `${now.date} ${fromMin(now.min)}`;
  return tasks(state)
    .filter((t) => isTaskActive(t) && dueKey(t) && dueKey(t) >= nowKey)
    .sort((a, b) => dueKey(a).localeCompare(dueKey(b)))[0] || null;
}
export function openBlocks(t) {
  return t.blocks.filter((b) => !b.done);
}
export function unscheduledBlocks(state) {
  const r = [];
  for (const t of tasks(state)) {
    if (!isTaskActive(t)) continue;
    for (const b of t.blocks) if (!b.done && !b.date) r.push({ task: t, block: b });
  }
  return r;
}

/** Abhaken eines Blocks; wiederholbare Blöcke erzeugen einen neuen offenen Block. */
export function setBlockDone(task, blockId, done, now) {
  const b = task.blocks.find((x) => x.id === blockId);
  if (!b) return;
  b.done = done;
  b.doneAt = done ? `${now.date} ${fromMin(now.min)}` : null;
  if (done && b.repeat) {
    const idx = task.blocks.indexOf(b);
    task.blocks.splice(idx + 1, 0, newBlock({ title: b.title, notes: b.notes, minutes: b.minutes, repeat: true, notBefore: b.notBefore, plan: b.plan, repeatOf: b.repeatOf || b.id }));
  }
  if (done && task.status === 'offen') task.status = 'in_arbeit';
}

/** Überschneidungen eines geplanten Zeitraums mit Terminen, Anwesenheit und anderen Blöcken. */
export function conflicts(state, date, start, minutes, ignoreBlockId = null) {
  const day = dayEntries(state, date);
  const r = [];
  if (!start) {
    // ohne Uhrzeit: nur ganztägig blockierende Termine melden
    for (const e of day.all) if (e.kind === 'termin' && e.blocksDay && !e.cancelled) r.push(e);
    return r;
  }
  const s = toMin(start), e = s + (minutes || 60);
  for (const x of day.all) {
    if (x.kind === 'frist' || x.cancelled || x.done) continue;
    if (x.kind === 'block' && x.blockId === ignoreBlockId) continue;
    if (x.kind === 'termin' && x.blocksDay) { r.push(x); continue; }
    if (!x.start || !x.end) continue;
    const xs = toMin(x.start), xe = toMin(x.end);
    if (xs < e && xe > s) r.push(x);
  }
  return r;
}

export function blockLabel(minutes) {
  if (!minutes) return '';
  if (minutes % 60 === 0) return `${minutes / 60} h`;
  if (minutes > 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${minutes} min`;
}

export function moduleList(state) {
  const set = new Set();
  for (const i of state.items) if (i.module) set.add(i.module);
  return [...set].sort((a, b) => a.localeCompare(b, 'de'));
}

export { addDays };
