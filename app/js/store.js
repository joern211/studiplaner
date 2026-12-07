// Lokale dauerhafte Speicherung im Browser (kein Konto, keine Cloud).
import { defaultState, normalizeState } from './importer.js';

const KEY = 'studiplaner.data.v1';
let memoryFallback = null;

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    return normalizeState(JSON.parse(raw));
  } catch (e) {
    console.warn('Laden fehlgeschlagen', e);
    return memoryFallback ? normalizeState(memoryFallback) : defaultState();
  }
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    memoryFallback = structuredClone(state);
    console.warn('Speichern fehlgeschlagen', e);
    return false;
  }
}

/** Bittet den Browser, die Daten nicht automatisch zu löschen. */
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (e) { /* nicht unterstützt */ }
  return false;
}

export function onExternalChange(cb) {
  window.addEventListener('storage', (e) => { if (e.key === KEY) cb(load()); });
}
