// Tests für Version 1.1: Sicherheit (Eingangsprüfung), Erinnerungen, Kalender-Alarme,
// Funktionsschalter, Countdown/Statistik/Suche, verschlüsselte Backups. Ohne persönliche Daten.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../app/js/model.js';
import { defaultState, applyImport, prepareImport, normalizeState, hashItem, makeBackup, inspectFile } from '../app/js/importer.js';
import { sanitizeItem } from '../app/js/sanitize.js';
import { allReminders, dueReminders, alarmOffsets, shiftKey } from '../app/js/reminders.js';
import { examCountdown, weekStats, search, nextTitle } from '../app/js/insights.js';
import { buildICS } from '../app/js/ics.js';
import { findSlot } from '../app/js/plan.js';
import { encryptJSON, decryptJSON } from '../app/js/crypto.js';

const task = (p) => ({ id: 't1', type: 'task', area: 'studium', module: 'Physik', category: 'Übungsabgabe', title: 'Blatt 3', notes: '', status: 'offen', priority: 2,
  due: { date: '2026-12-15', time: '10:00' }, notBefore: null, submittable: true, submitted: null, unclear: null,
  blocks: [{ id: 'b1', title: 'Teil 1', minutes: 60, date: '2026-12-09', time: '14:00', done: false }], ...p });
const withItems = (items, settings = {}) => {
  const s = defaultState();
  s.items = items;
  Object.assign(s.settings, settings);
  return s;
};

test('Eingangsprüfung: gültige Daten bleiben unverändert (gleicher Hash)', () => {
  const t = task();
  assert.equal(hashItem(sanitizeItem(t)), hashItem(t));
  const ev = { id: 'e1', type: 'event', area: 'studium', title: 'VL', date: '2026-10-05', start: '10:00', end: '12:00', eventStatus: 'fest', endDate: null,
    recur: { freq: 'weekly', until: '2027-01-25', exceptions: { '2026-12-14': { cancelled: true, note: 'frei' } } } };
  assert.equal(hashItem(sanitizeItem(ev)), hashItem(ev));
});

test('Eingangsprüfung: Schadcode und ungültige Werte werden entfernt', () => {
  const evil = {
    format: 'studiplaner-import', source: 'x', created: '<img src=x onerror=alert(1)>',
    items: [
      task({ area: 'studium" onmouseover="x', status: '"><script>', due: { date: '2026-12-15"><img>', time: '<b>' }, priority: 99,
        blocks: [{ id: 'b1', time: '10:00"><svg onload=x>' }, { id: 'bad id!' }] }),
      { id: 'e1', type: 'event', date: '2026-12-09', start: '<script>', recur: { freq: 'weekly', exceptions: { __proto__: { cancelled: true }, constructor: {}, '2026-12-16': { eventStatus: 'hack' } } } },
      { id: '../etc/passwd', type: 'task', title: 'böse' },
      { id: 'p1', type: 'presence', title: 'ohne Zeitraum' },
    ],
  };
  const f = prepareImport(evil);
  assert.deepEqual(f.items.map((i) => i.id), ['t1', 'e1']);
  const [t, e] = f.items;
  assert.equal(t.area, 'studium');
  assert.equal(t.status, 'offen');
  assert.deepEqual(t.due, { date: null, time: null });
  assert.equal(t.priority, 3);
  assert.equal(t.blocks.length, 1);
  assert.equal(t.blocks[0].time, null);
  assert.equal(e.start, null);
  assert.deepEqual(Object.keys(e.recur.exceptions), ['2026-12-16']);
  assert.equal(e.recur.exceptions['2026-12-16'].eventStatus, null);
  assert.equal(f.skipped.length, 2);
  assert.equal(Object.getPrototypeOf(e.recur.exceptions), Object.prototype);
});

