// 模型比較：同一批測試句分別送給幾個模型，比較正確率、回應時間與花費。
//
//   node tests/ai-eval/run.mjs --dry                      不呼叫 API：檢查測試句並估算花費
//   ANTHROPIC_API_KEY=... node tests/ai-eval/run.mjs      實際執行（會使用 API 額度）
//   ... --models claude-opus-5-5,claude-haiku-5-5         只跑指定模型
//
// 金鑰只從環境變數讀取，不會寫入檔案或輸出。請在自己的終端機執行。
import { AI } from '../../js/config.js';
import { COMMAND_SCHEMA } from '../../js/ai/schema.js';
import { COMMAND_SYSTEM, commandMessage } from '../../js/ai/prompt.js';
import { planFromAI, PlanError } from '../../js/ai/validate.js';
import { applyOps } from '../../js/core/ops.js';
import { familyDoc } from '../fixtures/docs.mjs';
import { mockMessages } from '../../tools/mock-ai.mjs';
import { CASES, SEED, TODAY } from './cases.mjs';

// 每百萬 token 的美元價格（輸入／輸出）。價格若有調整請更新這裡。
const PRICE = { 'claude-opus-5-6': [4, 20], 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] };
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const mi = args.indexOf('--models');
const models = mi >= 0 ? args[mi + 1].split(',') : Object.keys(PRICE);
const apiKey = process.env.ANTHROPIC_API_KEY;

function baseDoc(c) {
  const doc = familyDoc(4);
  doc.members[1].aliases = ['老婆', '媽媽'];
  if (c.seed !== false) doc.items = SEED.map((s) => ({ rev: 1, note: '', done: [], skip: [], ...structuredClone(s) }));
  return doc;
}

const subset = (want, got) => want === null || typeof want !== 'object'
  ? want === got
  : got != null && typeof got === 'object' && Object.entries(want).every(([k, v]) => subset(v, got[k]));
const sameWho = (a, b) => (a === 'family' || b === 'family') ? a === b : a.length === b.length && a.every((x) => b.includes(x));

// 回傳 null（正確）或錯誤說明
function judge(c, before, result) {
  if (c.notUnderstood) {
    if (result.error instanceof PlanError) return null;
    if (c.allowNoChange && result.doc && JSON.stringify(result.doc) === JSON.stringify(before)) return null;
    return result.error ? '錯誤：' + result.error.message : '應該看不懂，卻做了變更';
  }
  if (result.error) return '錯誤：' + result.error.message;
  const { doc } = result;
  const wantCount = c.count ?? before.items.length + (c.expect?.length ?? 0);
  if (doc.items.length !== wantCount) return `事項數 ${doc.items.length}，應為 ${wantCount}`;
  for (const id of c.gone ?? []) if (doc.items.some((i) => i.id === id)) return `${id} 應被刪除`;
  const used = new Set();
  for (const e of c.expect ?? []) {
    const hit = doc.items.find((i) => !used.has(i.id)
      && (e.id ? i.id === e.id : !before.items.some((b) => b.id === i.id) && i.title.includes(e.title))
      && (!e.who || sameWho(e.who, i.who))
      && (!e.when || subset(e.when, i.when))
      && (!e.done || subset(e.done, i.done)));
    if (!hit) return '找不到符合的事項：' + JSON.stringify(e);
    used.add(hit.id);
  }
  return null;
}

async function ask(model, user) {
  const body = {
    model, max_tokens: AI.maxTokens, system: COMMAND_SYSTEM,
    messages: [{ role: 'user', content: user }],
    output_config: { effort: AI.effort, format: { type: 'json_schema', schema: COMMAND_SCHEMA } },
  };
  const headers = { 'content-type': 'application/json', 'x-api-key': apiKey ?? 'dry', 'anthropic-version': AI.apiVersion, 'anthropic-dangerous-direct-browser-access': 'true' };
  const t0 = performance.now();
  let status, data;
  if (dry) {
    ({ status, body: data } = mockMessages(headers, body));
  } else {
    const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    status = res.status;
    data = await res.json();
  }
  const ms = performance.now() - t0;
  if (status !== 200) throw new Error(`HTTP ${status} ${data?.error?.type ?? ''}: ${data?.error?.message ?? ''}`);
  if (data.stop_reason !== 'end_turn') throw new Error('stop_reason=' + data.stop_reason);
  return { out: JSON.parse(data.content.filter((b) => b.type === 'text').map((b) => b.text).join('')), ms, usage: data.usage };
}

