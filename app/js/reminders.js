// Erinnerungen an Fristen, Blöcke und Tagesüberblick (reine Logik, ohne DOM).
// Zeitpunkte sind Berliner Ortszeit als vergleichbarer Schlüssel 'YYYY-MM-DD HH:MM'.
import { addDays, toMin, fromMin, fmtShort, relDays, berlinToUTC } from './dates.js';
import { tasks, isTaskActive, dayEntries, feature, dueKey } from './model.js';

export const REMIND_DAY_CHOICES = [14, 7, 5, 3, 2, 1, 0];

/** Ortszeit-Schlüssel um delta Minuten verschieben (Wanduhr-Rechnung). */
export function shiftKey(date, time, delta) {
  const total = toMin(time) + delta;
  const days = Math.floor(total / 1440);
  return `${addDays(date, days)} ${fromMin(((total % 1440) + 1440) % 1440)}`;
}
export const keyToUTC = (key) => berlinToUTC(key.slice(0, 10), toMin(key.slice(11)));
const nowKey = (now) => `${now.date} ${fromMin(now.min)}`;

export function dayWord(d) {
  return d === 0 ? 'heute' : d === 1 ? 'morgen' : `in ${d} Tagen`;
}

/** Tage vor der Frist für eine Aufgabe: eigene Einstellung oder Standard. [] = keine Erinnerung. */
export function remindDaysFor(t, settings) {
  return Array.isArray(t.remindDays) ? t.remindDays : (settings.remindDays || []);
}

/**
 * Alle geplanten Erinnerungen (vergangen und künftig) für den aktuellen Datenstand.
 * Jede Erinnerung hat einen stabilen Schlüssel – ändert sich die Frist, entsteht ein neuer.
 */
