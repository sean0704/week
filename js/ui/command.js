// 固定顯示的輸入框、AI 建議選項與結果卡。
// 互動原則：不反問、不跳確認視窗；執行後顯示結果與「復原」。
import { el, icon, ICONS, fill } from './dom.js';
import { state, commit, undo, setResult, refreshKey } from '../state/store.js';
import { api } from '../net/api.js';
import { callClaude, AIError } from '../ai/client.js';
import { COMMAND_SCHEMA, SUGGEST_SCHEMA } from '../ai/schema.js';
import { COMMAND_SYSTEM, SUGGEST_SYSTEM, commandMessage, suggestMessage } from '../ai/prompt.js';
import { planFromAI, PlanError } from '../ai/validate.js';
import { newItemId } from '../core/ops.js';
import { todayLocal, ageOn, diffDays } from '../core/dates.js';
import { builtinSuggestions, filterSuggestions } from '../core/suggest.js';
import { cleanText } from '../core/schema.js';
import { openItemForm } from './sheet.js';

let busy = false;
let cache = null; // { generatedAt, basis, list, dismissed }
let cacheLoaded = false;
let generating = false;
let input, sendBtn, resultBox, chipsBox, root;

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

function paintResult() {
  if (!resultBox) return;
  const r = state.result;
  resultBox.hidden = !r;
  if (!r) return fill(resultBox);
  resultBox.className = 'result ' + (r.ok ? 'ok' : 'err');
  fill(resultBox, 
    el('div', { class: 'result-text' },
      r.ok ? r.lines.map((l) => el('p', { class: 'result-line', text: l })) : el('p', { class: 'result-line', text: r.message }),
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
  const manual = el('button', { type: 'button', class: 'cmd-manual', ariaLabel: '手動新增事項', title: '手動新增事項', onclick: () => openItemForm({}) }, icon(ICONS.plus, 20));
  resultBox = el('div', { class: 'result', hidden: true, role: 'status', ariaLive: 'polite' });
  chipsBox = el('div', { class: 'sugg-row', hidden: true, ariaLabel: '建議' });
  const form = el('form', {
    class: 'cmd-form',
    onsubmit: (ev) => {
      ev.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      if (!state.apiKey) return setResult({ ok: false, message: 'AI 尚未設定金鑰，請用左邊的「＋」手動新增', manual: true });
      run(text);
    },
  }, manual, input, sendBtn);
  root = el('div', { class: 'cmd' }, resultBox, chipsBox, form);
  fill(host, root);
  syncCommand();
}

export function syncCommand() {
  if (!root) return;
  const who = state.selected === 'family' ? '全家' : state.doc.members.find((m) => m.id === state.selected)?.name ?? '';
  input.placeholder = state.apiKey ? `說一句話，記在「${who}」：例如 明年一月底出國七天` : 'AI 未啟用，請按左邊的＋手動新增';
  paintResult();
  paintChips();
  paintBusy();
}

export function resetCommand() {
  cache = null;
  cacheLoaded = false;
  root = null;
}
