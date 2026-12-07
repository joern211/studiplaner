// Allgemeine Logiktests ohne persönliche Daten. Aufruf: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { weekday, addMonths, berlinToUTC, nowBerlin, diffDays } from '../app/js/dates.js';
import * as M from '../app/js/model.js';
import { recommendations, findSlot, sortByUrgency } from '../app/js/plan.js';
import { defaultState, inspectFile, previewImport, applyImport, makeBackup, restoreBackup } from '../app/js/importer.js';
import { buildICS } from '../app/js/ics.js';

const NOW = { date: '2026-12-07', min: 9 * 60 };

function sampleFile() {
  return {
    format: 'studiplaner-import', version: 1, source: 'test', items: [
      { id: 'a', type: 'task', area: 'studium', module: 'Physik', category: 'Übungsabgabe', title: 'Blatt 1', notes: '', status: 'offen', priority: 2,
        due: { date: '2026-12-10', time: '10:00' }, notBefore: null, submittable: true, submitted: null, unclear: null,
        blocks: [{ id: 'a1', title: 'Teil 1', minutes: 60, date: null, time: null, done: false }, { id: 'a2', title: 'Teil 2', minutes: 60, date: null, time: null, done: false }] },
      { id: 'b', type: 'task', area: 'ausbildung', module: 'Mess', category: 'LabVIEW', title: 'Wartet', status: 'wartet', priority: 2, due: { date: '2026-12-08' },
        blocks: [{ id: 'b1', title: 'x', minutes: 60, done: false }] },
      { id: 'e', type: 'event', area: 'studium', module: 'Physik', category: 'Vorlesung', title: 'Vorlesung', date: '2026-10-05', start: '10:00', end: '12:00',
        eventStatus: 'fest', recur: { freq: 'weekly', until: '2027-01-25', exceptions: { '2026-12-14': { cancelled: true }, '2026-12-21': { title: 'Sondertermin', start: '13:00', end: '14:00' } } } },
    ],
  };
}
const imported = () => applyImport(defaultState(), sampleFile()).state;

test('Datum: Wochenbeginn Montag, Monatswechsel, Berlin-Zeit', () => {
  assert.equal(weekday('2026-12-07'), 1);
  assert.equal(weekday('2026-12-13'), 7);
  assert.equal(addMonths('2026-12-15', 1), '2027-01-01');
  assert.equal(new Date(berlinToUTC('2027-01-25', 23 * 60 + 59)).toISOString(), '2027-01-25T22:59:00.000Z');
  assert.equal(new Date(berlinToUTC('2026-07-01', 12 * 60)).toISOString(), '2026-07-01T10:00:00.000Z');
  assert.deepEqual(nowBerlin(new Date('2026-12-31T23:30:00Z')), { date: '2027-01-01', min: 30 });
  assert.equal(diffDays('2026-12-30', '2027-01-02'), 3);
});

test('Serie mit Enddatum und einzeln änderbaren Ausnahmen', () => {
  const ev = imported().items.find((i) => i.id === 'e');
  assert.ok(M.occurrenceOn(ev, '2026-12-07'));
  assert.equal(M.occurrenceOn(ev, '2026-12-08'), null);
  assert.equal(M.occurrenceOn(ev, '2026-12-14').cancelled, true);
  const o = M.occurrenceOn(ev, '2026-12-21');
  assert.equal(o.title, 'Sondertermin');
  assert.equal(o.start, '13:00');
  assert.equal(M.occurrenceOn(ev, '2027-02-01'), null);
});

test('Anwesenheitsfenster in Uni-Lücken mit Weg und Pause', () => {
  const s = imported();
  s.items.push({ id: 'p', type: 'presence', area: 'ausbildung', title: 'Betrieb', from: '2026-12-01', until: '2026-12-31', weekdays: [1, 2, 3, 4, 5],
    start: '07:00', end: '17:00', fullDays: [4], noneBeforeIfUniStartsBy: '08:30', eventStatus: 'fest' });
  const settings = { ...M.DEFAULT_SETTINGS, weg: 15, pause: 30, minWindow: 60 };
  const mo = M.presenceOn(s.items.find((i) => i.id === 'p'), '2026-12-07', s, settings);
  // Uni 10:00–12:00 → 07:00–09:45 und 12:45–17:00
  assert.deepEqual(mo.windows, [{ start: 7 * 60, end: 9 * 60 + 45 }, { start: 12 * 60 + 45, end: 17 * 60 }]);
  const mo14 = M.presenceOn(s.items.find((i) => i.id === 'p'), '2026-12-14', s, settings); // Vorlesung entfällt
  assert.deepEqual(mo14.windows, [{ start: 7 * 60, end: 17 * 60 }]);
  const doFull = M.presenceOn(s.items.find((i) => i.id === 'p'), '2026-12-10', s, settings);
  assert.equal(doFull.full, true);
  assert.equal(M.presenceOn(s.items.find((i) => i.id === 'p'), '2026-12-12', s, settings), null);
});

test('Einträge ohne Uhrzeit bilden eine eigene Gruppe', () => {
  const s = imported();
  s.items[0].blocks[0].date = '2026-12-09';
  s.items[0].blocks[1].date = '2026-12-09';
  s.items[0].blocks[1].time = '18:00';
  const d = M.dayEntries(s, '2026-12-09');
  assert.equal(d.untimed.length, 1);
  assert.equal(d.timed.length, 1);
  assert.equal(d.timed[0].start, '18:00');
});

