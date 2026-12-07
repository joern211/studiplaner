// Datumshilfen. Datumswerte sind reine Kalendertage 'YYYY-MM-DD', Uhrzeiten 'HH:MM'
// (Ortszeit Europe/Berlin). Rechnen erfolgt über UTC, damit Sommer-/Winterzeit
// keine Tagesverschiebung verursacht.

export const TZ = 'Europe/Berlin';
const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');

export const WD_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const WD_LONG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
export const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

export function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}
export function isTime(s) {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}
export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
export function fmtISO(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
export function addDays(s, n) {
  return fmtISO(parseDate(s) + n * DAY);
}
/** Anzahl Tage von a nach b (b − a). */
export function diffDays(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / DAY);
}
/** 1 = Montag … 7 = Sonntag */
export function weekday(s) {
  return ((new Date(parseDate(s)).getUTCDay() + 6) % 7) + 1;
}
export function startOfWeek(s) {
  return addDays(s, 1 - weekday(s));
}
export function startOfMonth(s) {
  return s.slice(0, 8) + '01';
}
export function addMonths(s, n) {
  let [y, m] = s.split('-').map(Number);
  m += n;
  y += Math.floor((m - 1) / 12);
  m = (((m - 1) % 12) + 12) % 12 + 1;
  return `${y}-${pad(m)}-01`;
}
export function daysInMonth(s) {
  const [y, m] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export function toMin(t) {
  if (!t) return null;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
export function fromMin(n) {
  n = Math.max(0, Math.min(24 * 60 - 1, Math.round(n)));
  return pad(Math.floor(n / 60)) + ':' + pad(n % 60);
}
export function roundUp(min, step = 15) {
  return Math.ceil(min / step) * step;
}

/** Aktuelles Datum und Minute des Tages in Europe/Berlin. */
export function nowBerlin(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const g = (t) => parts.find((p) => p.type === t).value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, min: Number(g('hour')) * 60 + Number(g('minute')) };
}

/** Wandelt Berliner Ortszeit in einen UTC-Zeitstempel (ms) um. */
export function berlinToUTC(date, min = 0) {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, Math.floor(min / 60), min % 60);
  const wall = nowBerlin(new Date(guess));
  const wallMs = parseDate(wall.date) + wall.min * 60000;
  return guess - (wallMs - guess);
}

export function fmtShort(s) {
  const [, m, d] = s.split('-');
  return `${WD_SHORT[weekday(s) - 1]} ${d}.${m}.`;
}
export function fmtDate(s) {
  const [y, m, d] = s.split('-');
  return `${d}.${m}.${y}`;
}
export function fmtLong(s, withYear = false) {
  const [y, m, d] = s.split('-').map(Number);
  return `${WD_LONG[weekday(s) - 1]}, ${d}. ${MONTHS[m - 1]}${withYear ? ' ' + y : ''}`;
}
export function fmtMonthYear(s) {
  const [y, m] = s.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}
export function relDays(today, s) {
  const n = diffDays(today, s);
  if (n === 0) return 'heute';
  if (n === 1) return 'morgen';
  if (n === -1) return 'gestern';
  if (n === 2) return 'übermorgen';
  return n > 0 ? `in ${n} Tagen` : `vor ${-n} Tagen`;
}
export function dateRange(a, b) {
  const out = [];
  for (let d = a; d <= b; d = addDays(d, 1)) out.push(d);
  return out;
}