async function runModel(model) {
  const rows = [];
  let n = 0;
  for (const c of CASES) {
    const before = baseDoc(c);
    const row = { say: c.say, ms: 0, inTok: 0, outTok: 0 };
    const result = {};
    try {
      const r = await ask(model, commandMessage(before, c.selected, TODAY, c.say));
      row.ms = r.ms;
      row.inTok = (r.usage?.input_tokens ?? 0) + (r.usage?.cache_read_input_tokens ?? 0) + (r.usage?.cache_creation_input_tokens ?? 0);
      row.outTok = r.usage?.output_tokens ?? 0;
      const plan = planFromAI(r.out, { doc: before, selected: c.selected, today: TODAY, newId: () => 'i_eval' + String(++n).padStart(4, '0') });
      result.doc = applyOps(before, plan.ops).doc;
    } catch (e) {
      result.error = e;
    }
    row.fail = judge(c, before, result);
    rows.push(row);
    process.stdout.write(row.fail ? '✗' : '✓');
  }
  process.stdout.write('\n');
  return rows;
}

// 粗估 token：中日韓字約 1.3、其他字元約 0.3
const estTokens = (s) => Math.round([...s].reduce((t, ch) => t + (ch.charCodeAt(0) > 0x2e7f ? 1.3 : 0.3), 0));

if (dry) {
  const inTok = CASES.reduce((t, c) => t + estTokens(COMMAND_SYSTEM) + estTokens(JSON.stringify(COMMAND_SCHEMA)) + estTokens(commandMessage(baseDoc(c), c.selected, TODAY, c.say)), 0);
  const outTok = CASES.length * 700; // 含思考，low effort 的保守估計
  console.log(`共 ${CASES.length} 句。粗估每個模型：輸入約 ${inTok} tokens、輸出約 ${outTok} tokens`);
  let total = 0;
  for (const m of models) {
    const [pi, po] = PRICE[m] ?? [0, 0];
    const usd = (inTok * pi + outTok * po) / 1e6;
    total += usd;
    console.log(`  ${m.padEnd(20)} 約 US$ ${usd.toFixed(3)}`);
  }
  console.log(`  合計約 US$ ${total.toFixed(2)}（實際以 API 回傳的用量為準）`);
  console.log('\n以模擬 AI 檢查測試句本身（不代表真實模型的表現）：');
  const rows = await runModel('mock');
  for (const r of rows.filter((x) => x.fail)) console.log(`  ✗ ${r.say} — ${r.fail}`);
  process.exit(0);
}

if (!apiKey) {
  console.error('請在自己的終端機以環境變數 ANTHROPIC_API_KEY 提供金鑰；或加上 --dry 只做估算。');
  process.exit(1);
}

const summary = [];
for (const model of models) {
  console.log('\n' + model);
  const rows = await runModel(model);
  for (const r of rows.filter((x) => x.fail)) console.log(`  ✗ ${r.say} — ${r.fail}`);
  const ok = rows.filter((r) => !r.fail).length;
  const times = rows.map((r) => r.ms).filter(Boolean).sort((a, b) => a - b);
  const inTok = rows.reduce((t, r) => t + r.inTok, 0), outTok = rows.reduce((t, r) => t + r.outTok, 0);
  const [pi, po] = PRICE[model] ?? [0, 0];
  const usd = (inTok * pi + outTok * po) / 1e6;
  summary.push({
    模型: model, 正確: `${ok}/${rows.length}`,
    中位秒數: times.length ? (times[Math.floor(times.length / 2)] / 1000).toFixed(1) : '-',
    最慢秒數: times.length ? (times.at(-1) / 1000).toFixed(1) : '-',
    本次花費USD: usd.toFixed(4), 每句USD: (usd / rows.length).toFixed(4),
  });
}
console.log();
console.table(summary);
console.log('決定後，只要修改 js/config.js 的 AI.model（與 AI.effort）一行即可。');
