// Prüft, dass das öffentlich ausgelieferte App-Paket (app/) keine persönlichen Daten enthält.
// Suchbegriffe stehen privat in privat/sperrliste.txt (eine Zeile je Begriff) – diese Datei
// selbst wird nie ausgeliefert. Zusätzlich: keine JSON-/Office-/PDF-Dateien im Paket.
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname, relative } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'app');
const listFile = join(ROOT, 'privat', 'sperrliste.txt');
const terms = existsSync(listFile) ? readFileSync(listFile, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#')) : [];
const forbiddenExt = ['.json', '.xlsx', '.pdf', '.m', '.slx', '.webp', '.csv', '.ics'];

const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); } })(APP);

let problems = 0;
for (const f of files) {
  const rel = relative(ROOT, f);
  if (forbiddenExt.includes(extname(f).toLowerCase())) { console.log(`✗ Datei gehört nicht ins öffentliche Paket: ${rel}`); problems++; continue; }
  if (['.png'].includes(extname(f))) continue;
  const text = readFileSync(f, 'utf8').toLowerCase();
  for (const t of terms) if (text.includes(t.toLowerCase())) { console.log(`✗ ${rel} enthält gesperrten Begriff „${t}“`); problems++; }
}
console.log(problems ? `\n${problems} Problem(e) gefunden.` : `✓ ${files.length} Dateien in app/ geprüft – keine persönlichen Daten gefunden (${terms.length} Suchbegriffe).`);
process.exit(problems ? 1 : 0);
