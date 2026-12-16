/* ===== playables.js — YouTube Playables SDK bridge =====
 * Playables 環境只透過 ytgame 存檔；本機開啟時使用記憶體 fallback，
 * 不使用任何瀏覽器持久化儲存，避免與 Playables 審查要求混淆。
 */

const sdk = () => (typeof window !== 'undefined' ? window.ytgame : undefined);

export const inPlayables = () => {
  const api = sdk();
  return !!api && api.IN_PLAYABLES_ENV !== false;
};

let initialized = false;
let firstFrameSent = false;
let gameReadySent = false;
let paused = false;
let audioEnabled = true;
let loadCompleted = false;
let loadPromise = null;
let memorySave = '';
let pendingSave = null;
let saveTimer = 0;
let saveChain = Promise.resolve();
const pauseHandlers = new Set();
const resumeHandlers = new Set();
const audioHandlers = new Set();

function call(fn) {
  try {
    return fn();
  } catch (err) {
    console.warn('Playables SDK call failed', err);
    return undefined;
  }
}

export function initPlayables({ onPause, onResume, onAudioEnabledChange } = {}) {
  if (onPause) pauseHandlers.add(onPause);
  if (onResume) resumeHandlers.add(onResume);
  if (onAudioEnabledChange) audioHandlers.add(onAudioEnabledChange);
  if (initialized) return;
  initialized = true;

  if (!inPlayables()) return;
  const api = sdk();
  audioEnabled = call(() => api.system.isAudioEnabled()) !== false;

  call(() => api.system.onPause(() => {
    if (paused) return;
    paused = true;
    pauseHandlers.forEach((handler) => call(handler));
  }));
  call(() => api.system.onResume(() => {
    if (!paused) return;
    paused = false;
    resumeHandlers.forEach((handler) => call(handler));
  }));
  call(() => api.system.onAudioEnabledChange((enabled) => {
    audioEnabled = !!enabled;
    audioHandlers.forEach((handler) => call(() => handler(audioEnabled)));
  }));
}

export function firstFrameReady() {
  if (firstFrameSent) return;
  firstFrameSent = true;
  if (inPlayables()) call(() => sdk().game.firstFrameReady());
}

export function gameReady() {
  if (gameReadySent) return;
  gameReadySent = true;
  if (inPlayables()) call(() => sdk().game.gameReady());
}

export function isPaused() {
  return paused;
}

export function isAudioEnabled() {
  return audioEnabled && !paused;
}

export function getPlayablesLanguage() {
  if (!inPlayables()) return '';
  const value = call(() => sdk().system.getLanguage());
  return typeof value === 'string' ? value : '';
}

/** 必須完成 loadData 後，saveData 才會送出。 */
export function loadSaveData() {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let value = '';
    if (inPlayables()) {
      try {
        value = await sdk().game.loadData();
      } catch (err) {
        console.warn('Playables loadData failed; using defaults', err);
        value = '';
      }
    } else {
      value = memorySave;
    }
    loadCompleted = true;
    if (pendingSave != null) scheduleSave(0);
    return typeof value === 'string' ? value : '';
  })();
  return loadPromise;
}

function scheduleSave(delay = 250) {
  if (!loadCompleted || pendingSave == null) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = 0;
    void flushSaveData();
  }, delay);
}

/** 序列化資料由 storage.js 提供；連續呼叫只保留最新一份。 */
export function queueSaveData(serialized) {
  pendingSave = String(serialized ?? '');
  scheduleSave();
}

export function flushSaveData() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (!loadCompleted || pendingSave == null) return saveChain;
  const value = pendingSave;
  pendingSave = null;
  saveChain = saveChain.then(async () => {
    if (inPlayables()) {
      try {
        await sdk().game.saveData(value);
      } catch (err) {
        console.warn('Playables saveData failed', err);
      }
    } else {
      memorySave = value;
    }
  });
  return saveChain;
}
