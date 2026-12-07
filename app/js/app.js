// StudiPlaner – Oberfläche. Läuft vollständig im Browser, ohne Konto und ohne Server-Speicher.
import {
  nowBerlin, fmtShort, fmtLong, fmtDate, fmtMonthYear, relDays, addDays, addMonths, startOfMonth, startOfWeek,
  WD_SHORT, diffDays, toMin, fromMin, isDate, isTime,
} from './dates.js';
import * as M from './model.js';
import { recommendations, sortByUrgency } from './plan.js';
import { inspectFile, previewImport, applyImport, makeBackup, restoreBackup, defaultState } from './importer.js';
import { buildICS } from './ics.js';
import { load, save, requestPersistence, onExternalChange } from './store.js';

export const APP_VERSION = '1.0.0';

// ---------- Zustand ----------
let state = load();
const undoStack = [];
const ui = {
  tab: 'heute',
  cal: { mode: 'month', cursor: null, selected: null },
  tasks: { area: 'alle', view: 'aufgaben', sort: 'dringlichkeit', module: '', category: '', status: 'aktiv' },
  recIndex: 0,
  sheet: null,
  updateReg: null,
  persisted: null,
  pendingImport: null,
};
const now = () => nowBerlin();

// ---------- Hilfen ----------
const $ = (s, r = document) => r.querySelector(s);
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = (n) => `<svg class="ic" aria-hidden="true"><use href="#i-${n}"></use></svg>`;
const KIND = {
  termin: { label: 'Termin', icon: 'clock' },
  frist: { label: 'Frist', icon: 'flag' },
  block: { label: 'Block', icon: 'book' },
  praesenz: { label: 'Anwesenheit', icon: 'tool' },
};
const areaIcon = (a) => (a === 'ausbildung' ? 'tool' : 'cap');
const chipArea = (a) => `<span class="chip area a-${a}">${ic(areaIcon(a))}${M.AREAS[a] || ''}</span>`;
const chip = (t, cls = '') => (t ? `<span class="chip ${cls}">${h(t)}</span>` : '');
const evStatusChip = (s) => (s === 'vorlaeufig' ? chip('vorläufig', 'st-vorlaeufig') : s === 'offen' ? chip('offen / ungeklärt', 'st-offen') : chip('bestätigt', 'st-fest'));
const options = (list, sel) => list.map((o) => {
  const [v, l] = Array.isArray(o) ? o : [o, o];
  return `<option value="${h(v)}" ${String(v) === String(sel) ? 'selected' : ''}>${h(l)}</option>`;
}).join('');

function dueText(t, today) {
  if (!t.due) return 'ohne Frist';
  if (!t.due.date) return t.due.note ? `Termin offen · ${t.due.note}` : 'Termin offen';
  const time = t.due.time ? `, ${t.due.time}` : ', Uhrzeit offen';
  return `${fmtShort(t.due.date)}${time} · ${relDays(today, t.due.date)}${t.due.tentative ? ' · vorläufig' : ''}`;
}
function card(title, body, { icon = '', cls = '', action = '' } = {}) {
  return `<section class="card ${cls}"><header class="card-h"><h2>${icon ? ic(icon) : ''}${h(title)}</h2>${action}</header>${body}</section>`;
}

// ---------- Änderungen mit Rückgängig ----------
function commit(label, fn, { undo = true, toastMsg } = {}) {
  const before = structuredClone(state);
  const r = fn(state);
  if (undo) { undoStack.push({ label, state: before }); if (undoStack.length > 40) undoStack.shift(); }
  save(state);
  if (ui.persisted === null) requestPersistence().then((p) => { ui.persisted = p; });
  render();
  if (label || toastMsg) toast(toastMsg || label, undo);
  return r;
}
function undo() {
  const u = undoStack.pop();
  if (!u) return;
  state = u.state;
  save(state);
  render();
  toast(`Rückgängig gemacht: ${u.label}`, false);
}
let toastTimer;
function toast(msg, withUndo) {
  const el = $('#toast');
  el.innerHTML = `<span>${h(msg)}</span>${withUndo ? `<button data-act="undo">${ic('undo')}Rückgängig</button>` : ''}`;
  el.hidden = false;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove('show'); setTimeout(() => { el.hidden = true; }, 250); }, withUndo ? 7000 : 3500);
}

// ---------- Darstellung ----------
function applyTheme() {
  const t = state.settings.theme;
  if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  const dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  $('meta[name="theme-color"]').setAttribute('content', dark ? '#0b1020' : '#f5f6fb');
}

const TITLES = { heute: 'Heute', kalender: 'Kalender', aufgaben: 'Aufgaben', mehr: 'Mehr' };
function render() {
  applyTheme();
  const today = now().date;
  if (!ui.cal.cursor) { ui.cal.cursor = today; ui.cal.selected = today; }
  $('#view-title').textContent = TITLES[ui.tab];
  $('#btn-undo').hidden = !undoStack.length;
  $('#btn-undo').setAttribute('aria-label', undoStack.length ? `Rückgängig: ${undoStack[undoStack.length - 1].label}` : 'Rückgängig');
  document.querySelectorAll('.nav button').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === ui.tab ? 'page' : 'false'));
  const views = { heute: viewToday, kalender: viewCalendar, aufgaben: viewTasks, mehr: viewMore };
  $('#main').innerHTML = (ui.updateReg ? updateBanner() : '') + views[ui.tab](today);
  $('#fab').hidden = ui.tab === 'mehr';
  if (ui.sheet && ui.sheet.live) paintSheet();
}
const updateBanner = () => `<div class="banner">${ic('download')}<span>Neue Version bereit. Deine Daten bleiben erhalten.</span><button class="btn small" data-act="apply-update">Aktualisieren</button></div>`;

// ---------- Einträge ----------
function entryRow(e) {
  const cls = ['entry', `k-${e.kind}`, `a-${e.area}`, e.status && e.status !== 'fest' ? `st-${e.status}` : '', e.cancelled ? 'cancelled' : '', e.done ? 'done' : ''].join(' ');
  const time = e.start ? `<span class="e-time">${e.start}${e.end ? `<small>${e.end}</small>` : ''}</span>` : '';
  const meta = [`${ic(KIND[e.kind].icon)}${KIND[e.kind].label}`, M.AREAS[e.area]];
  if (e.module) meta.push(h(e.module));
  if (e.kind === 'block') meta.push(M.blockLabel(e.minutes));
  if (e.kind === 'termin' && e.series) meta.push('Serie');
  if (e.cancelled) meta.push('<b>entfällt</b>');
  else if (e.status === 'vorlaeufig') meta.push('<b>vorläufig</b>');
  else if (e.status === 'offen') meta.push('<b>offen / ungeklärt</b>');
  if (e.dayCount > 1) meta.push(`Tag ${e.dayIndex + 1} von ${e.dayCount}`);
  if (e.kind === 'frist' && e.timeOpen) meta.push('Uhrzeit offen');
  if (e.kind === 'frist' && e.done) meta.push('erledigt');
  if (e.unclear) meta.push('<b>prüfen</b>');
  const title = (e.kind === 'frist' ? 'Frist: ' : '') + e.title;
  const sub = e.kind === 'block' && e.taskTitle && e.taskTitle !== e.title ? `<span class="e-note">${h(e.taskTitle)}</span>` : (e.note ? `<span class="e-note">${h(e.note)}</span>` : '');
  const main = `<button class="entry-main" data-act="open-entry" data-kind="${e.kind}" data-id="${h(e.id)}" data-date="${e.date}"${e.blockId ? ` data-block="${h(e.blockId)}"` : ''}>${time}<span class="e-body"><span class="e-title">${h(title)}</span><span class="e-meta">${meta.join(' · ')}</span>${sub}</span></button>`;
  const check = e.kind === 'block'
    ? `<button class="check ${e.done ? 'on' : ''}" data-act="toggle-block" data-id="${h(e.id)}" data-block="${h(e.blockId)}" aria-pressed="${e.done}" aria-label="${e.done ? 'Block wieder öffnen' : 'Block abhaken'}">${ic('check')}</button>` : '';
  return `<div class="${cls}">${main}${check}</div>`;
}
function agendaHTML(date, empty = 'Keine Einträge an diesem Tag.') {
  const d = M.dayEntries(state, date);
  if (!d.timed.length && !d.untimed.length) return `<p class="empty">${empty}</p>`;
  let s = '';
  if (d.untimed.length) s += `<div class="group-label">Ohne genaue Uhrzeit</div><div class="list">${d.untimed.map(entryRow).join('')}</div>`;
  if (d.timed.length) s += `${d.untimed.length ? '<div class="group-label">Mit Uhrzeit</div>' : ''}<div class="list">${d.timed.map(entryRow).join('')}</div>`;
  return s;
}

function dayMarks(date) {
  const all = M.dayEntries(state, date).all.filter((e) => !e.cancelled && !e.unclearWindow);
  const seen = new Set();
  const marks = [];
  for (const e of all) {
    const key = `${e.kind === 'frist' ? 'f' : e.kind === 'block' ? 'b' : 't'}-${e.area}`;
    if (seen.has(key)) continue;
    seen.add(key);
    marks.push(`<i class="mk ${key.split('-')[0] === 'f' ? 'mk-f' : key.split('-')[0] === 'b' ? 'mk-b' : 'mk-t'} a-${e.area}"></i>`);
  }
  const n = (k) => all.filter((e) => e.kind === k).length;
  const label = [n('termin') + n('praesenz') ? `${n('termin') + n('praesenz')} Termine` : '', n('frist') ? `${n('frist')} Fristen` : '', n('block') ? `${n('block')} Blöcke` : ''].filter(Boolean).join(', ');
  return { html: marks.slice(0, 4).join(''), label: label ? ', ' + label : '' };
}
function monthGrid(cursor, selected, compact = false) {
  const first = startOfMonth(cursor);
  const gridStart = startOfWeek(first);
  const today = now().date;
  const ym = first.slice(0, 7);
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i);
    if (i % 7 === 0 && i >= 28 && d.slice(0, 7) !== ym) break;
    const marks = dayMarks(d);
    cells += `<button class="day ${d.slice(0, 7) === ym ? '' : 'out'} ${d === today ? 'today' : ''} ${d === selected ? 'sel' : ''}" data-act="${compact ? 'goto-day' : 'select-day'}" data-date="${d}" aria-label="${fmtLong(d)}${marks.label}"><span class="dn">${Number(d.slice(8))}</span><span class="marks">${marks.html}</span></button>`;
  }
  return `<div class="month ${compact ? 'compact' : ''}"><div class="wd">${WD_SHORT.map((w) => `<span>${w}</span>`).join('')}</div><div class="grid">${cells}</div></div>`;
}
const legend = () => `<div class="legend"><span><i class="mk mk-t a-studium"></i>Studium</span><span><i class="mk mk-t a-ausbildung"></i>Ausbildung</span><span><i class="mk mk-f a-studium"></i>Frist</span><span><i class="mk mk-b a-studium"></i>Block</span></div>`;

