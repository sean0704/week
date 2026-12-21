// 應用狀態、存檔流程與裝置偏好。家庭資料與 API 金鑰只放在記憶體。
import { api, ApiError } from '../net/api.js';
import { applyOps, OpError } from '../core/ops.js';
import { emptyDoc } from '../core/schema.js';
import { STORAGE_PREFIX } from '../config.js';

const listeners = new Set();

export const state = {
  phase: 'boot', // boot | login | app
  bootError: '',
  token: null,
  apiKey: null,
  version: 0,
  doc: emptyDoc(), // 畫面上看到的（含尚未存好的變更）
  serverDoc: emptyDoc(), // 伺服器確認過的
  selected: 'family',
  view: 'upcoming', // 手機分頁：upcoming | overview
  theme: 'auto', // 外觀：auto（跟隨裝置）| light | dark；只記在這台裝置
  save: 'saved', // saved | saving | failed
  saveMessage: '',
  pending: [],
  result: null, // 最近一次執行結果卡
};

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify() {
  for (const fn of listeners) fn(state);
}

// ---- 裝置偏好（只存憑證與畫面選擇，不存密碼、金鑰或家庭資料）----

const key = (k) => STORAGE_PREFIX + k;
function read(store, k) {
  try { return store.getItem(key(k)); } catch { return null; }
}
function write(store, k, v) {
  try { v == null ? store.removeItem(key(k)) : store.setItem(key(k), v); } catch { /* 無痕模式等情況 */ }
}

function saveToken(token, remember) {
  write(localStorage, 'token', remember ? token : null);
  write(sessionStorage, 'token', remember ? null : token);
}

function clearToken() {
  write(localStorage, 'token', null);
  write(sessionStorage, 'token', null);
}

export function setSelected(id) {
  state.selected = id;
  write(localStorage, 'selected', id);
  notify();
}

// 外觀：auto 時不加屬性，交給 CSS 依裝置設定決定。
const THEME_PAPER = { light: '#f7f2e8', dark: '#1b1d24' };
function applyTheme() {
  const t = state.theme;
  if (t === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) {
    const own = /dark/.test(m.media) ? 'dark' : 'light';
    m.content = THEME_PAPER[t === 'auto' ? own : t];
  }
}
export function setTheme(t) {
  state.theme = t === 'light' || t === 'dark' ? t : 'auto';
  write(localStorage, 'theme', state.theme === 'auto' ? null : state.theme);
  applyTheme();
  notify();
}
if (typeof document !== 'undefined') {
  const saved = read(localStorage, 'theme');
  state.theme = saved === 'light' || saved === 'dark' ? saved : 'auto';
  applyTheme();
  // 跟隨裝置時，裝置切換深淺色後重畫格子（格子是畫布，不會自動換色）。
  try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => notify()); } catch { /* 舊瀏覽器 */ }
}

export function setView(v) {
  state.view = v;
  write(localStorage, 'view', v);
  notify();
}

function fixSelected() {
  const ids = state.doc.members.map((m) => m.id);
  if (state.selected !== 'family' && !ids.includes(state.selected)) state.selected = 'family';
  if (state.selected === 'family' && ids.length === 1) state.selected = ids[0];
}

// ---- 登入 ----

function enter(data, token) {
  state.token = token;
  state.apiKey = data.apiKey ?? null;
  state.version = data.version;
  state.serverDoc = data.doc;
  state.bootError = '';
  state.selected = read(localStorage, 'selected') ?? 'family';
  state.view = read(localStorage, 'view') === 'overview' ? 'overview' : 'upcoming';
  rebase();
  fixSelected();
  state.phase = 'app';
  notify();
  if (state.pending.length) flush();
}

export async function boot() {
  const token = read(sessionStorage, 'token') ?? read(localStorage, 'token');
  if (!token) {
    state.phase = 'login';
    return notify();
  }
  try {
    enter(await api.session(token), token);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) clearToken();
    else state.bootError = e.message;
    state.phase = 'login';
    notify();
  }
}

export async function login(pin, remember) {
  const data = await api.login(pin, remember);
  saveToken(data.token, remember);
  enter(data, data.token);
}

export async function logout(all = false) {
  const token = state.token;
  clearToken();
  try {
    if (token) await (all ? api.logoutAll(token) : api.logout(token));
  } catch { /* 即使連不上，也清掉本機的憑證 */ }
  Object.assign(state, { phase: 'login', token: null, apiKey: null, doc: emptyDoc(), serverDoc: emptyDoc(), version: 0, pending: [], result: null, save: 'saved' });
  notify();
}

function expired() {
  clearToken();
  state.token = null;
  state.apiKey = null;
  state.phase = 'login';
  state.bootError = '登入已過期，請重新輸入密碼';
}

// 向 Worker 重新取得金鑰（金鑰更換後使用）。
export async function refreshKey() {
  try {
    const data = await api.session(state.token);
    state.apiKey = data.apiKey ?? null;
    return state.apiKey;
  } catch {
    return null;
  }
}

// ---- 存檔 ----