test('Gespeicherter Stand wird beim Laden bereinigt; Einstellungen behalten Standardwerte', () => {
  const s = normalizeState({ items: [task(), { id: 'x', type: 'unbekannt' }], settings: { remindHours: '5', theme: 'neon', features: { stats: false, 'bad key!': true } }, meta: { lastBackup: '<b>' } });
  assert.equal(s.items.length, 1);
  assert.equal(s.settings.remindHours, 5);
  assert.equal(s.settings.theme, 'auto');
  assert.deepEqual(s.settings.remindDays, [7, 3, 1, 0]);
  assert.equal(M.feature(s, 'stats'), false);
  assert.equal(M.feature(s, 'search'), true);
  assert.equal(s.meta.lastBackup, null);
});

test('Erinnerungen: Tage vorher, Stunden vorher, Blöcke, eigene Tage, aus', () => {
  const s = withItems([task()], { remindDays: [7, 1, 0], remindTime: '08:00', remindHours: 2, remindBlocks: 15 });
  const r = allReminders(s, { date: '2026-12-07', min: 0 });
  const at = r.map((x) => x.at);
  assert.ok(at.includes('2026-12-08 08:00'), '7 Tage vorher');
  assert.ok(at.includes('2026-12-14 08:00'), '1 Tag vorher');
  assert.ok(at.includes('2026-12-15 08:00'), 'am Tag');
  assert.ok(at.includes('2026-12-15 08:00') && at.includes(shiftKey('2026-12-15', '10:00', -120)), '2 h vorher');
  assert.ok(at.includes('2026-12-09 13:45'), 'Block 15 min vorher');
  const custom = allReminders(withItems([task({ remindDays: [3] })], { remindHours: 0 }), { date: '2026-12-07', min: 0 });
  assert.deepEqual(custom.map((x) => x.at), ['2026-12-12 08:00']);
  const off = allReminders(withItems([task({ remindDays: [] })], { remindBlocks: 15 }), { date: '2026-12-07', min: 0 });
  assert.equal(off.length, 0);
  const done = allReminders(withItems([task({ status: 'erledigt' })]), { date: '2026-12-07', min: 0 });
  assert.equal(done.length, 0);
  const featureOff = withItems([task()]);
  featureOff.settings.features = { reminders: false };
  assert.equal(allReminders(featureOff, { date: '2026-12-07', min: 0 }).length, 0);
});

test('Fällige Erinnerungen: nur die jüngste je Frist, aktuelle Restzeit, ausblendbar', () => {
  const s = withItems([task()], { remindDays: [7, 3, 1], remindHours: 0 });
  const now = { date: '2026-12-13', min: 9 * 60 };
  let due = dueReminders(s, now);
  assert.equal(due.length, 1);
  assert.equal(due[0].key, 'd|t1|3|2026-12-15');
  assert.match(due[0].title, /übermorgen/);
  s.meta.reminders.dismissed[due[0].key] = '2026-12-13T09:00';
  due = dueReminders(s, now);
  assert.equal(due.length, 0);
  // nach Ablauf der Frist keine Erinnerung mehr (dafür gibt es „Überfällig“)
  assert.equal(dueReminders(withItems([task()]), { date: '2026-12-16', min: 0 }).length, 0);
});

test('Kalender-Export: Fristen mit Alarmen, Auswahl der Inhalte', () => {
  const s = withItems([task()], { remindDays: [1, 0], remindTime: '08:00', remindHours: 2, remindBlocks: 10 });
  assert.deepEqual(alarmOffsets(s.items[0], s.settings).sort((a, b) => a - b), [-1560, -120]);
  const all = buildICS(s, Date.UTC(2026, 11, 7)).text;
  assert.match(all, /TRIGGER:-PT1560M/);
  assert.match(all, /TRIGGER:-PT120M/);
  assert.match(all, /TRIGGER:-PT10M/); // Block
  const onlyDeadlines = buildICS(s, Date.UTC(2026, 11, 7), { blocks: false, alarms: false });
  assert.equal(onlyDeadlines.count, 1);
  assert.doesNotMatch(onlyDeadlines.text, /VALARM/);
  // ganztägige Frist: Alarm relativ zu 00:00 (am Tag um 08:00 = +480 min)
  const allDay = withItems([task({ due: { date: '2026-12-15', time: null } })], { remindDays: [0], remindHours: 0 });
  assert.deepEqual(alarmOffsets(allDay.items[0], allDay.settings), [480]);
  assert.match(buildICS(allDay, 0).text, /TRIGGER:PT480M/);
});

