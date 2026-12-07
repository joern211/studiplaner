// Kleiner statischer Server für den lokalen Start: liefert NUR den Ordner app/ aus.
// Aufruf: node tools/serve.js [port]        → http://localhost:8080
// Mit --lan auch im WLAN erreichbar (z. B. zum Testen am Handy; ohne HTTPS kein Offline-Modus).
// Mit --privat zusätzlich /__privat/startdaten.json (nur für automatisierte lokale Tests).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize, extname } from 'node:path';
import { networkInterfaces } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'app');
const args = process.argv.slice(2);
const port = Number(args.find((a) => /^\d+$/.test(a))) || Number(process.env.PORT) || 8080;
const lan = args.includes('--lan');
const privat = args.includes('--privat');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ics': 'text/calendar',
};

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (privat && path === '/__privat/startdaten.json') {
      const data = await readFile(join(ROOT, 'privat', 'studiplaner-startdaten.json'));
      res.writeHead(200, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' });
      return res.end(data);
    }
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(APP, path));
    if (!file.startsWith(APP)) { res.writeHead(403); return res.end(); }
    await stat(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Nicht gefunden');
  }
}).listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`StudiPlaner läuft: http://localhost:${port}/`);
  if (lan) for (const list of Object.values(networkInterfaces())) for (const n of list) if (n.family === 'IPv4' && !n.internal) console.log(`Im WLAN:            http://${n.address}:${port}/`);
});