// ---------- Heute ----------
function viewToday(today) {
  const n = now();
  let s = `<p class="hero">${fmtLong(today, true)}</p>`;
  if (!state.items.length) s += welcomeCard();
  const nd = M.nextDeadline(state, n);
  if (nd) {
    const total = nd.blocks.length, done = nd.blocks.filter((b) => b.done).length;
    s += card('Nächste Frist', `<button class="deadline a-${nd.area}" data-act="open-task" data-id="${h(nd.id)}">
      <span class="dl-when">${ic('flag')}${fmtShort(nd.due.date)}${nd.due.time ? ' · ' + nd.due.time : ' · Uhrzeit offen'}<b>${relDays(today, nd.due.date)}</b></span>
      <span class="dl-title">${h(nd.title)}</span>
      <span class="t-chips">${chipArea(nd.area)}${chip(nd.category)}${chip(nd.module)}${nd.due.tentative ? chip('vorläufig', 'st-vorlaeufig') : ''}</span>
      ${total ? `<span class="progress"><span style="width:${(100 * done) / total}%"></span></span><span class="t-prog">${done} von ${total} Blöcken erledigt</span>` : ''}
    </button>`, { icon: 'flag', cls: 'c-deadline' });
  }
  s += recCard(today);
  s += card('Heute', agendaHTML(today, 'Heute stehen keine Termine an.'), { icon: 'clock', action: `<button class="btn small ghost" data-act="add" data-date="${today}">${ic('plus')}Neu</button>` });
  const overT = M.tasks(state).filter((t) => M.isOverdue(t, n));
  const overB = M.overdueBlocks(state, n);
  if (overT.length || overB.length) {
    s += card('Überfällig', `<div class="list">${overT.map((t) => taskCard(t, today)).join('')}${overB.map(({ task, block }) => todoRow(task, block, today, true)).join('')}</div>`, { icon: 'warn', cls: 'c-over' });
  }
  if (state.items.length) s += backupReminder(today);
  s += card(fmtMonthYear(today), monthGrid(today, today, true) + legend(), { icon: 'cal', action: `<button class="btn small ghost" data-act="tab" data-tab="kalender">Kalender</button>` });
  return s;
}
function welcomeCard() {
  return card('Willkommen', `<p>Noch keine Daten. Importiere deine private Startdatei (JSON) oder lege Einträge mit <b>+</b> selbst an.</p>
    <p class="hint">${ic('info')}Alle Daten bleiben nur in <b>diesem Browser auf diesem Gerät</b>. Ein anderer Browser oder die installierte App hat einen eigenen Datenstand.</p>
    <div class="btn-row"><button class="btn primary" data-act="import-file">${ic('upload')}Startdatei importieren</button></div>`, { icon: 'info' });
}
function backupReminder(today) {
  const last = state.meta.lastBackup;
  const days = last ? diffDays(last.slice(0, 10), today) : null;
  if (days !== null && days < 7) return '';
  return `<div class="banner soft">${ic('save')}<span>${last ? `Letztes Backup vor ${days} Tagen.` : 'Noch kein Backup erstellt.'}</span><button class="btn small" data-act="backup">Sichern</button></div>`;
}
function recCard(today) {
  const recs = recommendations(state, now(), state.settings);
  if (!recs.length) return card('Empfehlung', '<p class="empty">Keine offenen, unverplanten Blöcke – alles eingeplant, erledigt oder wartend.</p>', { icon: 'spark' });
  const r = recs[ui.recIndex % recs.length];
  const st = state.settings;
  const slot = r.slot;
  const slotTxt = slot ? `${slot.date === today ? 'Heute' : fmtShort(slot.date)} ${slot.start}–${slot.end}` : null;
  const body = `<div class="rec a-${r.task.area}">
    <div class="rec-title">${h(r.block.title || r.task.title)}</div>
    <div class="t-chips">${chipArea(r.task.area)}${chip(M.blockLabel(r.minutes))}${chip(r.task.module)}</div>
    <div class="rec-task">${ic('flag')}${h(r.task.title)}</div>
    <ul class="why">${r.reasons.map((x) => `<li>${h(x)}</li>`).join('')}
      <li>${slot ? `nächste freie Lücke: <b>${slotTxt}</b> (Lernzeit ${st.studyStart}–${st.studyEnd}, Termine und Anwesenheit berücksichtigt)` : 'in den nächsten 10 Tagen keine passende Lücke in deiner Lernzeit'}</li></ul>
    <div class="btn-row">
      ${slot ? `<button class="btn primary" data-act="rec-plan" data-id="${h(r.task.id)}" data-block="${h(r.block.id)}" data-date="${slot.date}" data-time="${slot.start}">${ic('cal')}Einplanen ${slot.date === today ? '' : fmtShort(slot.date) + ' '}${slot.start}</button>` : ''}
      <button class="btn" data-act="schedule-block" data-id="${h(r.task.id)}" data-block="${h(r.block.id)}" data-date="${slot ? slot.date : today}" data-time="${slot ? slot.start : ''}">Andere Zeit</button>
      ${recs.length > 1 ? `<button class="btn ghost icon" data-act="rec-next" aria-label="Nächster Vorschlag">${ic('next')}</button>` : ''}
    </div></div>`;
  return card(`Empfehlung: ${r.minutes}-Minuten-Block`, body, { icon: 'spark', cls: 'c-rec', action: recs.length > 1 ? `<span class="count">${(ui.recIndex % recs.length) + 1}/${recs.length}</span>` : '' });
}

// ---------- Kalender ----------
function viewCalendar() {
  const c = ui.cal;
  const isMonth = c.mode === 'month';
  const label = isMonth ? fmtMonthYear(c.cursor) : weekLabel(c.cursor);
  let s = `<div class="cal-bar">
    <button class="btn icon ghost" data-act="cal-prev" aria-label="${isMonth ? 'Vorheriger Monat' : 'Vorherige Woche'}">${ic('left')}</button>
    <h2 class="cal-label">${label}</h2>
    <button class="btn icon ghost" data-act="cal-next" aria-label="${isMonth ? 'Nächster Monat' : 'Nächste Woche'}">${ic('right')}</button>
    <button class="btn small" data-act="cal-today">Heute</button></div>
    <div class="seg" role="tablist"><button role="tab" aria-selected="${isMonth}" data-act="cal-mode" data-mode="month">Monat</button><button role="tab" aria-selected="${!isMonth}" data-act="cal-mode" data-mode="week">Woche</button></div>`;
  if (isMonth) {
    s += `<section class="card">${monthGrid(c.cursor, c.selected)}${legend()}</section>`;
    s += card(fmtLong(c.selected, true), agendaHTML(c.selected), { action: `<button class="btn small ghost" data-act="add" data-date="${c.selected}">${ic('plus')}Neu</button>` });
  } else {
    const ws = startOfWeek(c.cursor);
    for (let i = 0; i < 7; i++) {
      const d = addDays(ws, i);
      s += `<section class="card week-day ${d === now().date ? 'is-today' : ''} ${d === c.selected ? 'is-sel' : ''}"><header class="card-h"><h2><button class="linkish" data-act="select-day" data-date="${d}">${fmtLong(d)}</button></h2><button class="btn small ghost icon" data-act="add" data-date="${d}" aria-label="Eintrag am ${fmtShort(d)} hinzufügen">${ic('plus')}</button></header>${agendaHTML(d, 'frei')}</section>`;
    }
  }
  return s;
}
function weekLabel(d) {
  const ws = startOfWeek(d), we = addDays(ws, 6);
  const kw = isoWeek(ws);
  return ws.slice(5, 7) === we.slice(5, 7)
    ? `KW ${kw} · ${ws.slice(8)}.–${we.slice(8)}.${we.slice(5, 7)}.`
    : `KW ${kw} · ${ws.slice(8)}.${ws.slice(5, 7)}.–${we.slice(8)}.${we.slice(5, 7)}.`;
}
function isoWeek(d) {
  const thu = addDays(d, 4 - ((diffDays('2000-01-03', d) % 7 + 7) % 7 + 1));
  const jan1 = thu.slice(0, 4) + '-01-01';
  return Math.floor(diffDays(jan1, thu) / 7) + 1;
}