test('Funktionsschalter: Anwesenheit aus blendet Fenster aus; Lerntage begrenzen Vorschläge', () => {
  const rule = { id: 'p', type: 'presence', area: 'ausbildung', title: 'Betrieb', from: '2026-12-07', until: '2026-12-18', weekdays: [1, 2, 3, 4, 5], start: '07:00', end: '17:00', fullDays: [], eventStatus: 'fest' };
  const s = withItems([rule]);
  assert.ok(M.dayEntries(s, '2026-12-07').all.some((e) => e.kind === 'praesenz'));
  s.settings.features = { presence: false };
  assert.ok(!M.dayEntries(s, '2026-12-07').all.some((e) => e.kind === 'praesenz'));
  const slot = findSlot(withItems([]), { date: '2026-12-12', min: 8 * 60 }, 60, { ...M.DEFAULT_SETTINGS, studyDays: [1, 2, 3, 4, 5] });
  assert.equal(slot.date, '2026-12-14'); // Sa/So übersprungen
});

test('Countdown, Wochenfortschritt, Suche, Titel der Folgeaufgabe', () => {
  const exam = task({ id: 'k', title: 'Klausur Physik', category: 'Klausur', due: { date: '2027-02-04', time: '09:00' }, blocks: [] });
  const done = task({ id: 'd', blocks: [{ id: 'x1', minutes: 90, done: true, doneAt: '2026-12-07 10:00' }, { id: 'x2', minutes: 60, done: true, doneAt: '2026-12-06 10:00' }] });
  const s = withItems([exam, done]);
  const cd = examCountdown(s, '2026-12-07');
  assert.equal(cd.length, 1);
  assert.equal(cd[0].days, 59);
  const st = weekStats(s, '2026-12-08');
  assert.equal(st.count, 1); // 06.12. gehört zur Vorwoche
  assert.equal(st.minutes, 90);
  assert.equal(st.streak, 2); // 07.12. erledigt, 06.12. auch → 2 Tage (heute 08.12. noch offen)
  assert.deepEqual(search(s, 'klausur phys', '2026-12-07').map((r) => r.id), ['k']);
  assert.equal(search(s, 'k', '2026-12-07').length, 0);
  assert.equal(nextTitle('Übung 8'), 'Übung 9');
  assert.equal(nextTitle('Blatt 10 (Teil A)'), 'Blatt 11 (Teil A)');
  assert.equal(nextTitle('Protokoll'), 'Protokoll (Kopie)');
});

test('Verschlüsseltes Backup: Rundlauf, falsches Passwort scheitert, kein Klartext', async () => {
  const s = withItems([task({ title: 'Geheimes Thema' })]);
  const enc = await encryptJSON(makeBackup(s), 'richtig-123');
  assert.equal(inspectFile(enc).kind, 'encrypted');
  assert.ok(!JSON.stringify(enc).includes('Geheimes'));
  await assert.rejects(() => decryptJSON(enc, 'falsch-123'));
  const back = await decryptJSON(enc, 'richtig-123');
  assert.equal(inspectFile(back).kind, 'backup');
  assert.equal(back.state.items[0].title, 'Geheimes Thema');
});

test('Import erhält eigene Erinnerungseinstellung einer Aufgabe', () => {
  const file = { format: 'studiplaner-import', source: 's', items: [task()] };
  let s = applyImport(defaultState(), prepareImport(file)).state;
  s.items[0].remindDays = [2];
  const changed = { ...file, items: [task({ notes: 'neu' })] };
  s = applyImport(s, prepareImport(changed)).state;
  assert.deepEqual(s.items[0].remindDays, [2]);
  assert.equal(s.items[0].notes, 'neu');
});
