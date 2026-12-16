/* ===== i18n.js — 語系切換（繁體中文／简体中文／English）===== */
import { LOCALES } from './locales.js';

export const LANGS = [
  { id: 'zh-Hant', label: '繁體中文' },
  { id: 'zh-Hans', label: '简体中文' },
  { id: 'en', label: 'English' },
];
let lang = 'zh-Hant';
const listeners = [];

export function initI18n(preferred = '') {
  const value = String(preferred || '').toLowerCase();
  if (value.startsWith('zh-tw') || value.startsWith('zh-hk') || value.startsWith('zh-hant')) lang = 'zh-Hant';
  else if (value.startsWith('zh')) lang = 'zh-Hans';
  else if (value.startsWith('en')) lang = 'en';
  else lang = 'zh-Hant';
  applyDocument();
}

export function t(key, params) {
  let s = LOCALES[lang][key];
  if (s == null) s = LOCALES['zh-Hant'][key];
  if (s == null) return key;
  // 巡檢用：把每段文字加長四成，模擬比較長的語言，檢查版面撐不撐得住
  if (window.__PIPE_PSEUDO__ && !key.startsWith('doc.')) s = s + '·' + s.slice(0, Math.ceil(s.length * 0.4));
  return params ? s.replace(/\{(\w+)\}/g, (m, k) => (params[k] != null ? params[k] : m)) : s;
}

export function getLang() {
  return lang;
}

export function setLang(id) {
  if (id === lang || !LANGS.some((l) => l.id === id)) return;
  lang = id;
  // 語言只保留在本次工作階段，不寫入 Playables 雲端存檔。
  applyDocument();
  listeners.forEach((f) => f(id));
}

export function onLangChange(f) {
  listeners.push(f);
}

function applyDocument() {
  document.documentElement.lang = lang;
  document.title = t('doc.title');
  document.querySelector('meta[name="description"]')?.setAttribute('content', t('doc.desc'));
}

