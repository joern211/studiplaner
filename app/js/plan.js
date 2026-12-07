// Priorisierung, freie Zeitfenster und begründete Blockempfehlung.
import { addDays, diffDays, toMin, fromMin, roundUp, fmtShort, relDays, weekday } from './dates.js';
import { DEFAULT_SETTINGS, dayEntries, tasks, isTaskActive, blockLabel, PRIORITY } from './model.js';

/** Dringlichkeitswert einer Aufgabe: Frist, nötige Vorarbeit (offene Blöcke) und manuelle Priorität. */
export function urgency(t, now) {
  const open = t.blocks.filter((b) => !b.done);
  const openMin = open.reduce((s, b) => s + (b.minutes || 60), 0);
  let daysLeft = 60;
  if (t.due && t.due.date) {
    daysLeft = diffDays(now.date, t.due.date) + ((toMin(t.due.time) ?? 23 * 60 + 59) - now.min) / 1440;
  } else if (t.due && t.due.open) {
    daysLeft = 40;
  }
  const pressure = (openMin / 60) / Math.max(daysLeft, 0.5);
  let score = 100 * pressure + (t.priority - 2) * 20 + 30 / Math.max(daysLeft + 1, 0.5);
  if (daysLeft < 0) score += 200; // überfällig
  if (!open.length) score -= 50;
  return { score, daysLeft, openMin, openCount: open.length, pressure };
}

export function sortByUrgency(list, now) {
  return list
    .map((t) => ({ t, u: urgency(t, now) }))
    .sort((a, b) => {
      const aa = isTaskActive(a.t) ? 0 : 1, bb = isTaskActive(b.t) ? 0 : 1;
      return aa - bb || b.u.score - a.u.score;
    })
    .map((x) => x.t);
}

/** Belegte Zeiten eines Tages (Minutenintervalle) für die Blocksuche. */
export function busyIntervals(state, date, settings) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const day = dayEntries(state, date);
  const busy = [];
  for (const e of day.all) {
    if (e.cancelled || e.kind === 'frist') continue;
    if (e.kind === 'block' && e.done) continue;
    if (e.kind === 'termin' && e.blocksDay) return [{ s: 0, e: 24 * 60, why: e.title }];
    if (!e.start || !e.end) continue;
    const pad = e.kind === 'termin' ? s.buffer : 0;
    busy.push({ s: toMin(e.start) - pad, e: toMin(e.end) + pad, why: e.title });
  }
  return busy.sort((a, b) => a.s - b.s);
}

/** Freie Lücken eines Tages innerhalb der Lernzeit. */
export function freeGaps(state, date, settings, fromMinute = 0) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  let start = Math.max(toMin(s.studyStart), roundUp(fromMinute, 15));
  const end = toMin(s.studyEnd);
  const gaps = [];
  for (const b of busyIntervals(state, date, s)) {
    if (b.e <= start) continue;
    if (b.s >= end) break;
    if (b.s > start) gaps.push({ start, end: Math.min(b.s, end) });
    start = Math.max(start, roundUp(b.e, 5));
  }
  if (start < end) gaps.push({ start, end });
  return gaps.filter((g) => g.end > g.start);
}

/** Nächste freie Lücke für einen Block der Länge minutes ab jetzt. */
export function findSlot(state, now, minutes, settings, maxDays = 10, notBefore = null) {
  const days = settings && Array.isArray(settings.studyDays) && settings.studyDays.length ? settings.studyDays : null;
  for (let i = 0; i < maxDays; i++) {
    const date = addDays(now.date, i);
    if (notBefore && date < notBefore) continue;
    if (days && !days.includes(weekday(date))) continue;
    const gaps = freeGaps(state, date, settings, i === 0 ? now.min + 5 : 0);
    const g = gaps.find((x) => x.end - x.start >= minutes);
    if (g) return { date, start: fromMin(g.start), end: fromMin(g.start + minutes), gapEnd: fromMin(g.end) };
  }
  return null;
}

/** Empfehlungen für offene Blöcke, beste zuerst – erledigte und wartende Aufgaben werden ausgelassen. */
export function recommendations(state, now, settings, limit = 6) {
  const cands = [];
  for (const t of tasks(state)) {
    if (!isTaskActive(t)) continue;
    if (t.notBefore && t.notBefore > now.date) continue;
    const block = t.blocks.find((b) => !b.done && !b.date && !(b.notBefore && b.notBefore > now.date));
    if (!block) continue;
    const u = urgency(t, now);
    cands.push({ task: t, block, u });
  }
  cands.sort((a, b) => b.u.score - a.u.score);
  return cands.slice(0, limit).map((c) => {
    const minutes = c.block.minutes || (settings?.blockMinutes ?? 60);
    const slot = findSlot(state, now, minutes, settings, 10, c.block.notBefore);
    return { ...c, minutes, slot, reasons: reasonsFor(c.task, c.u, now) };
  });
}

export function reasonsFor(t, u, now) {
  const r = [];
  if (t.due && t.due.date) {
    const when = `${fmtShort(t.due.date)}${t.due.time ? ', ' + t.due.time : ''}`;
    r.push(u.daysLeft < 0 ? `Frist ${when} ist überschritten` : `Frist ${when} – ${relDays(now.date, t.due.date)}${t.due.tentative ? ' (vorläufig)' : ''}`);
  } else if (t.due && t.due.open) r.push('Termin noch offen – früh vorarbeiten');
  else r.push('ohne feste Frist');
  r.push(`noch ${u.openCount} ${u.openCount === 1 ? 'Block' : 'Blöcke'} offen (${blockLabel(u.openMin)} Vorarbeit)`);
  if (t.priority !== 2) r.push(`Priorität ${PRIORITY[t.priority].toLowerCase()}`);
  return r;
}