const newCommitId = () => {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return 'c_' + [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
};

// 把尚未存好的變更重新套在伺服器的最新資料上。
function rebase() {
  let doc = state.serverDoc;
  for (const c of state.pending.slice()) {
    try {
      doc = applyOps(doc, c.ops).doc;
    } catch {
      state.pending.splice(state.pending.indexOf(c), 1);
      finish(c, { ok: false, message: '這筆已被其他人修改，剛才的變更沒有儲存' });
    }
  }
  state.doc = doc;
  fixSelected();
}

let flushing = false;

// 回報一筆變更的結果。已經先回報「尚未儲存」的變更，之後若確定失敗，改用結果卡通知。
function finish(c, r) {
  if (!c.settled) return c.done(r);
  if (!r.ok) state.result = { ok: false, message: r.message };
  else if (state.result?.commitId === c.commitId) state.result = { ...state.result, unsaved: false };
}

async function flush() {
  if (flushing) return;
  flushing = true;
  state.save = 'saving';
  notify();
  while (state.pending.length && state.token) {
    const c = state.pending[0];
    try {
      const res = await api.commit(state.token, { commitId: c.commitId, baseVersion: state.version, label: c.label, ops: c.ops });
      state.pending.shift();
      state.version = res.version;
      state.serverDoc = res.doc;
      rebase();
      finish(c, { ok: true, commitId: c.commitId });
    } catch (e) {
      if (!(e instanceof ApiError)) {
        flushing = false;
        throw e;
      }
      if (e.status === 409 || e.status === 422) {
        state.pending.shift();
        if (e.data?.doc) {
          state.version = e.data.version;
          state.serverDoc = e.data.doc;
        }
        rebase();
        finish(c, { ok: false, message: e.status === 409 ? `${e.message}，剛才的變更沒有儲存` : e.message });
        continue;
      }
      state.save = 'failed';
      state.saveMessage = e.status === 401 ? '登入已過期，重新登入後會自動儲存' : '儲存失敗：' + e.message;
      // 連不上時不讓畫面卡住：先回報「已套用但尚未儲存」，變更留在佇列等重試。
      for (const p of state.pending) {
        if (!p.settled) {
          p.settled = true;
          p.done({ ok: true, commitId: p.commitId, unsaved: true });
        }
      }
      if (e.status === 401) expired();
      flushing = false;
      notify();
      return;
    }
  }
  flushing = false;
  state.save = state.pending.length ? 'failed' : 'saved';
  notify();
}

// 送出一次變更（全有或全無）。回傳 { ok, commitId?, message? }；
// 存檔失敗（連不上）時回傳 { ok: true, unsaved: true }，變更留在佇列，畫面以存檔狀態提示。
export function commit(ops, label) {
  try {
    state.doc = applyOps(state.doc, ops).doc;
  } catch (e) {
    if (e instanceof OpError) return Promise.resolve({ ok: false, message: e.message });
    throw e;
  }
  fixSelected();
  return new Promise((done) => {
    state.pending.push({ commitId: newCommitId(), ops, label: String(label ?? '').slice(0, 80), done });
    notify();
    flush();
  });
}

export const retrySave = () => flush();

async function replaceWith(promise) {
  try {
    const res = await promise;
    state.version = res.version;
    state.serverDoc = res.doc;
    rebase();
    notify();
    return { ok: true };
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.data?.doc) {
      state.version = e.data.version;
      state.serverDoc = e.data.doc;
      rebase();
    }
    if (e.status === 401) expired();
    notify();
    return { ok: false, message: e.message };
  }
}

function blockedByPending() {
  return state.pending.length ? { ok: false, message: '還有變更尚未儲存，請先等儲存完成' } : null;
}

export const undo = (commitId) => blockedByPending() ?? replaceWith(api.undo(state.token, commitId));
export const restoreVersion = (v) => blockedByPending() ?? replaceWith(api.restore(state.token, v));
export const importDoc = (doc) => blockedByPending() ?? replaceWith(api.importDoc(state.token, doc));

// 其他裝置的變更：開啟時、回到分頁時、可見期間每 60 秒檢查一次版本。
export async function refresh() {
  if (state.phase !== 'app' || state.pending.length || !state.token) return;
  try {
    const res = await api.doc(state.token, state.version);
    if (res && !state.pending.length && res.version !== state.version) {
      state.version = res.version;
      state.serverDoc = res.doc;
      rebase();
      notify();
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      expired();
      notify();
    }
  }
}

export function setResult(result) {
  state.result = result;
  notify();
}

export function startSync() {
  setInterval(() => {
    if (document.visibilityState === 'visible') refresh();
  }, 60_000);
  // 有尚未儲存的變更時，每 15 秒自動重試一次。
  setInterval(() => {
    if (state.pending.length && state.token && state.save === 'failed') flush();
  }, 15_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });
  window.addEventListener('focus', refresh);
  window.addEventListener('online', () => {
    if (state.pending.length) flush();
  });
  window.addEventListener('beforeunload', (e) => {
    if (state.pending.length) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}
