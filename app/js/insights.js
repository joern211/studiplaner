// Auswertungen für „Heute“: Prüfungs-Countdown, Wochenfortschritt, Suche (reine Logik).
import { addDays, diffDays, startOfWeek, weekday } from './dates.js';
import { tasks, events, isTaskActive, occurrenceOn, EXAM_CATEGORIES, AREAS } from './model.js';

/** Anstehende Prüfungen/Klausuren/Vorträge aus Aufgaben und Einzelterminen. */
export function examCountdown(state, today, limit = 4) {
  const out = [];
  for (const t of tasks(state)) {
    if (!EXAM_CATEGORIES.includes(t.category) || !t.due || !t.due.date || t.due.date < today) continue;
    if (!isTaskActive(t) && t.status !== 'wartet') continue;
    out.push({ kind: 'task', id: t.id, title: t.title, area: t.area, date: t.due.date, time: t.due.time, tentative: !!t.due.tentative, days: diffDays(today, t.due.date) });
  }
  for (const ev of events(state)) {
    if (ev.recur || !EXAM_CATEGORIES.includes(ev.category)) continue;
    const end = ev.endDate && ev.endDate > ev.date ? ev.endDate : ev.date;
    if (end < today) continue;
    const date = ev.date >= today ? ev.date : today;
    out.push({ kind: 'event', id: ev.id, title: ev.title, area: ev.area, date: ev.date, time: ev.start, tentative: ev.eventStatus !== 'fest', days: diffDays(today, date), running: ev.date < today });
  }
  // gleiche Prüfung als Aufgabe und Termin nur einmal zeigen
  const seen = new Set();
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'event' ? -1 : 1))
    .filter((x) => { const k = `${x.date}|${x.title.toLowerCase().slice(0, 18)}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, limit);
}

/** Wochenfortschritt (Mo–So) und Serie aktiver Lerntage. */
export function weekStats(state, today) {
  const ws = startOfWeek(today);
  const days = Array.from({ length: 7 }, (_, i) => ({ date: addDays(ws, i), minutes: 0, count: 0 }));
  const byDate = new Map(days.map((d) => [d.date, d]));
  const activeDays = new Set();
  let planned = 0, plannedMin = 0;
  const area = { studium: 0, ausbildung: 0 };
  for (const t of tasks(state)) {
    for (const b of t.blocks) {
      if (b.done && b.doneAt) {
        const d = b.doneAt.slice(0, 10);
        activeDays.add(d);
        const slot = byDate.get(d);
        if (slot) { slot.minutes += b.minutes || 60; slot.count++; area[t.area] = (area[t.area] || 0) + (b.minutes || 60); }
      } else if (!b.done && b.date && b.date >= today && b.date <= addDays(ws, 6) && isTaskActive(t)) {
        planned++; plannedMin += b.minutes || 60;
      }
    }
  }
  let streak = 0;
  for (let d = activeDays.has(today) ? today : addDays(today, -1); activeDays.has(d); d = addDays(d, -1)) streak++;
  const minutes = days.reduce((s, d) => s + d.minutes, 0);
  return { days, minutes, count: days.reduce((s, d) => s + d.count, 0), planned, plannedMin, streak, area, todayIndex: weekday(today) - 1 };
}

const norm = (s) => String(s || '').toLocaleLowerCase('de').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Volltextsuche über Aufgaben, Blöcke, Termine und Anwesenheit. */
export function search(state, query, today, limit = 30) {
  const q = norm(query).trim();
  if (q.length < 2) return [];
  const words = q.split(/\s+/);
  const hit = (...fields) => { const text = norm(fields.join(' ')); return words.every((w) => text.includes(w)); };
  const out = [];
  for (const it of state.items) {
    if (it.type === 'task') {
      if (hit(it.title, it.module, it.category, it.notes, AREAS[it.area])) out.push({ kind: 'task', id: it.id, title: it.title, area: it.area, sub: [it.module, it.category, it.due && it.due.date].filter(Boolean), score: norm(it.title).includes(words[0]) ? 0 : 1, done: !isTaskActive(it) });
      for (const b of it.blocks) if (b.title && b.title !== it.title && hit(b.title, b.notes, b.plan)) out.push({ kind: 'block', id: it.id, blockId: b.id, title: b.title, area: it.area, sub: [it.title, b.date].filter(Boolean), score: 2, done: b.done });
    } else if (it.type === 'event') {
      if (hit(it.title, it.module, it.category, it.notes, it.location)) {
        const next = it.recur ? nextOccurrence(it, today) : it.date;
        out.push({ kind: 'event', id: it.id, date: next || it.date, title: it.title, area: it.area, sub: [it.module, it.recur ? 'Serie' : '', next].filter(Boolean), score: 1 });
      }
    } else if (hit(it.title, it.module, it.category, it.notes)) {
      out.push({ kind: 'presence', id: it.id, date: it.from > today ? it.from : today, title: it.title, area: it.area, sub: ['Anwesenheit'], score: 3 });
    }
  }
  return out.sort((a, b) => a.score - b.score || (a.done ? 1 : 0) - (b.done ? 1 : 0) || a.title.localeCompare(b.title, 'de')).slice(0, limit);
}

/** Nächstes nicht ausfallendes Vorkommen einer Serie ab heute (für Suchtreffer). */
export function nextOccurrence(ev, today) {
  let d = ev.date > today ? ev.date : today;
  for (let i = 0; i < 400; i++, d = addDays(d, 1)) {
    if (ev.recur && ev.recur.until && d > ev.recur.until) break;
    const o = occurrenceOn(ev, d);
    if (o && !o.cancelled) return d;
  }
  return null;
}

/** Titel für die nächste Ausgabe einer wiederkehrenden Aufgabe („Übung 8“ → „Übung 9“). */
export function nextTitle(title) {
  const m = String(title).match(/^(.*?)(\d+)(\D*)$/);
  return m ? `${m[1]}${Number(m[2]) + 1}${m[3]}` : `${title} (Kopie)`;
}