// ---------- Aufgaben ----------
function taskCard(t, today) {
  const total = t.blocks.length, done = t.blocks.filter((b) => b.done).length;
  const over = M.isOverdue(t, now());
  return `<div class="task a-${t.area} s-${t.status} ${over ? 'overdue' : ''}">
    <button class="task-main" data-act="open-task" data-id="${h(t.id)}">
      <span class="t-title">${h(t.title)}</span>
      <span class="t-chips">${chipArea(t.area)}${chip(t.category)}${chip(t.module)}${chip(M.STATUS[t.status], 'ts-' + t.status)}${t.submitted ? chip('eingereicht', 'ok') : ''}${t.unclear ? chip('prüfen', 'warn') : ''}${t.priority === 3 ? chip('hoch', 'prio') : ''}</span>
      <span class="t-due ${over ? 'bad' : ''}">${ic('flag')}${h(dueText(t, today))}</span>
      ${total ? `<span class="progress"><span style="width:${(100 * done) / total}%"></span></span><span class="t-prog">${done}/${total} Blöcke${t.blocks.some((b) => !b.done && !b.date) ? ` · ${t.blocks.filter((b) => !b.done && !b.date).length} unverplant` : ''}</span>` : ''}
    </button>
    <button class="check ${t.status === 'erledigt' ? 'on' : ''}" data-act="toggle-task" data-id="${h(t.id)}" aria-pressed="${t.status === 'erledigt'}" aria-label="${t.status === 'erledigt' ? 'Aufgabe wieder öffnen' : 'Aufgabe als erledigt abhaken'}">${ic('check')}</button>
  </div>`;
}
function todoRow(t, b, today, overdue = false) {
  const when = b.date ? `${fmtShort(b.date)}${b.time ? ' ' + b.time : ''}` : 'unverplant';
  return `<div class="entry k-block a-${t.area} ${b.done ? 'done' : ''}">
    <button class="entry-main" data-act="open-task" data-id="${h(t.id)}" data-block="${h(b.id)}"><span class="e-body"><span class="e-title">${h(b.title || t.title)}</span>
      <span class="e-meta">${ic('book')}${M.blockLabel(b.minutes)} · ${M.AREAS[t.area]} · ${h(t.module)}${overdue ? ` · <b>war ${when}</b>` : ''}${b.plan ? ` · Plan: ${h(b.plan)}` : ''}${b.notBefore && b.notBefore > today ? ` · ab ${fmtShort(b.notBefore)}` : ''}</span>
      <span class="e-note">${ic('flag')}${h(t.title)} – ${h(dueText(t, today))}</span></span></button>
    <button class="btn small plan" data-act="schedule-block" data-id="${h(t.id)}" data-block="${h(b.id)}">${overdue ? 'Neu planen' : 'Einplanen'}</button>
    <button class="check" data-act="toggle-block" data-id="${h(t.id)}" data-block="${h(b.id)}" aria-pressed="false" aria-label="Block abhaken">${ic('check')}</button>
  </div>`;
}
function filteredTasks() {
  const f = ui.tasks;
  return M.tasks(state).filter((t) => (f.area === 'alle' || t.area === f.area)
    && (!f.module || t.module === f.module) && (!f.category || t.category === f.category)
    && (f.status === 'alle' || (f.status === 'aktiv' ? M.isTaskActive(t) : t.status === f.status)));
}
function sortTasks(list) {
  const n = now();
  const by = ui.tasks.sort;
  if (by === 'dringlichkeit') return sortByUrgency(list, n);
  if (by === 'frist') return [...list].sort((a, b) => (M.dueKey(a) || '9999').localeCompare(M.dueKey(b) || '9999'));
  if (by === 'modul') return [...list].sort((a, b) => (a.module || '').localeCompare(b.module || '', 'de') || (M.dueKey(a) || '9').localeCompare(M.dueKey(b) || '9'));
  return [...list].sort((a, b) => a.title.localeCompare(b.title, 'de'));
}
function viewTasks(today) {
  const f = ui.tasks;
  const seg = (name, val, label) => `<button role="tab" aria-selected="${f[name] === val}" data-act="tasks-set" data-key="${name}" data-val="${val}">${label}</button>`;
  const areaTasks = M.tasks(state).filter((t) => f.area === 'alle' || t.area === f.area);
  const cats = f.area === 'alle' ? [...M.CATEGORIES.studium, ...M.CATEGORIES.ausbildung] : M.CATEGORIES[f.area];
  const mods = [...new Set(areaTasks.map((t) => t.module).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
  const activeFilters = [f.module, f.category, f.status !== 'aktiv' ? f.status : ''].filter(Boolean).length;
  let s = `<div class="seg" role="tablist" aria-label="Bereich">${seg('area', 'studium', 'Studium')}${seg('area', 'ausbildung', 'Ausbildung')}${seg('area', 'alle', 'Beide')}</div>
    <div class="seg sub" role="tablist" aria-label="Ansicht">${seg('view', 'aufgaben', 'Aufgaben')}${seg('view', 'todo', 'To-do-Blöcke')}${seg('view', 'archiv', 'Erledigt')}</div>`;
  if (f.view === 'aufgaben') {
    s += `<details class="filters" ${activeFilters ? 'open' : ''}><summary>${ic('filter')}Sortieren &amp; Filtern${activeFilters ? ` <span class="count">${activeFilters}</span>` : ''}</summary>
      <div class="filter-grid">
        <label>Sortierung<select data-change="tasks-set" data-key="sort">${options([['dringlichkeit', 'Dringlichkeit'], ['frist', 'Frist'], ['modul', 'Modul'], ['titel', 'Titel']], f.sort)}</select></label>
        <label>Modul<select data-change="tasks-set" data-key="module">${options([['', 'Alle Module'], ...mods], f.module)}</select></label>
        <label>Kategorie<select data-change="tasks-set" data-key="category">${options([['', 'Alle Kategorien'], ...cats], f.category)}</select></label>
        <label>Status<select data-change="tasks-set" data-key="status">${options([['aktiv', 'Offen + In Arbeit'], ['alle', 'Alle'], ...Object.entries(M.STATUS)], f.status)}</select></label>
      </div>${activeFilters ? '<button class="btn small ghost" data-act="tasks-reset">Filter zurücksetzen</button>' : ''}</details>`;
    const list = sortTasks(filteredTasks());
    s += list.length ? `<div class="list tasks">${list.map((t) => taskCard(t, today)).join('')}</div>` : `<p class="empty">Keine Aufgaben für diese Auswahl.</p>`;
  } else if (f.view === 'todo') {
    const n = now();
    const rows = M.unscheduledBlocks(state).filter(({ task }) => f.area === 'alle' || task.area === f.area);
    const order = sortByUrgency([...new Set(rows.map((r) => r.task))], n);
    rows.sort((a, b) => order.indexOf(a.task) - order.indexOf(b.task));
    s += `<p class="hint">${ic('info')}Unverplante Blöcke, dringlichste zuerst. Einplanen legt nur den Arbeitstermin fest – die Abgabefrist bleibt unverändert.</p>`;
    s += rows.length ? `<div class="list">${rows.map(({ task, block }) => todoRow(task, block, today)).join('')}</div>` : '<p class="empty">Alle offenen Blöcke sind eingeplant.</p>';
  } else {
    const ts = M.tasks(state).filter((t) => f.area === 'alle' || t.area === f.area);
    const submitted = ts.filter((t) => t.submitted).sort((a, b) => (b.submitted.date || '').localeCompare(a.submitted.date || ''));
    const doneBlocks = [];
    for (const t of ts) for (const b of t.blocks) if (b.done) doneBlocks.push({ t, b });
    doneBlocks.sort((a, b) => (b.b.doneAt || '').localeCompare(a.b.doneAt || ''));
    const doneTasks = ts.filter((t) => t.status === 'erledigt' && !t.submitted);
    s += card(`Eingereichte Abgaben (${submitted.length})`, submitted.length ? `<div class="list">${submitted.map((t) => `<button class="row-btn a-${t.area}" data-act="open-task" data-id="${h(t.id)}"><span>${ic('send')}${h(t.title)}</span><small>${t.submitted.date ? 'eingereicht ' + fmtDate(t.submitted.date) : 'eingereicht'}${t.submitted.note ? ' · ' + h(t.submitted.note) : ''} · ${M.STATUS[t.status]}</small></button>`).join('')}</div>` : '<p class="empty">Noch keine Abgabe als eingereicht markiert.</p>', { icon: 'send' });
    s += card(`Abgearbeitete Lernblöcke (${doneBlocks.length})`, doneBlocks.length ? `<div class="list">${doneBlocks.map(({ t, b }) => `<div class="entry k-block a-${t.area} done"><button class="entry-main" data-act="open-task" data-id="${h(t.id)}"><span class="e-body"><span class="e-title">${h(b.title || t.title)}</span><span class="e-meta">${ic('book')}${M.blockLabel(b.minutes)} · ${h(t.module)} · ${b.doneAt ? 'erledigt ' + fmtDate(b.doneAt.slice(0, 10)) : 'erledigt'}</span></span></button><button class="check on" data-act="toggle-block" data-id="${h(t.id)}" data-block="${h(b.id)}" aria-pressed="true" aria-label="Block wieder öffnen">${ic('check')}</button></div>`).join('')}</div>` : '<p class="empty">Noch keine Blöcke abgehakt.</p>', { icon: 'book' });
    if (doneTasks.length) s += card(`Erledigte Aufgaben (${doneTasks.length})`, `<div class="list">${doneTasks.map((t) => taskCard(t, today)).join('')}</div>`, { icon: 'check' });
  }
  return s;
}

// ---------- Mehr ----------
function viewMore(today) {
  const st = state.settings;
  const nT = M.tasks(state).length, nE = M.events(state).length;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  let s = card('Daten auf diesem Gerät', `<p>${nT} Aufgaben, ${nE} Termine/Serien, ${M.presences(state).length} Anwesenheitsregel(n).<br>Letztes Backup: <b>${state.meta.lastBackup ? fmtDate(state.meta.lastBackup.slice(0, 10)) : 'noch keins'}</b>${ui.persisted === true ? '<br>Dauerhafte Speicherung: vom Browser zugesagt.' : ''}</p>
    <p class="hint">${ic('info')}Jeder Browser hat seinen <b>eigenen Datenstand</b>: Safari, Chrome und die zum Startbildschirm hinzugefügte App sehen sich gegenseitig nicht. Übertrage Daten per Backup-Datei. Es gibt kein Konto und keine Cloud-Synchronisation.${ios ? ' Auf dem iPhone: erst zum Home-Bildschirm hinzufügen, dann <b>in der App</b> importieren.' : ''}</p>`, { icon: 'phone' });
  s += card('Importieren & Sichern', `<div class="stack">
    <button class="btn wide" data-act="import-file">${ic('upload')}Startdatei / Import (JSON) wählen</button>
    <button class="btn wide ghost" data-act="import-paste">${ic('paste')}Import-Text einfügen</button>
    <button class="btn wide primary" data-act="backup">${ic('save')}Vollständiges Backup speichern</button>
    <button class="btn wide" data-act="restore">${ic('restore')}Backup wiederherstellen</button>
    <button class="btn wide" data-act="ics">${ic('cal')}Kalender exportieren (.ics)</button>
    </div><p class="hint">${ic('info')}Der ICS-Export enthält Termine, Fristen, Anwesenheit und eingeplante Blöcke – unverplante Blöcke werden ausgelassen. Einmaliger Export, keine Synchronisation.</p>`, { icon: 'save' });
  s += card('Einstellungen', `<div class="field"><span class="lbl">Darstellung</span><div class="seg" role="radiogroup">
      ${[['auto', 'Automatisch'], ['dark', 'Midnight'], ['light', 'Hell']].map(([v, l]) => `<button role="radio" aria-checked="${st.theme === v}" data-act="theme" data-val="${v}">${l}</button>`).join('')}</div></div>
    <div class="filter-grid">
      <label>Weg Uni ↔ Betrieb (min)<input type="number" inputmode="numeric" min="0" max="180" step="5" value="${st.weg}" data-change="setting" data-key="weg"></label>
      <label>Pause nach Uni (min)<input type="number" inputmode="numeric" min="0" max="180" step="5" value="${st.pause}" data-change="setting" data-key="pause"></label>
      <label>Lernzeit ab<input type="time" value="${st.studyStart}" data-change="setting" data-key="studyStart"></label>
      <label>Lernzeit bis<input type="time" value="${st.studyEnd}" data-change="setting" data-key="studyEnd"></label>
      <label>Puffer um Termine (min)<input type="number" inputmode="numeric" min="0" max="120" step="5" value="${st.buffer}" data-change="setting" data-key="buffer"></label>
      <label>Standard-Blocklänge (min)<input type="number" inputmode="numeric" min="10" max="240" step="5" value="${st.blockMinutes}" data-change="setting" data-key="blockMinutes"></label>
    </div><p class="hint">${ic('info')}Weg und Pause bestimmen die Anwesenheitsfenster (z. B. E-Technik) in den Uni-Lücken. Lernzeit und Puffer steuern die Blockempfehlung.</p>`, { icon: 'gear' });
  s += card('App installieren', `${standalone ? '<p>Läuft als installierte App. Nach dem ersten Laden funktioniert Lesen und Bearbeiten auch offline.</p>' : ''}
    <ol class="steps"><li><b>iPhone (Safari):</b> Teilen-Symbol → „Zum Home-Bildschirm“ → Hinzufügen.</li><li><b>Android (Chrome):</b> Menü ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“.</li><li>App vom Startbildschirm öffnen und dort die Startdatei importieren.</li></ol>`, { icon: 'phone' });
  s += card('Über', `<p>StudiPlaner ${APP_VERSION} · Zeitzone Europe/Berlin · 24-Stunden-Format · Woche beginnt Montag.</p>
    <div class="stack"><button class="btn wide ghost" data-act="check-update">${ic('restore')}Nach Update suchen</button>
    <button class="btn wide danger" data-act="reset-all">${ic('trash')}Alle Daten auf diesem Gerät löschen</button></div>`, { icon: 'info' });
  return s;
}

// ---------- Bottom-Sheet ----------
function openSheet(render, live = false) {
  ui.sheet = { render, live };
  paintSheet();
  $('#sheet').hidden = false;
  $('#sheet-backdrop').hidden = false;
  document.body.classList.add('sheet-open');
  requestAnimationFrame(() => { $('#sheet').classList.add('show'); $('#sheet-backdrop').classList.add('show'); });
}
function paintSheet() {
  const out = ui.sheet.render();
  if (out === null) { closeSheet(); return; }
  const { title, body, footer = '' } = out;
  const scroll = $('.sheet-body') ? $('.sheet-body').scrollTop : 0;
  $('#sheet').innerHTML = `<div class="sheet-grip" aria-hidden="true"></div><header class="sheet-h"><h2 id="sheet-title">${title}</h2><button class="btn icon ghost" data-act="sheet-close" aria-label="Schließen">${ic('x')}</button></header><div class="sheet-body">${body}</div>${footer ? `<footer class="sheet-f">${footer}</footer>` : ''}`;
  $('.sheet-body').scrollTop = scroll;
}
function closeSheet() {
  ui.sheet = null;
  $('#sheet').classList.remove('show');
  $('#sheet-backdrop').classList.remove('show');
  document.body.classList.remove('sheet-open');
  setTimeout(() => { if (!ui.sheet) { $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true; $('#sheet').innerHTML = ''; } }, 200);
}

// Aufgabe: Details
function sheetTask(id, focusBlock) {
  openSheet(() => {
    const t = M.findItem(state, id);
    if (!t) return null;
    const today = now().date;
    const blocks = t.blocks.map((b) => {
      const when = b.date ? `${fmtShort(b.date)}${b.time ? ' · ' + b.time : ' · ohne Uhrzeit'}` : 'unverplant';
      return `<div class="entry k-block a-${t.area} ${b.done ? 'done' : ''} ${b.id === focusBlock ? 'focus' : ''}">
        <button class="check ${b.done ? 'on' : ''}" data-act="toggle-block" data-id="${h(t.id)}" data-block="${h(b.id)}" aria-pressed="${b.done}" aria-label="${b.done ? 'Block wieder öffnen' : 'Block abhaken'}">${ic('check')}</button>
        <button class="entry-main" data-act="edit-block" data-id="${h(t.id)}" data-block="${h(b.id)}"><span class="e-body"><span class="e-title">${h(b.title || 'Block')}</span>
          <span class="e-meta">${M.blockLabel(b.minutes)} · ${b.done ? 'erledigt' + (b.doneAt ? ' ' + fmtDate(b.doneAt.slice(0, 10)) : '') : when}${b.repeat ? ' · wiederholbar' : ''}${b.plan ? ' · Plan: ' + h(b.plan) : ''}${b.notBefore ? ' · ab ' + fmtShort(b.notBefore) : ''}</span>
          ${b.notes ? `<span class="e-note">${h(b.notes)}</span>` : ''}</span></button>
        ${b.done ? '' : `<button class="btn small plan" data-act="schedule-block" data-id="${h(t.id)}" data-block="${h(b.id)}">${b.date ? 'Verschieben' : 'Einplanen'}</button>`}
      </div>`;
    }).join('');
    const canSubmit = t.submittable || /abgabe|review/i.test(t.category);
    const body = `<div class="t-chips">${chipArea(t.area)}${chip(t.category)}${chip(t.module)}</div>
      <p class="due-line ${M.isOverdue(t, now()) ? 'bad' : ''}">${ic('flag')}<span><b>Frist:</b> ${h(dueText(t, today))}${t.due && t.due.note && t.due.date ? `<br><small>${h(t.due.note)}</small>` : ''}</span></p>
      ${t.unclear ? `<p class="hint warn">${ic('warn')}${h(t.unclear)}</p>` : ''}
      <div class="field"><span class="lbl">Status</span><div class="seg wrap" role="radiogroup">${Object.entries(M.STATUS).map(([k, l]) => `<button role="radio" aria-checked="${t.status === k}" data-act="task-status" data-id="${h(t.id)}" data-val="${k}">${l}</button>`).join('')}</div></div>
      <div class="field"><span class="lbl">Priorität</span><div class="seg" role="radiogroup">${Object.entries(M.PRIORITY).map(([k, l]) => `<button role="radio" aria-checked="${t.priority === Number(k)}" data-act="task-prio" data-id="${h(t.id)}" data-val="${k}">${l}</button>`).join('')}</div></div>
      ${canSubmit ? `<div class="field"><button class="btn wide ${t.submitted ? 'ok' : ''}" data-act="task-submit" data-id="${h(t.id)}" aria-pressed="${!!t.submitted}">${ic('send')}${t.submitted ? `Eingereicht${t.submitted.date ? ' am ' + fmtDate(t.submitted.date) : ''} – zurücknehmen` : 'Als tatsächlich eingereicht markieren'}</button></div>` : ''}
      ${t.notes ? `<div class="notes">${h(t.notes).replace(/\n/g, '<br>')}</div>` : ''}
      ${t.notBefore ? `<p class="hint">${ic('info')}Frühestens ab ${fmtShort(t.notBefore)} bearbeitbar.</p>` : ''}
      <div class="group-label">Teilaufgaben / Lernblöcke</div>
      <div class="list">${blocks || '<p class="empty">Noch keine Teilaufgaben.</p>'}</div>
      <button class="btn wide ghost" data-act="add-block" data-id="${h(t.id)}">${ic('plus')}Teilaufgabe / Block hinzufügen</button>`;
    return { title: h(t.title), body, footer: `<button class="btn danger icon" data-act="delete-task" data-id="${h(t.id)}" aria-label="Aufgabe löschen">${ic('trash')}</button><button class="btn grow" data-act="edit-task" data-id="${h(t.id)}">${ic('edit')}Bearbeiten</button>` };
  }, true);
}

// Aufgabe: Formular
function sheetTaskForm(id, preset = {}) {
  const t = id ? M.findItem(state, id) : M.newTask({ area: ui.tasks.area === 'ausbildung' ? 'ausbildung' : 'studium', ...preset });
  const cats = M.CATEGORIES[t.area];
  const mods = M.moduleList(state);
  openSheet(() => ({
    title: id ? 'Aufgabe bearbeiten' : 'Neue Aufgabe / Frist',
    body: `<form id="f-task" data-form="task" data-id="${id ? h(id) : ''}">
      <div class="field"><span class="lbl">Bereich</span><div class="seg" role="radiogroup">
        ${Object.entries(M.AREAS).map(([k, l]) => `<label class="seg-radio"><input type="radio" name="area" value="${k}" ${t.area === k ? 'checked' : ''} data-change="area-cats">${l}</label>`).join('')}</div></div>
      <label class="field">Titel<input name="title" required value="${h(t.title)}" placeholder="z. B. Übung 11 abgeben" autocomplete="off"></label>
      <div class="filter-grid">
        <label>Modul<input name="module" list="dl-modules" value="${h(t.module)}" autocomplete="off"></label>
        <label>Kategorie<select name="category" id="sel-cat">${options(cats.includes(t.category) ? cats : [t.category, ...cats], t.category)}</select></label>
        <label>Frist (Datum)<input type="date" name="dueDate" value="${t.due && t.due.date ? t.due.date : ''}"></label>
        <label>Uhrzeit (optional)<input type="time" name="dueTime" value="${t.due && t.due.time ? t.due.time : ''}"></label>
      </div>
      <div class="checks">
        <label class="ck"><input type="checkbox" name="dueTentative" ${t.due && t.due.tentative ? 'checked' : ''}> Frist vorläufig</label>
        <label class="ck"><input type="checkbox" name="dueOpen" ${t.due && t.due.open ? 'checked' : ''}> Termin noch offen</label>
        <label class="ck"><input type="checkbox" name="submittable" ${t.submittable ? 'checked' : ''}> Abgabe (wird eingereicht)</label>
      </div>
      <label class="field">Hinweis zur Frist<input name="dueNote" value="${h(t.due && t.due.note ? t.due.note : '')}" placeholder="z. B. nach Sonntagsregel"></label>
      <div class="filter-grid">
        <label>Priorität<select name="priority">${options(Object.entries(M.PRIORITY), t.priority)}</select></label>
        <label>Frühestens ab<input type="date" name="notBefore" value="${t.notBefore || ''}"></label>
        ${id ? '' : `<label>Anzahl Blöcke<input type="number" name="nBlocks" min="0" max="20" value="1" inputmode="numeric"></label>
        <label>Dauer je Block (min)<input type="number" name="blockMin" min="5" max="240" step="5" value="${state.settings.blockMinutes}" inputmode="numeric"></label>`}
      </div>
      <label class="field">Notizen<textarea name="notes" rows="3">${h(t.notes)}</textarea></label>
      <datalist id="dl-modules">${mods.map((m) => `<option value="${h(m)}">`).join('')}</datalist>
    </form>`,
    footer: `<button class="btn ghost" data-act="sheet-close">Abbrechen</button><button class="btn primary grow" type="submit" form="f-task">${ic('check')}Speichern</button>`,
  }));
}

// Block: Formular
function sheetBlockForm(taskId, blockId) {
  const t = M.findItem(state, taskId);
  const b = blockId ? t.blocks.find((x) => x.id === blockId) : M.newBlock({ minutes: state.settings.blockMinutes, title: `Block ${t.blocks.length + 1}` });
  openSheet(() => ({
    title: blockId ? 'Teilaufgabe bearbeiten' : 'Neue Teilaufgabe',
    body: `<form id="f-block" data-form="block" data-id="${h(taskId)}" data-block="${blockId ? h(blockId) : ''}">
      <p class="hint">${ic('flag')}${h(t.title)}</p>
      <label class="field">Titel<input name="title" required value="${h(b.title)}" autocomplete="off"></label>
      <div class="filter-grid">
        <label>Dauer (min)<select name="minutes">${options([15, 30, 45, 60, 90, 120].includes(b.minutes) ? [15, 30, 45, 60, 90, 120] : [b.minutes, 15, 30, 45, 60, 90, 120], b.minutes)}</select></label>
        <label>Frühestens ab<input type="date" name="notBefore" value="${b.notBefore || ''}"></label>
      </div>
      <label class="ck"><input type="checkbox" name="repeat" ${b.repeat ? 'checked' : ''}> Wiederholbar (nach Abhaken neuer Block)</label>
      <label class="field">Notizen<textarea name="notes" rows="3">${h(b.notes)}</textarea></label>
    </form>`,
    footer: `${blockId ? `<button class="btn danger icon" data-act="delete-block" data-id="${h(taskId)}" data-block="${h(blockId)}" aria-label="Teilaufgabe löschen">${ic('trash')}</button>` : ''}<button class="btn ghost" data-act="open-task" data-id="${h(taskId)}">Zurück</button><button class="btn primary grow" type="submit" form="f-block">${ic('check')}Speichern</button>`,
  }));
}

// Block: Einplanen / Verschieben
function sheetSchedule(taskId, blockId, preset = {}) {
  const t = M.findItem(state, taskId);
  const b = t.blocks.find((x) => x.id === blockId);
  const date = preset.date || b.date || now().date;
  const time = preset.time !== undefined ? preset.time : (b.time || '');
  openSheet(() => ({
    title: b.date ? 'Block verschieben' : 'Block einplanen',
    body: `<form id="f-sched" data-form="schedule" data-id="${h(taskId)}" data-block="${h(blockId)}" data-live="schedule">
      <p class="sched-what"><b>${h(b.title || t.title)}</b><br><small>${h(t.title)}</small></p>
      <div class="filter-grid">
        <label>Tag<input type="date" name="date" required value="${date}"></label>
        <label>Uhrzeit (optional)<input type="time" name="time" value="${time}"></label>
        <label>Dauer (min)<input type="number" name="minutes" min="5" max="480" step="5" value="${b.minutes || 60}" inputmode="numeric"></label>
      </div>
      <div id="sched-check"></div>
      <p class="hint">${ic('flag')}Die Abgabefrist bleibt unverändert: ${h(dueText(t, now().date))}</p>
      <input type="hidden" name="force" value="">
    </form>`,
    footer: `${b.date ? `<button class="btn ghost" data-act="unschedule-block" data-id="${h(taskId)}" data-block="${h(blockId)}">Aus Plan nehmen</button>` : `<button class="btn ghost" data-act="sheet-close">Abbrechen</button>`}<button class="btn primary grow" id="btn-sched" type="submit" form="f-sched">${ic('cal')}Einplanen</button>`,
  }));
  updateScheduleCheck();
}
function updateScheduleCheck() {
  const f = $('#f-sched');
  if (!f) return;
  const t = M.findItem(state, f.dataset.id);
  const fd = new FormData(f);
  const date = fd.get('date'), time = fd.get('time') || null, minutes = Number(fd.get('minutes')) || 60;
  const box = $('#sched-check');
  if (!isDate(date)) { box.innerHTML = ''; return; }
  const cs = M.conflicts(state, date, time, minutes, f.dataset.block);
  const warn = [];
  if (t.due && t.due.date) {
    const endKey = `${date} ${time ? fromMin(toMin(time) + minutes) : '00:00'}`;
    if (endKey > M.dueKey(t)) warn.push(`liegt nach der Frist (${fmtShort(t.due.date)}${t.due.time ? ' ' + t.due.time : ''})`);
  }
  const b = t.blocks.find((x) => x.id === f.dataset.block);
  const nb = b.notBefore || t.notBefore;
  if (nb && date < nb) warn.push(`vor dem frühesten Beginn (${fmtShort(nb)})`);
  const btn = $('#btn-sched');
  if (cs.length || warn.length) {
    box.innerHTML = `<div class="hint warn">${ic('warn')}<div><b>Hinweis: Überschneidung</b><ul>${cs.map((c) => `<li>${KIND[c.kind].label}: ${h(c.title)}${c.start ? ` (${c.start}–${c.end || ''})` : ''}</li>`).join('')}${warn.map((w) => `<li>Block ${h(w)}</li>`).join('')}</ul></div></div>`;
    f.elements.force.value = '1';
    if (btn) btn.innerHTML = `${ic('cal')}Trotzdem einplanen`;
  } else {
    box.innerHTML = `<p class="hint ok">${ic('check')}${time ? 'Frei – keine Überschneidung.' : 'Ohne Uhrzeit: erscheint in der Tagesgruppe „Ohne genaue Uhrzeit“.'}</p>`;
    f.elements.force.value = '';
    if (btn) btn.innerHTML = `${ic('cal')}Einplanen`;
  }
}

// Termin: Details
function sheetEvent(id, date) {
  openSheet(() => {
    const ev = M.findItem(state, id);
    if (!ev) return null;
    const o = M.occurrenceOn(ev, date) || M.occurrenceOn(ev, ev.date) || { title: ev.title, start: ev.start, end: ev.end, eventStatus: ev.eventStatus };
    const range = ev.endDate && ev.endDate > ev.date && !ev.recur ? `${fmtLong(ev.date, true)} – ${fmtLong(ev.endDate, true)}` : fmtLong(date, true);
    const ex = ev.recur && (ev.recur.exceptions || {})[date];
    const body = `<div class="t-chips">${chipArea(ev.area)}<span class="chip kind k-termin">${ic('clock')}Termin</span>${chip(ev.category)}${chip(o.module || ev.module)}${evStatusChip(o.eventStatus)}</div>
      <p class="due-line">${ic('cal')}<span>${range}<br><b>${o.start ? `${o.start}–${o.end || ''}` : 'ganztägig / ohne genaue Uhrzeit'}</b></span></p>
      ${o.cancelled ? `<p class="hint warn">${ic('warn')}Dieser Termin entfällt${ex && ex.note ? ': ' + h(ex.note) : '.'}</p>` : ''}
      ${ex && !ex.cancelled ? `<p class="hint">${ic('info')}Einzeln geändert${ex.note ? ': ' + h(ex.note) : ''}</p>` : ''}
      ${ev.recur ? `<p class="hint">${ic('repeat')}Wöchentlich ${fmtShort(ev.date)} bis ${ev.recur.until ? fmtDate(ev.recur.until) : 'offen'}${Object.keys(ev.recur.exceptions || {}).length ? ` · ${Object.keys(ev.recur.exceptions).length} Ausnahme(n)` : ''}</p>` : ''}
      ${ev.location || o.location ? `<p class="hint">${ic('pin')}${h(o.location || ev.location)}</p>` : ''}
      ${ev.unclear ? `<p class="hint warn">${ic('warn')}${h(ev.unclear)}</p>` : ''}
      ${ev.notes ? `<div class="notes">${h(ev.notes).replace(/\n/g, '<br>')}</div>` : ''}
      ${ev.recur ? `<div class="stack">
        <button class="btn wide" data-act="exception" data-id="${h(id)}" data-date="${date}">${ic('edit')}Nur diesen Termin ändern</button>
        <button class="btn wide" data-act="toggle-cancel" data-id="${h(id)}" data-date="${date}">${o.cancelled ? 'Termin findet doch statt' : 'Nur diesen Termin: entfällt'}</button>
        ${ex ? `<button class="btn wide ghost" data-act="exception-remove" data-id="${h(id)}" data-date="${date}">Ausnahme entfernen</button>` : ''}</div>` : ''}`;
    return { title: h(o.title), body, footer: `<button class="btn danger icon" data-act="delete-event" data-id="${h(id)}" aria-label="${ev.recur ? 'Ganze Serie löschen' : 'Termin löschen'}">${ic('trash')}</button><button class="btn grow" data-act="edit-event" data-id="${h(id)}">${ic('edit')}${ev.recur ? 'Serie bearbeiten' : 'Bearbeiten'}</button>` };
  }, true);
}
function sheetEventForm(id, preset = {}) {
  const ev = id ? M.findItem(state, id) : M.newEvent({ date: preset.date || now().date, start: '10:00', end: '11:00' });
  const cats = [...new Set([...M.EVENT_EXTRA_CATEGORIES, ...M.CATEGORIES[ev.area]])];
  openSheet(() => ({
    title: id ? (ev.recur ? 'Serie bearbeiten' : 'Termin bearbeiten') : 'Neuer Termin',
    body: `<form id="f-event" data-form="event" data-id="${id ? h(id) : ''}">
      <div class="field"><span class="lbl">Bereich</span><div class="seg" role="radiogroup">
        ${Object.entries(M.AREAS).map(([k, l]) => `<label class="seg-radio"><input type="radio" name="area" value="${k}" ${ev.area === k ? 'checked' : ''} data-change="area-cats-ev">${l}</label>`).join('')}</div></div>
      <label class="field">Titel<input name="title" required value="${h(ev.title)}" autocomplete="off"></label>
      <div class="filter-grid">
        <label>Modul<input name="module" list="dl-modules" value="${h(ev.module)}" autocomplete="off"></label>
        <label>Kategorie<select name="category" id="sel-cat">${options(cats.includes(ev.category) ? cats : [ev.category, ...cats], ev.category)}</select></label>
        <label>Datum${ev.recur ? ' (erster Termin)' : ''}<input type="date" name="date" required value="${ev.date || ''}"></label>
        <label>Bis (mehrtägig)<input type="date" name="endDate" value="${ev.endDate || ''}"></label>
        <label>Beginn<input type="time" name="start" value="${ev.start || ''}"></label>
        <label>Ende<input type="time" name="end" value="${ev.end || ''}"></label>
        <label>Status<select name="eventStatus">${options(Object.entries(M.EVENT_STATUS), ev.eventStatus)}</select></label>
        <label>Wiederholung<select name="recur">${options([['', 'Keine'], ['weekly', 'Wöchentlich']], ev.recur ? 'weekly' : '')}</select></label>
        <label>Serie endet am<input type="date" name="until" value="${ev.recur && ev.recur.until ? ev.recur.until : ''}"></label>
        <label>Ort<input name="location" value="${h(ev.location)}"></label>
      </div>
      <p class="hint">${ic('info')}Ohne Beginn erscheint der Termin in der Gruppe „Ohne genaue Uhrzeit“.</p>
      <label class="ck"><input type="checkbox" name="blocksDay" ${ev.blocksDay ? 'checked' : ''}> Tag freihalten (keine Blockempfehlung)</label>
      <label class="field">Notizen<textarea name="notes" rows="3">${h(ev.notes)}</textarea></label>
      <datalist id="dl-modules">${M.moduleList(state).map((m) => `<option value="${h(m)}">`).join('')}</datalist>
    </form>`,
    footer: `<button class="btn ghost" data-act="sheet-close">Abbrechen</button><button class="btn primary grow" type="submit" form="f-event">${ic('check')}Speichern</button>`,
  }));
}
function sheetException(id, date) {
  const ev = M.findItem(state, id);
  const ex = (ev.recur.exceptions || {})[date] || {};
  openSheet(() => ({
    title: `Nur ${fmtShort(date)} ändern`,
    body: `<form id="f-ex" data-form="exception" data-id="${h(id)}" data-date="${date}">
      <p class="hint">${ic('repeat')}${h(ev.title)} – die übrige Serie bleibt unverändert.</p>
      <label class="field">Titel für diesen Tag<input name="title" value="${h(ex.title || '')}" placeholder="${h(ev.title)}"></label>
      <div class="filter-grid">
        <label>Beginn<input type="time" name="start" value="${ex.start || ev.start || ''}"></label>
        <label>Ende<input type="time" name="end" value="${ex.end || ev.end || ''}"></label>
        <label>Status<select name="eventStatus">${options(Object.entries(M.EVENT_STATUS), ex.eventStatus || ev.eventStatus)}</select></label>
      </div>
      <label class="ck"><input type="checkbox" name="cancelled" ${ex.cancelled ? 'checked' : ''}> Termin entfällt an diesem Tag</label>
      <label class="field">Notiz<input name="note" value="${h(ex.note || '')}"></label>
    </form>`,
    footer: `<button class="btn ghost" data-act="sheet-close">Abbrechen</button><button class="btn primary grow" type="submit" form="f-ex">${ic('check')}Speichern</button>`,
  }));
}
function sheetPresence(id, date) {
  openSheet(() => {
    const r = M.findItem(state, id);
    if (!r) return null;
    const p = M.presenceOn(r, date, state, state.settings);
    const wd = ['', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
    const body = `<div class="t-chips">${chipArea(r.area)}<span class="chip kind k-praesenz">${ic('tool')}Anwesenheit</span>${chip(r.category)}${chip(r.module)}${evStatusChip(r.eventStatus)}</div>
      <p class="due-line">${ic('cal')}<span>${fmtLong(date, true)}<br><b>${p && p.windows.length ? p.windows.map((w) => `${fromMin(w.start)}–${fromMin(w.end)}`).join(', ') : 'kein nutzbares Fenster'}</b>${p && p.full ? ' (ganztägig)' : ''}</span></p>
      ${p && p.unclear ? `<p class="hint warn">${ic('warn')}${h(p.unclear.note)}</p>` : ''}
      <div class="notes">Regel: ${r.weekdays.map((d) => wd[d]).join(', ')} zwischen ${r.start} und ${r.end} in nutzbaren Uni-Lücken.
        ${r.noneBeforeIfUniStartsBy ? `<br>Beginnt die Uni bis ${r.noneBeforeIfUniStartsBy}, davor keine Anwesenheit.` : ''}
        ${(r.fullDays || []).length ? `<br>Ganztägig: ${r.fullDays.map((d) => wd[d]).join(', ')}.` : ''}
        <br>Zeitraum: ${fmtDate(r.from)} – ${fmtDate(r.until)}${r.eventStatus !== 'fest' ? ' (vorläufig)' : ''}.
        <br>Abzug: Weg ${state.settings.weg} min vor/nach der Uni, Pause ${state.settings.pause} min nach Uni-Ende, Fenster ab ${state.settings.minWindow} min.
        ${r.notes ? '<br>' + h(r.notes).replace(/\n/g, '<br>') : ''}</div>
      <form id="f-pres" data-form="presence" data-id="${h(id)}"><div class="filter-grid">
        <label>Weg (min)<input type="number" name="weg" min="0" max="180" step="5" value="${state.settings.weg}" inputmode="numeric"></label>
        <label>Pause (min)<input type="number" name="pause" min="0" max="180" step="5" value="${state.settings.pause}" inputmode="numeric"></label>
        <label>Letzter Tag<input type="date" name="until" value="${r.until}"></label>
        <label>Status<select name="eventStatus">${options(Object.entries(M.EVENT_STATUS), r.eventStatus)}</select></label>
      </div></form>`;
    return { title: h(r.title), body, footer: `<button class="btn ghost" data-act="sheet-close">Schließen</button><button class="btn primary grow" type="submit" form="f-pres">${ic('check')}Übernehmen</button>` };
  }, true);
}
function sheetAdd(date) {
  const blocks = M.unscheduledBlocks(state);
  openSheet(() => ({
    title: `Neu am ${fmtShort(date)}`,
    body: `<div class="stack">
      <button class="btn wide" data-act="new-event" data-date="${date}">${ic('clock')}Termin anlegen</button>
      <button class="btn wide" data-act="new-task" data-date="${date}">${ic('flag')}Aufgabe mit Frist anlegen</button>
      </div>
      ${blocks.length ? `<div class="group-label">Unverplanten Block an diesem Tag einplanen</div><div class="list">${sortByUrgency([...new Set(blocks.map((x) => x.task))], now()).flatMap((t) => blocks.filter((x) => x.task === t)).slice(0, 12).map(({ task, block }) => `<button class="row-btn a-${task.area}" data-act="schedule-block" data-id="${h(task.id)}" data-block="${h(block.id)}" data-date="${date}" data-time=""><span>${ic('book')}${h(block.title || task.title)}</span><small>${h(task.module)} · ${h(dueText(task, now().date))}</small></button>`).join('')}</div>` : ''}`,
  }));
}

// Import-Vorschau
function sheetImportPreview(file) {
  const p = previewImport(state, file);
  const label = (it) => {
    const when = it.type === 'task' ? (it.due && it.due.date ? fmtShort(it.due.date) : it.due && it.due.open ? 'Termin offen' : '') : it.type === 'event' ? (it.date ? fmtShort(it.date) + (it.recur ? ' · wöchentlich' : '') : '') : 'Regel';
    const kind = it.type === 'task' ? 'Aufgabe' : it.type === 'event' ? 'Termin' : 'Anwesenheit';
    return `<li class="a-${it.area}"><span>${h(it.title)}</span><small>${kind} · ${M.AREAS[it.area] || ''}${it.module ? ' · ' + h(it.module) : ''}${when ? ' · ' + when : ''}${it.type === 'task' && it.blocks ? ` · ${it.blocks.length} Block/Blöcke` : ''}</small></li>`;
  };
  const sec = (title, list, cls = '', open = false) => (list.length ? `<details class="imp ${cls}" ${open ? 'open' : ''}><summary>${title} <span class="count">${list.length}</span></summary><ul class="imp-list">${list.map(label).join('')}</ul></details>` : '');
  openSheet(() => ({
    title: 'Import-Vorschau',
    body: `<p><b>${h(file.title || file.source)}</b>${file.created ? `<br><small>erstellt ${fmtDate(file.created.slice(0, 10))}</small>` : ''}</p>
      <div class="imp-sum"><span><b>${p.add.length}</b> neu</span><span><b>${p.update.length}</b> aktualisiert</span><span><b>${p.same.length}</b> unverändert</span><span><b>${p.keep.length}</b> eigene Änderung behalten</span></div>
      <p class="hint">${ic('info')}Bereits vorhandene Einträge werden erkannt – keine Duplikate. Erledigt-Status, abgehakte Blöcke, Einplanungen und eigene Änderungen bleiben erhalten.</p>
      ${p.unclear.length ? `<details class="imp warn" open><summary>${ic('warn')}Unklar – bitte prüfen <span class="count">${p.unclear.length}</span></summary><ul class="imp-list">${p.unclear.map((it) => `<li class="a-${it.area}"><span>${h(it.title)}</span><small>${h(it.unclear)}</small></li>`).join('')}</ul></details>` : ''}
      ${sec('Neu', p.add, '', p.add.length <= 12)}${sec('Aktualisiert', p.update, '', true)}${sec('Eigene Änderungen behalten', p.keep)}${sec('Von dir gelöscht – wird nicht neu angelegt', p.deleted)}${sec('Unverändert', p.same)}
      ${p.skipped.length ? `<details class="imp"><summary>Nicht übernommen <span class="count">${p.skipped.length}</span></summary><ul class="imp-list">${p.skipped.map((x) => `<li><span>${h(x.title)}</span><small>${h(x.reason)}</small></li>`).join('')}</ul></details>` : ''}
      ${p.notes.length ? `<div class="notes"><b>Hinweise der Startdatei</b><ul>${p.notes.map((n) => `<li>${h(n)}</li>`).join('')}</ul></div>` : ''}`,
    footer: `<button class="btn ghost" data-act="sheet-close">Abbrechen</button><button class="btn primary grow" data-act="confirm-import" ${p.add.length + p.update.length === 0 ? 'disabled' : ''}>${ic('upload')}${p.add.length + p.update.length ? `${p.add.length + p.update.length} übernehmen` : 'Nichts zu übernehmen'}</button>`,
  }));
}
function sheetConfirm(title, text, act, btnLabel, danger = false) {
  openSheet(() => ({ title, body: `<p>${text}</p>`, footer: `<button class="btn ghost" data-act="sheet-close">Abbrechen</button><button class="btn grow ${danger ? 'danger' : 'primary'}" data-act="${act}">${btnLabel}</button>` }));
}
function sheetPaste() {
  openSheet(() => ({
    title: 'Import-Text einfügen',
    body: `<form id="f-paste" data-form="paste"><p class="hint">${ic('info')}Falls die Dateiauswahl nicht klappt: Inhalt der JSON-Datei kopieren und hier einfügen.</p><textarea name="text" rows="10" placeholder='{"format": "studiplaner-import", …}'></textarea></form>`,
    footer: `<button class="btn ghost" data-act="sheet-close">Abbrechen</button><button class="btn primary grow" type="submit" form="f-paste">Prüfen</button>`,
  }));
}

// ---------- Datei-Ein-/Ausgabe ----------
function pickFile() {
  const inp = $('#file-input');
  inp.value = '';
  inp.click();
}
async function handleFileText(text) {
  let obj;
  try { obj = JSON.parse(text.replace(/^﻿/, '')); } catch { toast('Datei ist kein gültiges JSON.', false); return; }
  const info = inspectFile(obj);
  if (!info.kind || info.errors.length) { openSheet(() => ({ title: 'Import nicht möglich', body: `<ul>${(info.errors.length ? info.errors : ['Unbekanntes Format']).map((e) => `<li>${h(e)}</li>`).join('')}</ul>` })); return; }
  if (info.kind === 'import') { ui.pendingImport = obj; sheetImportPreview(obj); return; }
  ui.pendingImport = obj;
  const n = obj.state.items.length;
  sheetConfirm('Backup wiederherstellen?', `Backup vom <b>${obj.exported ? fmtDate(obj.exported.slice(0, 10)) : '?'}</b> mit ${n} Einträgen. Der aktuelle Datenstand dieses Browsers wird ersetzt (danach per „Rückgängig“ umkehrbar).`, 'confirm-restore', 'Wiederherstellen');
}
async function shareOrDownload(name, text, mime) {
  const blob = new Blob([text], { type: mime });
  const coarse = matchMedia('(pointer: coarse)').matches;
  try {
    const file = new File([blob], name, { type: mime });
    if (coarse && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      return true;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return false;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}
const stampName = () => { const n = now(); return `${n.date}_${fromMin(n.min).replace(':', '')}`; };

// ---------- Aktionen ----------
const actions = {
  tab: (d) => { ui.tab = d.tab; closeSheetIfOpen(); render(); window.scrollTo(0, 0); },
  undo: () => undo(),
  'sheet-close': () => closeSheet(),
  'apply-update': () => { if (ui.updateReg && ui.updateReg.waiting) { ui.applyingUpdate = true; ui.updateReg.waiting.postMessage('skipWaiting'); } else location.reload(); },
  'check-update': async () => {
    if (!('serviceWorker' in navigator)) return toast('Offline-Modus wird von diesem Browser nicht unterstützt.', false);
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return toast('Noch nicht installiert – Seite einmal neu laden.', false);
    await reg.update().catch(() => {});
    toast(reg.waiting || reg.installing ? 'Update gefunden – wird vorbereitet.' : 'Die App ist aktuell.', false);
  },
  'open-entry': (d) => {
    if (d.kind === 'termin') sheetEvent(d.id, d.date);
    else if (d.kind === 'praesenz') sheetPresence(d.id, d.date);
    else sheetTask(d.id, d.block);
  },
  'open-task': (d) => sheetTask(d.id, d.block),
  'toggle-block': (d) => {
    const t = M.findItem(state, d.id);
    const b = t && t.blocks.find((x) => x.id === d.block);
    if (!b) return;
    const done = !b.done;
    commit(done ? `Block abgehakt: ${b.title || t.title}` : `Block wieder offen: ${b.title || t.title}`, (s) => M.setBlockDone(M.findItem(s, d.id), d.block, done, now()));
  },
  'toggle-task': (d) => {
    const t = M.findItem(state, d.id);
    const done = t.status !== 'erledigt';
    commit(done ? `Erledigt: ${t.title}` : `Wieder offen: ${t.title}`, (s) => {
      const x = M.findItem(s, d.id);
      if (done) { x.prevStatus = x.status; x.status = 'erledigt'; } else { x.status = x.prevStatus && x.prevStatus !== 'erledigt' ? x.prevStatus : 'offen'; }
    });
  },
  'task-status': (d) => commit(`Status: ${M.STATUS[d.val]}`, (s) => { const x = M.findItem(s, d.id); if (d.val === 'erledigt') x.prevStatus = x.status; x.status = d.val; }),
  'task-prio': (d) => commit(`Priorität: ${M.PRIORITY[d.val]}`, (s) => { M.findItem(s, d.id).priority = Number(d.val); }),
  'task-submit': (d) => {
    const t = M.findItem(state, d.id);
    commit(t.submitted ? 'Einreichung zurückgenommen' : `Eingereicht: ${t.title}`, (s) => {
      const x = M.findItem(s, d.id);
      if (x.submitted) { x.submitted = null; if (x.status === 'erledigt') x.status = x.prevStatus && x.prevStatus !== 'erledigt' ? x.prevStatus : 'in_arbeit'; }
      else { x.submitted = { date: now().date }; x.prevStatus = x.status; if (x.status !== 'wartet') x.status = 'erledigt'; }
    });
  },
  'edit-task': (d) => sheetTaskForm(d.id),
  'delete-task': (d) => {
    const t = M.findItem(state, d.id);
    closeSheet();
    commit(`Gelöscht: ${t.title}`, (s) => { s.items = s.items.filter((i) => i.id !== d.id); if (t.origin) s.deletedIds = [...new Set([...(s.deletedIds || []), d.id])]; });
  },
  'new-task': (d) => sheetTaskForm(null, d.date ? { due: { date: d.date, time: null } } : {}),
  'new-event': (d) => sheetEventForm(null, { date: d.date }),
  add: (d) => sheetAdd(d.date || ui.cal.selected || now().date),
  'add-block': (d) => sheetBlockForm(d.id, null),
  'edit-block': (d) => sheetBlockForm(d.id, d.block),
  'delete-block': (d) => {
    commit('Teilaufgabe gelöscht', (s) => { const x = M.findItem(s, d.id); x.blocks = x.blocks.filter((b) => b.id !== d.block); x.edited = true; });
    sheetTask(d.id);
  },
  'schedule-block': (d) => sheetSchedule(d.id, d.block, { date: d.date, time: d.time }),
  'unschedule-block': (d) => {
    commit('Block aus dem Plan genommen', (s) => { const b = M.findItem(s, d.id).blocks.find((x) => x.id === d.block); b.date = null; b.time = null; });
    closeSheet();
  },
  'rec-plan': (d) => {
    const t = M.findItem(state, d.id);
    const b = t.blocks.find((x) => x.id === d.block);
    const cs = M.conflicts(state, d.date, d.time, b.minutes || 60, b.id);
    if (cs.length) return sheetSchedule(d.id, d.block, { date: d.date, time: d.time });
    commit(`Eingeplant: ${fmtShort(d.date)} ${d.time}`, (s) => { const x = M.findItem(s, d.id).blocks.find((y) => y.id === d.block); x.date = d.date; x.time = d.time; });
  },
  'rec-next': () => { ui.recIndex++; render(); },
  'select-day': (d) => { ui.cal.selected = d.date; ui.cal.cursor = d.date; render(); },
  'goto-day': (d) => { ui.tab = 'kalender'; ui.cal.mode = 'month'; ui.cal.selected = d.date; ui.cal.cursor = d.date; render(); window.scrollTo(0, 0); },
  'cal-prev': () => { ui.cal.cursor = ui.cal.mode === 'month' ? addMonths(ui.cal.cursor, -1) : addDays(ui.cal.cursor, -7); if (ui.cal.mode === 'week') ui.cal.selected = ui.cal.cursor; render(); },
  'cal-next': () => { ui.cal.cursor = ui.cal.mode === 'month' ? addMonths(ui.cal.cursor, 1) : addDays(ui.cal.cursor, 7); if (ui.cal.mode === 'week') ui.cal.selected = ui.cal.cursor; render(); },
  'cal-today': () => { ui.cal.cursor = ui.cal.selected = now().date; render(); },
  'cal-mode': (d) => { ui.cal.mode = d.mode; ui.cal.cursor = ui.cal.selected; render(); },
  'tasks-set': (d) => { ui.tasks[d.key] = d.val; if (d.key === 'area') { ui.tasks.module = ''; ui.tasks.category = ''; } render(); },
  'tasks-reset': () => { Object.assign(ui.tasks, { module: '', category: '', status: 'aktiv' }); render(); },
  'edit-event': (d) => sheetEventForm(d.id),
  'delete-event': (d) => {
    const ev = M.findItem(state, d.id);
    closeSheet();
    commit(`Gelöscht: ${ev.title}`, (s) => { s.items = s.items.filter((i) => i.id !== d.id); if (ev.origin) s.deletedIds = [...new Set([...(s.deletedIds || []), d.id])]; });
  },
  exception: (d) => sheetException(d.id, d.date),
  'toggle-cancel': (d) => {
    const ev = M.findItem(state, d.id);
    const cur = (ev.recur.exceptions || {})[d.date];
    commit(cur && cur.cancelled ? 'Termin findet statt' : `Entfällt am ${fmtShort(d.date)}`, (s) => {
      const x = M.findItem(s, d.id);
      x.recur.exceptions = x.recur.exceptions || {};
      const e = x.recur.exceptions[d.date] || {};
      if (e.cancelled) { delete e.cancelled; if (!Object.keys(e).length) delete x.recur.exceptions[d.date]; else x.recur.exceptions[d.date] = e; }
      else x.recur.exceptions[d.date] = { ...e, cancelled: true };
    });
  },
  'exception-remove': (d) => commit('Ausnahme entfernt', (s) => { delete M.findItem(s, d.id).recur.exceptions[d.date]; }),
  'import-file': () => { ui.fileMode = 'import'; pickFile(); },
  restore: () => { ui.fileMode = 'restore'; pickFile(); },
  'import-paste': () => sheetPaste(),
  'confirm-import': () => {
    const file = ui.pendingImport;
    if (!file) return;
    const before = structuredClone(state);
    const { state: next, counts } = applyImport(state, file);
    state = next;
    undoStack.push({ label: 'Import', state: before });
    save(state);
    requestPersistence().then((p) => { ui.persisted = p; });
    ui.pendingImport = null;
    closeSheet();
    ui.tab = 'heute';
    render();
    toast(`Import: ${counts.add} neu, ${counts.update} aktualisiert, ${counts.same + counts.keep} unverändert/behalten`, true);
  },
  'confirm-restore': () => {
    const obj = ui.pendingImport;
    const before = structuredClone(state);
    state = restoreBackup(obj);
    undoStack.push({ label: 'Wiederherstellung', state: before });
    save(state);
    ui.pendingImport = null;
    closeSheet();
    render();
    toast(`Backup wiederhergestellt (${state.items.length} Einträge)`, true);
  },
  backup: async () => {
    const n = now();
    state.meta.lastBackup = `${n.date}T${fromMin(n.min)}`;
    const text = JSON.stringify(makeBackup(state), null, 1);
    const ok = await shareOrDownload(`studiplaner-backup_${stampName()}.json`, text, 'application/json');
    if (ok) { save(state); render(); toast('Backup erstellt. Datei an einem sicheren Ort ablegen (z. B. Dateien/iCloud/Drive).', false); }
  },
  ics: async () => {
    const { text, count } = buildICS(state);
    const ok = await shareOrDownload(`studiplaner_${stampName()}.ics`, text, 'text/calendar');
    if (ok) toast(`${count} Kalendereinträge exportiert.`, false);
  },
  theme: (d) => commit('', (s) => { s.settings.theme = d.val; }, { undo: false }),
  'reset-all': () => sheetConfirm('Alle Daten löschen?', 'Löscht alle Aufgaben, Termine und Einstellungen <b>in diesem Browser</b>. Erstelle vorher ein Backup. Direkt danach per „Rückgängig“ umkehrbar.', 'confirm-reset', 'Alles löschen', true),
  'confirm-reset': () => { closeSheet(); commit('Alle Daten gelöscht', (s) => { const d = defaultState(); s.items = d.items; s.deletedIds = []; s.meta = d.meta; }); },
};
function closeSheetIfOpen() { if (ui.sheet) closeSheet(); }

// ---------- Formulare ----------
const forms = {
  task: (f, fd) => {
    const id = f.dataset.id;
    const title = String(fd.get('title')).trim();
    if (!title) return;
    const dueDate = fd.get('dueDate'), dueTime = fd.get('dueTime');
    const open = fd.get('dueOpen') === 'on';
    const due = isDate(dueDate) ? { date: dueDate, time: isTime(dueTime) ? dueTime : null, tentative: fd.get('dueTentative') === 'on', note: String(fd.get('dueNote') || '').trim() }
      : open ? { date: null, open: true, note: String(fd.get('dueNote') || '').trim() } : null;
    const data = {
      area: fd.get('area'), title, module: String(fd.get('module') || '').trim(), category: fd.get('category'), due,
      priority: Number(fd.get('priority')) || 2, notBefore: isDate(fd.get('notBefore')) ? fd.get('notBefore') : null,
      submittable: fd.get('submittable') === 'on', notes: String(fd.get('notes') || ''),
    };
    if (id) {
      commit('Aufgabe gespeichert', (s) => { Object.assign(M.findItem(s, id), data, { edited: true }); });
      sheetTask(id);
    } else {
      const n = Math.max(0, Math.min(20, Number(fd.get('nBlocks')) || 0));
      const min = Number(fd.get('blockMin')) || state.settings.blockMinutes;
      const t = M.newTask({ ...data, edited: true, blocks: Array.from({ length: n }, (_, i) => M.newBlock({ title: n === 1 ? title : `${title} – Block ${i + 1}`, minutes: min })) });
      commit(`Angelegt: ${title}`, (s) => { s.items.push(t); });
      sheetTask(t.id);
    }
  },
  block: (f, fd) => {
    const { id, block } = f.dataset;
    const data = { title: String(fd.get('title')).trim(), minutes: Number(fd.get('minutes')) || 60, notes: String(fd.get('notes') || ''), repeat: fd.get('repeat') === 'on', notBefore: isDate(fd.get('notBefore')) ? fd.get('notBefore') : null };
    commit(block ? 'Teilaufgabe gespeichert' : 'Teilaufgabe angelegt', (s) => {
      const t = M.findItem(s, id);
      if (block) Object.assign(t.blocks.find((b) => b.id === block), data);
      else t.blocks.push(M.newBlock(data));
      t.edited = true;
    });
    sheetTask(id);
  },
  schedule: (f, fd) => {
    const { id, block } = f.dataset;
    updateScheduleCheck();
    const date = fd.get('date'), time = isTime(fd.get('time')) ? fd.get('time') : null, minutes = Number(fd.get('minutes')) || 60;
    if (!isDate(date)) return;
    const btn = $('#btn-sched');
    // Erst nach sichtbarem Hinweis einplanen: Bei Überschneidung muss „Trotzdem einplanen“ bestätigt werden.
    if (f.elements.force.value === '1' && !btn.dataset.confirmed) { btn.dataset.confirmed = '1'; btn.classList.add('warn'); toast('Überschneidung – zum Bestätigen erneut tippen.', false); return; }
    const t = M.findItem(state, id);
    const b = t.blocks.find((x) => x.id === block);
    const moved = !!b.date;
    commit(`${moved ? 'Verschoben' : 'Eingeplant'}: ${fmtShort(date)}${time ? ' ' + time : ' (ohne Uhrzeit)'}`, (s) => {
      const x = M.findItem(s, id).blocks.find((y) => y.id === block);
      x.date = date; x.time = time; x.minutes = minutes;
    });
    closeSheet();
  },
  event: (f, fd) => {
    const id = f.dataset.id;
    const start = isTime(fd.get('start')) ? fd.get('start') : null;
    const end = isTime(fd.get('end')) ? fd.get('end') : null;
    const date = fd.get('date');
    if (!isDate(date)) return;
    const recur = fd.get('recur') === 'weekly' ? { freq: 'weekly', until: isDate(fd.get('until')) ? fd.get('until') : null, exceptions: {} } : null;
    const data = {
      area: fd.get('area'), title: String(fd.get('title')).trim(), module: String(fd.get('module') || '').trim(), category: fd.get('category'),
      date, endDate: isDate(fd.get('endDate')) && fd.get('endDate') > date ? fd.get('endDate') : null, start, end: start ? end : null,
      eventStatus: fd.get('eventStatus'), location: String(fd.get('location') || '').trim(), notes: String(fd.get('notes') || ''), blocksDay: fd.get('blocksDay') === 'on',
    };
    if (id) {
      commit('Termin gespeichert', (s) => {
        const x = M.findItem(s, id);
        const keepEx = x.recur && recur ? x.recur.exceptions : {};
        Object.assign(x, data, { recur: recur ? { ...recur, exceptions: keepEx || {} } : null, edited: true });
      });
      sheetEvent(id, date);
    } else {
      const ev = M.newEvent({ ...data, recur, edited: true });
      commit(`Termin angelegt: ${data.title}`, (s) => { s.items.push(ev); });
      ui.cal.selected = date;
      closeSheet();
    }
  },
  exception: (f, fd) => {
    const { id, date } = f.dataset;
    const ev = M.findItem(state, id);
    const ex = {};
    const title = String(fd.get('title') || '').trim();
    if (title) ex.title = title;
    if (isTime(fd.get('start')) && fd.get('start') !== ev.start) ex.start = fd.get('start');
    if (isTime(fd.get('end')) && fd.get('end') !== ev.end) ex.end = fd.get('end');
    if (fd.get('eventStatus') !== ev.eventStatus) ex.eventStatus = fd.get('eventStatus');
    if (fd.get('cancelled') === 'on') ex.cancelled = true;
    const note = String(fd.get('note') || '').trim();
    if (note) ex.note = note;
    commit(`Ausnahme am ${fmtShort(date)} gespeichert`, (s) => {
      const x = M.findItem(s, id);
      x.recur.exceptions = x.recur.exceptions || {};
      if (Object.keys(ex).length) x.recur.exceptions[date] = ex; else delete x.recur.exceptions[date];
    });
    sheetEvent(id, date);
  },
  presence: (f, fd) => {
    const id = f.dataset.id;
    commit('Anwesenheit angepasst', (s) => {
      s.settings.weg = Math.max(0, Number(fd.get('weg')) || 0);
      s.settings.pause = Math.max(0, Number(fd.get('pause')) || 0);
      const r = M.findItem(s, id);
      if (isDate(fd.get('until')) && fd.get('until') !== r.until) { r.until = fd.get('until'); r.edited = true; }
      if (fd.get('eventStatus') !== r.eventStatus) { r.eventStatus = fd.get('eventStatus'); r.edited = true; }
    });
  },
  paste: (f, fd) => { handleFileText(String(fd.get('text') || '')); },
};

// ---------- Ereignisse ----------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.act];
  if (fn) { e.preventDefault(); fn({ ...el.dataset }); }
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  forms[f.dataset.form](f, new FormData(f));
});
document.addEventListener('input', (e) => {
  const f = e.target.closest('form[data-live="schedule"]');
  if (f) { updateScheduleCheck(); const b = $('#btn-sched'); if (b) { delete b.dataset.confirmed; b.classList.remove('warn'); } }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  const kind = el.dataset && el.dataset.change;
  if (!kind) return;
  if (kind === 'tasks-set') actions['tasks-set']({ key: el.dataset.key, val: el.value });
  if (kind === 'setting') {
    const k = el.dataset.key;
    const v = el.type === 'number' ? Math.max(0, Number(el.value) || 0) : el.value;
    if (el.type === 'time' && !isTime(v)) return;
    commit('', (s) => { s.settings[k] = v; }, { undo: false });
    toast('Einstellung gespeichert', false);
  }
  if (kind === 'area-cats' || kind === 'area-cats-ev') {
    const cats = kind === 'area-cats' ? M.CATEGORIES[el.value] : [...new Set([...M.EVENT_EXTRA_CATEGORIES, ...M.CATEGORIES[el.value]])];
    $('#sel-cat').innerHTML = options(cats, cats[0]);
  }
});
$('#file-input').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const text = await file.text();
  await handleFileText(text);
});
$('#sheet-backdrop').addEventListener('click', () => closeSheet());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.sheet) closeSheet(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') render(); });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme());
onExternalChange((s) => { state = s; render(); });

// ---------- Offline / Updates ----------
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) { ui.updateReg = reg; render(); }
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw && nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) { ui.updateReg = reg; render(); }
      });
    });
  }).catch((err) => console.warn('Service Worker nicht registriert', err));
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (ui.applyingUpdate) location.reload(); });
}
if (navigator.storage && navigator.storage.persisted) navigator.storage.persisted().then((p) => { ui.persisted = p || null; });

// Für automatisierte Tests im Browser.
window.__studiplaner = { get state() { return state; }, ui, render, version: APP_VERSION };

render();
