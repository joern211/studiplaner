// Einmaliger ICS-Export (RFC 5545) für Termine, Fristen und eingeplante Blöcke.
// Unverplante Blöcke werden ausgelassen.
import { addDays, toMin, fromMin, berlinToUTC, dateRange } from './dates.js';
import { events, tasks, presences, presenceOn, AREAS, feature, isTaskActive } from './model.js';
import { alarmOffsets } from './reminders.js';

const VTIMEZONE = [
  'BEGIN:VTIMEZONE', 'TZID:Europe/Berlin',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'END:VTIMEZONE',
];

const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[,;]/g, (m) => '\\' + m);
const trigger = (m) => (m < 0 ? `TRIGGER:-PT${-m}M` : `TRIGGER:PT${m}M`);
const alarm = (m, text) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(text)}`, trigger(m), 'END:VALARM'];
export const ICS_DEFAULTS = { events: true, deadlines: true, blocks: true, presence: true, alarms: true };
const d8 = (date) => date.replace(/-/g, '');
const dt = (date, time) => `${d8(date)}T${time.replace(':', '')}00`;
function utcStamp(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
function fold(line) {
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = new TextEncoder().encode(ch).length;
    if (bytes + b > 74) { out.push(cur); cur = ' ' + ch; bytes = 1 + b; } else { cur += ch; bytes += b; }
  }
  out.push(cur);
  return out.join('\r\n');
}

function timing(date, start, end, endDate) {
  if (!start) return [`DTSTART;VALUE=DATE:${d8(date)}`, `DTEND;VALUE=DATE:${d8(addDays(endDate || date, 1))}`];
  const e = end || fromMin(toMin(start) + 15);
  return [`DTSTART;TZID=Europe/Berlin:${dt(date, start)}`, `DTEND;TZID=Europe/Berlin:${dt(endDate || date, e)}`];
}

export function buildICS(state, nowMs = Date.now(), options = {}) {
  const o = { ...ICS_DEFAULTS, ...options };
  const stamp = `DTSTAMP:${utcStamp(nowMs)}`;
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//StudiPlaner//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-TIMEZONE:Europe/Berlin', ...VTIMEZONE];
  const cat = (i, kind) => `CATEGORIES:${esc([AREAS[i.area], kind, i.category].filter(Boolean).join(','))}`.replace(/\\,/g, ',');
  let count = 0;
  const desc = (...parts) => `DESCRIPTION:${esc(parts.filter(Boolean).join('\n'))}`;

  for (const ev of o.events ? events(state) : []) {
    if (!ev.date) continue;
    const status = ev.eventStatus === 'fest' ? 'CONFIRMED' : 'TENTATIVE';
    L.push('BEGIN:VEVENT', `UID:${ev.id}@studiplaner`, stamp, `SUMMARY:${esc(ev.title)}`, ...timing(ev.date, ev.start, ev.end, ev.recur ? null : ev.endDate),
      `STATUS:${status}`, cat(ev, 'Termin'), desc(ev.module, ev.notes, ev.eventStatus !== 'fest' ? 'Status: vorläufig/offen' : ''));
    if (ev.location) L.push(`LOCATION:${esc(ev.location)}`);
    const overrides = [];
    if (ev.recur && ev.recur.freq === 'weekly') {
      const until = ev.recur.until ? `;UNTIL=${utcStamp(berlinToUTC(ev.recur.until, 23 * 60 + 59))}` : '';
      L.push(`RRULE:FREQ=WEEKLY${until}`);
      for (const [date, ex] of Object.entries(ev.recur.exceptions || {})) {
        const exd = ev.start ? `EXDATE;TZID=Europe/Berlin:${dt(date, ev.start)}` : `EXDATE;VALUE=DATE:${d8(date)}`;
        if (ex.cancelled) L.push(exd);
        else overrides.push([date, ex]);
      }
    }
    L.push('END:VEVENT');
    count++;
    for (const [date, ex] of overrides) {
      const rid = ev.start ? `RECURRENCE-ID;TZID=Europe/Berlin:${dt(date, ev.start)}` : `RECURRENCE-ID;VALUE=DATE:${d8(date)}`;
      L.push('BEGIN:VEVENT', `UID:${ev.id}@studiplaner`, stamp, rid, `SUMMARY:${esc(ex.title || ev.title)}`,
        ...timing(date, ex.start || ev.start, ex.end || ev.end), `STATUS:${(ex.eventStatus || ev.eventStatus) === 'fest' ? 'CONFIRMED' : 'TENTATIVE'}`,
        cat(ev, 'Termin'), desc(ex.module || ev.module, ex.note), 'END:VEVENT');
      count++;
    }
  }

  for (const rule of o.presence && feature(state, 'presence') ? presences(state) : []) {
    for (const date of dateRange(rule.from, rule.until)) {
      const p = presenceOn(rule, date, state, state.settings);
      if (!p) continue;
      p.windows.forEach((w, n) => {
        L.push('BEGIN:VEVENT', `UID:${rule.id}-${d8(date)}-${n}@studiplaner`, stamp, `SUMMARY:${esc(rule.title)}`,
          ...timing(date, fromMin(w.start), fromMin(w.end)), `STATUS:${rule.eventStatus === 'fest' ? 'CONFIRMED' : 'TENTATIVE'}`,
          cat(rule, 'Anwesenheit'), desc(rule.module, rule.notes), 'END:VEVENT');
        count++;
      });
    }
  }

  const remindersOn = o.alarms && feature(state, 'reminders');
  for (const t of tasks(state)) {
    const active = isTaskActive(t);
    if (o.deadlines && t.due && t.due.date) {
      const alarms = remindersOn && active ? alarmOffsets(t, state.settings).flatMap((m) => alarm(m, 'Frist: ' + t.title)) : [];
      L.push('BEGIN:VEVENT', `UID:${t.id}-frist@studiplaner`, stamp, `SUMMARY:${esc('Frist: ' + t.title)}`,
        ...timing(t.due.date, t.due.time, null), `STATUS:${t.due.tentative ? 'TENTATIVE' : 'CONFIRMED'}`, 'TRANSP:TRANSPARENT',
        cat(t, 'Frist'), desc(t.module, t.due.note, t.notes, active ? '' : 'erledigt/eingereicht'), ...alarms, 'END:VEVENT');
      count++;
    }
    for (const b of o.blocks ? t.blocks : []) {
      if (!b.date) continue; // unverplante Blöcke auslassen
      const end = b.time ? fromMin(toMin(b.time) + (b.minutes || 60)) : null;
      const alarms = remindersOn && active && !b.done && b.time && state.settings.remindBlocks > 0 ? alarm(-state.settings.remindBlocks, 'Lernblock: ' + (b.title || t.title)) : [];
      L.push('BEGIN:VEVENT', `UID:${t.id}-${b.id}@studiplaner`, stamp, `SUMMARY:${esc('Block: ' + (b.title || t.title))}`,
        ...timing(b.date, b.time, end), cat(t, 'Lernblock'), desc(t.title, b.notes, b.done ? 'abgearbeitet' : ''), ...alarms, 'END:VEVENT');
      count++;
    }
  }
  L.push('END:VCALENDAR');
  return { text: L.map(fold).join('\r\n') + '\r\n', count };
}
