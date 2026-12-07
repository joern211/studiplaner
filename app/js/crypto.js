// Passwortgeschützte Backups: AES-GCM 256, Schlüssel per PBKDF2-SHA-256 aus dem Passwort.
// Läuft komplett im Browser (WebCrypto); das Passwort wird nirgends gespeichert.
const ITER = 310000;
const enc = new TextEncoder();
const dec = new TextDecoder();
function b64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const cryptoAvailable = () => !!(globalThis.crypto && crypto.subtle);

async function deriveKey(password, salt, iter) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptJSON(obj, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITER);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return { format: 'studiplaner-backup-enc', version: 1, app: 'StudiPlaner', exported: new Date().toISOString(), kdf: 'PBKDF2-SHA256', iter: ITER, cipher: 'AES-GCM', salt: b64(salt), iv: b64(iv), data: b64(data) };
}

/** Entschlüsselt; wirft bei falschem Passwort oder manipulierter Datei. */
export async function decryptJSON(file, password) {
  const iter = Math.min(5e6, Math.max(100000, Number(file.iter) || ITER));
  const key = await deriveKey(password, unb64(file.salt), iter);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, key, unb64(file.data));
  return JSON.parse(dec.decode(plain));
}
