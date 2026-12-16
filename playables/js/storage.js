/* ===== storage.js — Playables 雲端存檔（本機為記憶體 fallback）===== */
import { normalizeProgress } from './core/progress.js';
import { loadSaveData, queueSaveData, flushSaveData } from './playables.js';

export const DEFAULT_SETTINGS = { music: true, musicVol: 0.5, sfx: true, sfxVol: 0.8, vibrate: true, reduceMotion: false, hiQuality: true };
const SAVE_VERSION = 1;
const MAX_SAVES = 12;

let data = null;
let initPromise = null;

function normalize(raw) {
  raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  // 相容舊版直接存物件，也相容 Playables 版 { version, data } 包裝。
  const source = raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data) ? raw.data : raw;
  const settings = { ...DEFAULT_SETTINGS };
  if (source.settings && typeof source.settings === 'object') {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (typeof source.settings[key] === typeof DEFAULT_SETTINGS[key]) settings[key] = source.settings[key];
    }
  }
  if (typeof source.settings?.reduceMotion !== 'boolean') {
    try {
      settings.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      /* 測試環境沒有 matchMedia 時使用預設值 */
    }
  }
  return {
    settings,
    last: source.last && typeof source.last === 'object' && !Array.isArray(source.last) ? source.last : {},
    saves: source.saves && typeof source.saves === 'object' && !Array.isArray(source.saves) ? source.saves : {},
    progress: normalizeProgress(source.progress),
  };
}

/** app render 前必須 await，確保 loadData 完成後才可能 saveData。 */
export function initStorage() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const serialized = await loadSaveData();
    let raw = null;
    if (serialized) {
      try {
        raw = JSON.parse(serialized);
      } catch {
        raw = null;
      }
    }
    data = normalize(raw);
    return data;
  })();
  return initPromise;
}

export function store() {
  if (!data) data = normalize(null);
  return data;
}

export function loadGame(key) {
  return store().saves[key]?.s || null;
}

export function saveGame(key, snap, now = Date.now()) {
  const saves = store().saves;
  saves[key] = { t: now, s: snap };
  const keys = Object.keys(saves).sort((a, b) => (saves[b].t || 0) - (saves[a].t || 0));
  keys.slice(MAX_SAVES).forEach((k) => delete saves[k]);
  save();
}

export function clearGame(key) {
  if (store().saves[key]) {
    delete store().saves[key];
    save();
  }
}

function serialized() {
  const { settings, last, saves, progress } = store();
  // 語言不進雲端存檔；Playables 語言由 SDK 提供。
  return JSON.stringify({ version: SAVE_VERSION, data: { settings, last, saves, progress } });
}

export function save() {
  queueSaveData(serialized());
}

export function flushSave() {
  // onPause 前把最新狀態也排入，確保不是只送出較早的節流資料。
  queueSaveData(serialized());
  return flushSaveData();
}
