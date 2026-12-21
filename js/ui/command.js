// 固定顯示的輸入框、AI 建議選項與結果卡。
// 互動原則：不反問、不跳確認視窗；執行後顯示結果與「復原」。
import { el, icon, ICONS, fill } from './dom.js';
import { state, commit, undo, setResult, refreshKey } from '../state/store.js';
import { api } from '../net/api.js';
import { callClaude, AIError } from '../ai/client.js';
import { COMMAND_SCHEMA, SUGGEST_SCHEMA, IMAGE_SCHEMA } from '../ai/schema.js';
import { COMMAND_SYSTEM, SUGGEST_SYSTEM, IMAGE_SYSTEM, commandMessage, suggestMessage, imageMessage } from '../ai/prompt.js';
import { planFromAI, planImage, PlanError } from '../ai/validate.js';
import { AI } from '../config.js';
import { prepareImage, ImageError } from './image.js';
import { newItemId } from '../core/ops.js';
import { todayLocal, ageOn, diffDays } from '../core/dates.js';
import { builtinSuggestions, filterSuggestions } from '../core/suggest.js';
import { cleanText } from '../core/schema.js';
import { openItemForm } from './sheet.js';

let busy = false;
let cache = null; // { generatedAt, basis, list, dismissed }
let cacheLoaded = false;
let generating = false;
let input, sendBtn, resultBox, chipsBox, root, attachBox, optionsBox, fileInput;
let attached = null;   // 已選好、尚未送出的圖片 { mediaType, data, thumb, name }
let pendingOptions = []; // AI 不確定的事項，等使用者點選 [{ text, reason, op }]

// 金鑰剛更換時，向 Worker 重取一次再試。
async function ask(args) {
  try {
    return await callClaude({ apiKey: state.apiKey, ...args });
  } catch (e) {
    if (e instanceof AIError && e.kind === 'auth') {
      const old = state.apiKey;
      const fresh = await refreshKey();
      if (fresh && fresh !== old) return callClaude({ apiKey: fresh, ...args });
    }
    throw e;
  }
}

const UNSAVED_NOTE = '尚未儲存，連線恢復後會自動重試';
const ctx = () => ({ doc: state.doc, selected: state.selected, today: todayLocal(), newId: newItemId });

async function run(text) {
  if (busy) return;
  busy = true;
  paintBusy();
  try {
    const today = todayLocal();
    const out = await ask({ system: COMMAND_SYSTEM, user: commandMessage(state.doc, state.selected, today, text), schema: COMMAND_SCHEMA });
    const plan = planFromAI(out, ctx());
    const r = await commit(plan.ops, text);
    if (r.ok) {
      if (input.value.trim() === text) input.value = '';
      setResult({ ok: true, lines: plan.lines, notes: plan.notes, commitId: r.commitId, unsaved: r.unsaved });
      afterChange();
    } else {
      setResult({ ok: false, message: r.message });
    }
  } catch (e) {
    if (e instanceof AIError || e instanceof PlanError) setResult({ ok: false, message: e.message, manual: e instanceof AIError });
    else throw e;
  } finally {
    busy = false;
    paintBusy();
  }
}

// ---- 圖片 ----

async function attach(file) {
  if (busy) return;
  if (!state.apiKey) return setResult({ ok: false, message: 'AI 尚未設定金鑰，無法辨識圖片；請用左邊的「＋」手動新增', manual: true });
  try {
    attached = await prepareImage(file);
    setResult(null);
  } catch (e) {
    if (!(e instanceof ImageError)) throw e;
    attached = null;
    setResult({ ok: false, message: e.message });
  }
  paintAttach();
  input.focus();
}