test('Überschneidungen beim Einplanen werden erkannt', () => {
  const s = imported();
  assert.equal(M.conflicts(s, '2026-12-07', '11:00', 60).length, 1);
  assert.equal(M.conflicts(s, '2026-12-07', '12:00', 60).length, 0);
  assert.equal(M.conflicts(s, '2026-12-14', '11:00', 60).length, 0, 'entfallener Termin zählt nicht');
});

test('Empfehlung: keine erledigten oder wartenden Aufgaben, freie Lücke', () => {
  const s = imported();
  const recs = recommendations(s, NOW, s.settings);
  assert.ok(recs.length >= 1);
  assert.ok(recs.every((r) => r.task.status !== 'wartet' && r.task.status !== 'erledigt'));
  assert.equal(recs[0].task.id, 'a');
  assert.ok(recs[0].reasons.some((x) => x.includes('Frist')));
  // Vorlesung 10–12 (+Puffer) → erste freie Stunde nach 09:05 ist 12:10
  const slot = findSlot(s, NOW, 60, s.settings);
  assert.equal(slot.date, '2026-12-07');
  assert.equal(M.conflicts(s, slot.date, slot.start, 60).length, 0);
  s.items[0].status = 'erledigt';
  assert.ok(recommendations(s, NOW, s.settings).every((r) => r.task.id !== 'a'));
});

test('Verschieben eines Blocks lässt die Frist unberührt; Abhaken getrennt von Einreichen', () => {
  const s = imported();
  const t = s.items[0];
  const before = JSON.stringify(t.due);
  t.blocks[0].date = '2026-12-12'; t.blocks[0].time = '09:00';
  assert.equal(JSON.stringify(t.due), before);
  M.setBlockDone(t, 'a1', true, NOW);
  assert.equal(t.blocks[0].done, true);
  assert.equal(t.submitted, null, 'abgehakter Block ist keine Einreichung');
  assert.equal(t.status, 'in_arbeit');
});

test('Wiederholbarer Block erzeugt nach dem Abhaken einen neuen', () => {
  const t = M.newTask({ blocks: [M.newBlock({ id: 'r', title: 'Üben', repeat: true })] });
  M.setBlockDone(t, 'r', true, NOW);
  assert.equal(t.blocks.length, 2);
  assert.equal(t.blocks[1].done, false);
});

test('Import: Vorschau, keine Duplikate, Status und eigene Änderungen bleiben', () => {
  const file = sampleFile();
  assert.deepEqual(inspectFile(file).errors, []);
  let s = applyImport(defaultState(), file).state;
  assert.equal(s.items.length, 3);
  // abhaken, einplanen, Status ändern
  M.setBlockDone(s.items[0], 'a1', true, NOW);
  s.items[0].blocks[1].date = '2026-12-09';
  s.items[0].status = 'erledigt';
  // gleiche Datei erneut
  const p = previewImport(s, file);
  assert.equal(p.add.length, 0);
  assert.equal(p.same.length, 3);
  // geänderte Quelle
  const f2 = sampleFile();
  f2.items[0].title = 'Blatt 1 (neu)';
  f2.items[0].blocks.push({ id: 'a3', title: 'Teil 3', minutes: 30, done: false });
  s = applyImport(s, f2).state;
  const t = s.items.find((i) => i.id === 'a');
  assert.equal(s.items.length, 3);
  assert.equal(t.title, 'Blatt 1 (neu)');
  assert.equal(t.status, 'erledigt');
  assert.equal(t.blocks.find((b) => b.id === 'a1').done, true);
  assert.equal(t.blocks.find((b) => b.id === 'a2').date, '2026-12-09');
  assert.equal(t.blocks.length, 3);
  // eigene Bearbeitung bleibt erhalten
  t.title = 'Mein Titel'; t.edited = true;
  const f3 = sampleFile(); f3.items[0].title = 'Quelle neu';
  s = applyImport(s, f3).state;
  assert.equal(s.items.find((i) => i.id === 'a').title, 'Mein Titel');
  // gelöschte Einträge werden nicht wieder angelegt
  s.items = s.items.filter((i) => i.id !== 'b');
  s.deletedIds.push('b');
  assert.equal(previewImport(s, sampleFile()).deleted.length, 1);
  s = applyImport(s, sampleFile()).state;
  assert.equal(s.items.filter((i) => i.id === 'b').length, 0);
});

test('Backup-Rundlauf', () => {
  const s = imported();
  s.items[0].blocks[0].done = true;
  const text = JSON.stringify(makeBackup(s));
  const back = JSON.parse(text);
  assert.equal(inspectFile(back).kind, 'backup');
  assert.deepEqual(restoreBackup(back), s);
});

test('ICS-Export: Serien mit Ausnahmen, unverplante Blöcke ausgelassen', () => {
  const s = imported();
  s.items[0].blocks[0].date = '2026-12-09';
  s.items[0].blocks[0].time = '18:00';
  const { text } = buildICS(s, Date.UTC(2026, 11, 7));
  assert.match(text, /BEGIN:VCALENDAR/);
  assert.match(text, /RRULE:FREQ=WEEKLY;UNTIL=20270125T225900Z/);
  assert.match(text, /EXDATE;TZID=Europe\/Berlin:20261214T100000/);
  assert.match(text, /RECURRENCE-ID;TZID=Europe\/Berlin:20261221T100000/);
  assert.match(text, /SUMMARY:Frist: Blatt 1/);
  assert.match(text, /SUMMARY:Block: Teil 1/);
  assert.doesNotMatch(text, /Block: Teil 2/);
  assert.ok(text.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75));
});

test('Sortierung nach Dringlichkeit', () => {
  const s = imported();
  const list = sortByUrgency(M.tasks(s), NOW);
  assert.equal(list[0].id, 'a');
  assert.equal(list[list.length - 1].status, 'wartet');
});