export function allReminders(state, now, { horizonDays = 60 } = {}) {
  if (!feature(state, 'reminders')) return [];
  const s = state.settings;
  const out = [];
  const until = addDays(now.date, horizonDays);
  for (const t of tasks(state)) {
    if (!isTaskActive(t)) continue;
    if (Array.isArray(t.remindDays) && !t.remindDays.length) continue; // für diese Aufgabe ausgeschaltet
    if (t.due && t.due.date) {
      const due = dueKey(t);
      const when = `${fmtShort(t.due.date)}${t.due.time ? ', ' + t.due.time : ''}`;
      const open = t.blocks.filter((b) => !b.done).length;
      const info = `${when}${open ? ` · noch ${open} ${open === 1 ? 'Block' : 'Blöcke'} offen` : ''}${t.due.tentative ? ' · vorläufig' : ''}`;
      for (const d of remindDaysFor(t, s)) {
        const at = `${addDays(t.due.date, -d)} ${s.remindTime || '08:00'}`;
        if (at >= due || at.slice(0, 10) > until) continue;
        out.push({ key: `d|${t.id}|${d}|${t.due.date}`, at, kind: 'frist', taskId: t.id, area: t.area, due, taskTitle: t.title,
          title: `Frist ${dayWord(d)}: ${t.title}`, body: info });
      }
      if (s.remindHours > 0 && t.due.time) {
        const at = shiftKey(t.due.date, t.due.time, -s.remindHours * 60);
        out.push({ key: `h|${t.id}|${s.remindHours}|${t.due.date}T${t.due.time}`, at, kind: 'frist', taskId: t.id, area: t.area, due,
          title: `Frist in ${s.remindHours} ${s.remindHours === 1 ? 'Stunde' : 'Stunden'}: ${t.title}`, body: info });
      }
    }
    if (s.remindBlocks > 0) {
      for (const b of t.blocks) {
        if (b.done || !b.date || !b.time || b.date > until) continue;
        const start = `${b.date} ${b.time}`;
        out.push({ key: `b|${t.id}|${b.id}|${b.date}T${b.time}`, at: shiftKey(b.date, b.time, -s.remindBlocks), kind: 'block', taskId: t.id, blockId: b.id,
          area: t.area, due: start, title: `Lernblock in ${s.remindBlocks} min: ${b.title || t.title}`, body: `${b.time} · ${t.title}` });
      }
    }
  }
  if (s.dailyTime) {
    for (const date of [now.date, addDays(now.date, 1)]) {
      const day = dayEntries(state, date).all.filter((e) => !e.cancelled && !e.unclearWindow && !(e.done && e.kind !== 'termin'));
      const n = (k) => day.filter((e) => e.kind === k).length;
      const parts = [n('termin') && `${n('termin')} Termin${n('termin') > 1 ? 'e' : ''}`, n('frist') && `${n('frist')} Frist${n('frist') > 1 ? 'en' : ''}`, n('block') && `${n('block')} ${n('block') > 1 ? 'Lernblöcke' : 'Lernblock'}`].filter(Boolean);
      out.push({ key: `t|${date}`, at: `${date} ${s.dailyTime}`, kind: 'tag', date, due: `${date} 23:59`,
        title: `Dein Tag (${fmtShort(date)})`, body: parts.length ? parts.join(', ') : 'Keine Einträge – Zeit zum Vorarbeiten.' });
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** Fällige, noch nicht weggeklickte Erinnerungen (bis zum jeweiligen Termin/Fristende sichtbar). */
export function dueReminders(state, now) {
  const k = nowKey(now);
  const dismissed = (state.meta.reminders && state.meta.reminders.dismissed) || {};
  return allReminders(state, now).filter((r) => r.at <= k && r.due >= k)
    // pro Aufgabe nur die jüngste Frist-Erinnerung zeigen (ältere tauchen nach dem Ausblenden nicht wieder auf)
    .filter((r, i, list) => r.kind !== 'frist' || !list.some((o, j) => j > i && o.kind === 'frist' && o.taskId === r.taskId))
    .filter((r) => !dismissed[r.key])
    // In der App zählt die aktuelle Restzeit, nicht die zum Erinnerungszeitpunkt.
    .map((r) => (r.taskTitle ? { ...r, title: `Frist ${relDays(now.date, r.due.slice(0, 10))}: ${r.taskTitle}` } : r))
    .reverse();
}

/** Nächste künftige Erinnerungen (für Vorschau und Hintergrund-Plan). */
export function upcomingReminders(state, now, limit = 5) {
  const k = nowKey(now);
  return allReminders(state, now).filter((r) => r.at > k).slice(0, limit);
}

/** Alte Einträge aus seen/dismissed entfernen, damit der Speicher klein bleibt. */
export function pruneReminderMeta(meta, now) {
  const r = meta.reminders || { seen: {}, dismissed: {} };
  const cutoff = addDays(now.date, -45);
  for (const k of ['seen', 'dismissed']) {
    for (const [key, at] of Object.entries(r[k] || {})) if (String(at).slice(0, 10) < cutoff) delete r[k][key];
  }
  meta.reminders = r;
  return meta;
}

/** Erinnerungszeitpunkte einer Frist für den Kalender-Export (Alarm relativ zum Fristbeginn). */
export function alarmOffsets(t, settings) {
  if (!t.due || !t.due.date) return [];
  const startKey = t.due.time ? `${t.due.date} ${t.due.time}` : `${t.due.date} 00:00`;
  const startMs = keyToUTC(startKey);
  const out = [];
  for (const d of remindDaysFor(t, settings)) {
    const at = `${addDays(t.due.date, -d)} ${settings.remindTime || '08:00'}`;
    if (t.due.time && at >= startKey) continue;
    out.push(Math.round((keyToUTC(at) - startMs) / 60000));
  }
  const off = Array.isArray(t.remindDays) && !t.remindDays.length;
  if (settings.remindHours > 0 && t.due.time && !off) out.push(-settings.remindHours * 60);
  return [...new Set(out)];
}

export { relDays };