async function runImage(note) {
  if (busy || !attached) return;
  const image = attached;
  busy = true;
  paintBusy();
  try {
    const today = todayLocal();
    const out = await ask({
      system: IMAGE_SYSTEM, user: imageMessage(state.doc, state.selected, today, note), schema: IMAGE_SCHEMA,
      image: { mediaType: image.mediaType, data: image.data }, timeoutMs: AI.imageTimeoutMs,
    });
    const plan = planImage(out, ctx());
    pendingOptions = plan.options;
    if (attached === image) attached = null; // 讀完就丟，不保存圖片
    if (input.value.trim() === note) input.value = '';
    if (plan.ops.length) {
      const r = await commit(plan.ops, note || '從圖片新增');
      if (r.ok) setResult({ ok: true, lines: plan.lines, notes: plan.notes, commitId: r.commitId, unsaved: r.unsaved });
      else setResult({ ok: false, message: r.message });
    } else {
      setResult({ ok: true, lines: ['有幾項不太確定，請在下面點選要記下的'], notes: plan.notes });
    }
    afterChange();
  } catch (e) {
    // 失敗時保留圖片與補充說明，可以直接再送一次
    if (e instanceof AIError || e instanceof PlanError) setResult({ ok: false, message: e.message, manual: e instanceof AIError });
    else throw e;
  } finally {
    busy = false;
    paintBusy();
    paintAttach();
    paintOptions();
  }
}

// 點選一個不確定的事項 → 直接執行（可復原）。
async function pickOption(o) {
  pendingOptions = pendingOptions.filter((x) => x !== o);
  paintOptions();
  let plan;
  try {
    plan = planFromAI({ understood: true, ops: [o.op], assumptions: [] }, ctx());
  } catch (e) {
    if (!(e instanceof PlanError)) throw e;
    return setResult({ ok: false, message: '這一項現在無法記下：' + e.message });
  }
  const r = await commit(plan.ops, '從圖片新增');
  setResult(r.ok ? { ok: true, lines: plan.lines, notes: plan.notes, commitId: r.commitId, unsaved: r.unsaved } : { ok: false, message: r.message });
  afterChange();
}

function paintAttach() {
  if (!attachBox) return;
  attachBox.hidden = !attached;
  if (!attached) fill(attachBox);
  else {
    fill(attachBox,
      attached.thumb,
      el('span', { class: 'attach-text' },
        el('strong', { text: '已選好圖片' }),
        el('span', { text: busy ? 'AI 正在讀圖，請稍候…' : '按送出讓 AI 讀取；也可以先補充一句說明' })),
      busy ? null : el('button', { type: 'button', class: 'icon-btn', ariaLabel: '移除圖片', onclick: () => { attached = null; paintAttach(); } }, icon(ICONS.close, 16)),
    );
  }
  syncPlaceholder();
}

function paintOptions() {
  if (!optionsBox) return;
  optionsBox.hidden = !pendingOptions.length;
  if (!pendingOptions.length) return fill(optionsBox);
  fill(optionsBox,
    el('div', { class: 'opts-head' },
      el('span', { text: '不太確定的項目，點一下就記下：' }),
      el('button', { type: 'button', class: 'icon-btn', ariaLabel: '都不要', title: '都不要', onclick: () => { pendingOptions = []; paintOptions(); } }, icon(ICONS.close, 16))),
    el('div', { class: 'opts-list' }, pendingOptions.map((o) => el('button', { type: 'button', class: 'opt', onclick: () => pickOption(o) },
      el('span', { class: 'opt-text', text: o.text.replace(/^新增/, '＋') }),
      o.reason ? el('span', { class: 'opt-reason', text: o.reason }) : null))),
  );
}

function syncPlaceholder() {
  if (!input) return;
  const who = state.selected === 'family' ? '全家' : state.doc.members.find((m) => m.id === state.selected)?.name ?? '';
  input.placeholder = !state.apiKey ? 'AI 未啟用，請按左邊的＋手動新增'
    : attached ? `可補充說明（例如：這是誰的），記在「${who}」`
      : `說一句話，記在「${who}」：例如 明年一月底出國七天`;
}

// ---- 建議選項 ----

const basisOf = (doc, today) => doc.members.map((m) => m.id + ':' + ageOn(m.birth, today)).join(',');

async function saveCache() {
  try { await api.putSuggestions(state.token, cache); } catch { /* 建議只是輔助，存不了就算了 */ }
}

function visible() {
  const doc = state.doc, today = todayLocal();
  const ai = filterSuggestions(cache?.list ?? [], doc, cache?.dismissed ?? []);
  const list = ai.length ? ai : filterSuggestions(builtinSuggestions(doc, today), doc, cache?.dismissed ?? []);
  return list.slice(0, 6);
}

async function maybeGenerate() {
  if (generating || !cacheLoaded || !state.apiKey || !state.doc.members.length) return;
  const today = todayLocal();
  const basis = basisOf(state.doc, today);
  const left = filterSuggestions(cache?.list ?? [], state.doc, cache?.dismissed ?? []).length;
  const stale = !cache?.generatedAt || diffDays(today, cache.generatedAt) > 30 || cache.basis !== basis || left < 2;
  if (!stale || cache?.generatedAt === today) return; // 每天最多產生一次
  generating = true;
  try {
    const out = await ask({ system: SUGGEST_SYSTEM, user: suggestMessage(state.doc, today), schema: SUGGEST_SCHEMA });
    const list = (Array.isArray(out?.suggestions) ? out.suggestions : []).slice(0, 10).map((s, i) => ({
      id: 's_' + today.replaceAll('-', '') + '_' + i,
      label: cleanText(s?.label, 16),
      op: s?.op,
    })).filter((s) => s.label && s.op?.action === 'add');
    cache = { generatedAt: today, basis, list, dismissed: (cache?.dismissed ?? []).filter((id) => id.startsWith('b_')) };
    await saveCache();
  } catch {
    // AI 無法使用時改用內建建議；記下今天已嘗試，避免每次開啟都重打。
    cache = { ...(cache ?? { list: [], dismissed: [] }), generatedAt: today, basis: cache?.basis ?? '' };
  } finally {
    generating = false;
    paintChips();
  }
}

export async function loadSuggestions() {
  try {
    const res = await api.getSuggestions(state.token);
    const s = res?.suggestions;
    if (s && Array.isArray(s.list) && Array.isArray(s.dismissed)) cache = s;
  } catch { /* 用內建建議 */ }
  cacheLoaded = true;
  paintChips();
  maybeGenerate();
}

function afterChange() {
  paintChips();
  maybeGenerate();
}

async function pick(s) {
  let plan;
  try {
    plan = planFromAI({ understood: true, ops: [s.op], assumptions: [] }, ctx());
  } catch {
    dismiss(s);
    return;
  }
  const r = await commit(plan.ops, s.label);
  if (r.ok) {
    setResult({ ok: true, lines: plan.lines, notes: plan.notes, commitId: r.commitId, unsaved: r.unsaved });
    dismiss(s);
  } else {
    setResult({ ok: false, message: r.message });
  }
}

function dismiss(s) {
  cache = cache ?? { generatedAt: '', basis: '', list: [], dismissed: [] };
  if (!cache.dismissed.includes(s.id)) cache.dismissed = [...cache.dismissed, s.id].slice(-200);
  saveCache();
  afterChange();
}

// ---- 畫面 ----

function paintBusy() {
  if (!root) return;
  root.classList.toggle('busy', busy);
  sendBtn.disabled = busy;
  sendBtn.ariaLabel = busy ? '處理中' : '送出';
}

function paintChips() {
  if (!chipsBox) return;
  const list = state.doc.members.length ? visible() : [];
  chipsBox.hidden = !list.length;
  fill(chipsBox, ...list.map((s) => el('button', { type: 'button', class: 'sugg', onclick: () => pick(s) }, '＋' + s.label)));
}

// 一張圖可能一次記下二十幾筆：結果卡只列前幾筆，其餘以筆數帶過。
const shortLines = (lines) => (lines.length > 6 ? [...lines.slice(0, 5), `…以及另外 ${lines.length - 5} 筆（共 ${lines.length} 筆，可在近期清單與格子上查看）`] : lines);

function paintResult() {
  if (!resultBox) return;
  const r = state.result;
  resultBox.hidden = !r;
  if (!r) return fill(resultBox);
  resultBox.className = 'result ' + (r.ok ? 'ok' : 'err');
  fill(resultBox, 
    el('div', { class: 'result-text' },
      r.ok ? shortLines(r.lines).map((l) => el('p', { class: 'result-line', text: l })) : el('p', { class: 'result-line', text: r.message }),
      r.ok && (r.notes?.length || r.unsaved) ? el('p', { class: 'result-note', text: [...(r.notes ?? []), ...(r.unsaved ? [UNSAVED_NOTE] : [])].join('；') }) : null,
    ),
    r.ok && r.commitId ? el('button', {
      class: 'btn small', onclick: async () => {
        const u = await undo(r.commitId);
        setResult(u.ok ? { ok: true, lines: ['已復原'], notes: [] } : { ok: false, message: u.message });
        afterChange();
      },
    }, icon(ICONS.undo, 14), '復原') : null,
    !r.ok && r.manual ? el('button', { class: 'btn small', onclick: () => openItemForm({}) }, '手動新增') : null,
    el('button', { class: 'icon-btn', ariaLabel: '關閉訊息', onclick: () => setResult(null) }, icon(ICONS.close, 16)),
  );
}

export function mountCommand(host) {
  input = el('input', {
    type: 'text', class: 'cmd-input', maxLength: 200, autocomplete: 'off', enterKeyHint: 'send',
    ariaLabel: '用一句話告訴我要記什麼',
  });
  sendBtn = el('button', { type: 'submit', class: 'cmd-send', ariaLabel: '送出' }, icon(ICONS.send, 20));
  fileInput = el('input', {
    type: 'file', accept: 'image/*', class: 'sr-only', tabIndex: -1, ariaHidden: 'true',
    onchange: () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (f) attach(f);
    },
  });
  const imageBtn = el('button', { type: 'button', class: 'cmd-manual', ariaLabel: '選擇圖片讓 AI 讀取', title: '選擇圖片（行事曆、通知單、票券、截圖）', onclick: () => fileInput.click() }, icon(ICONS.image, 20));
  attachBox = el('div', { class: 'attach', hidden: true });
  optionsBox = el('div', { class: 'opts', hidden: true, ariaLabel: '不確定的項目' });
  const manual = el('button', { type: 'button', class: 'cmd-manual', ariaLabel: '手動新增事項', title: '手動新增事項', onclick: () => openItemForm({}) }, icon(ICONS.plus, 20));
  resultBox = el('div', { class: 'result', hidden: true, role: 'status', ariaLive: 'polite' });
  chipsBox = el('div', { class: 'sugg-row', hidden: true, ariaLabel: '建議' });
  const form = el('form', {
    class: 'cmd-form',
    onsubmit: (ev) => {
      ev.preventDefault();
      const text = input.value.trim();
      if (attached) return runImage(text);
      if (!text) return;
      if (!state.apiKey) return setResult({ ok: false, message: 'AI 尚未設定金鑰，請用左邊的「＋」手動新增', manual: true });
      run(text);
    },
  }, manual, imageBtn, input, sendBtn, fileInput);
  // 直接貼上截圖也可以
  input.addEventListener('paste', (ev) => {
    const f = [...(ev.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
    if (f) {
      ev.preventDefault();
      attach(f);
    }
  });
  root = el('div', { class: 'cmd' }, resultBox, optionsBox, chipsBox, attachBox, form);
  fill(host, root);
  syncCommand();
}

export function syncCommand() {
  if (!root) return;
  syncPlaceholder();
  paintAttach();
  paintOptions();
  paintResult();
  paintChips();
  paintBusy();
}

export function resetCommand() {
  cache = null;
  cacheLoaded = false;
  attached = null;
  pendingOptions = [];
  root = null;
}
