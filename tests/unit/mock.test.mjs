// 用模擬的 AI 回覆跑完整流程：句子 → 結構化輸出 → 驗證 → 套用。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mockMessages } from '../../tools/mock-ai.mjs';
import { COMMAND_SCHEMA } from '../../js/ai/schema.js';
import { COMMAND_SYSTEM, commandMessage } from '../../js/ai/prompt.js';
import { planFromAI, PlanError } from '../../js/ai/validate.js';
import { applyOps } from '../../js/core/ops.js';
import { remainingCount } from '../../js/core/expand.js';
import { familyDoc } from '../fixtures/docs.mjs';

const TODAY = '2026-12-21';
const HEADERS = { 'x-api-key': 'k', 'anthropic-version': 'v', 'anthropic-dangerous-direct-browser-access': 'true' };
let n = 0;

function say(doc, selected, text) {
  const req = { model: 'm', max_tokens: 100, system: COMMAND_SYSTEM, messages: [{ role: 'user', content: commandMessage(doc, selected, TODAY, text) }], output_config: { effort: 'low', format: { type: 'json_schema', schema: COMMAND_SCHEMA } } };
  const out = mockMessages(HEADERS, req);
  assert.equal(out.status, 200);
  const plan = planFromAI(JSON.parse(out.body.content[0].text), { doc, selected, today: TODAY, newId: () => 'i_mock' + String(++n).padStart(4, '0') });
  return { plan, doc: applyOps(doc, plan.ops).doc };
}

function base() {
  const doc = familyDoc(3);
  doc.members[1].aliases = ['老婆', '媽媽'];
  return doc;
}

test('預計明年一月底要出國七天', () => {
  const r = say(base(), 'm1', '預計明年一月底要出國七天');
  assert.deepEqual(r.doc.items[0].when, { type: 'once', start: '2027-01-25', end: '2027-01-31', precision: 'part' });
  assert.deepEqual(r.doc.items[0].who, ['m1']);
  assert.equal(r.doc.items[0].title, '出國');
});

test('全家一月底出國七天 → 一個事件、所有成員', () => {
  const r = say(base(), 'm1', '全家一月底出國七天');
  assert.equal(r.doc.items.length, 1);
  assert.equal(r.doc.items[0].who, 'family');
  assert.match(r.plan.notes.join(), /明年/);
});

test('老婆三月健檢 → 依別名找到成員', () => {
  const r = say(base(), 'm1', '老婆三月健檢');
  assert.deepEqual(r.doc.items[0].who, ['m2']);
  assert.equal(r.doc.items[0].when.precision, 'month');
});

test('沒說是誰：選全家就記給全家', () => {
  assert.equal(say(base(), 'family', '三月健檢').doc.items[0].who, 'family');
});

test('每三年要健康檢查一次 → 週期，標到預計壽命', () => {
  const r = say(base(), 'm1', '每三年要健康檢查一次');
  assert.equal(r.doc.items[0].when.every, 3);
  assert.equal(r.doc.items[0].title, '健康檢查');
});

test('每年寒假出國一次 → 大約還有 34 次', () => {
  const r = say(base(), 'm1', '每年寒假出國一次');
  assert.deepEqual(r.doc.items[0].when.anchor, { kind: 'season', season: 'winter_break' });
  assert.equal(remainingCount(r.doc.items[0], r.doc.members[0], TODAY), 34);
});

test('60 歲退休 → 里程碑', () => {
  const r = say(base(), 'm1', '60 歲退休');
  assert.deepEqual(r.doc.items[0].when, { type: 'age', age: 60 });
});

test('一句多件事，接著修改與刪除', () => {
  let r = say(base(), 'm1', '明年一月底出國七天，每三年健康檢查，老婆三月洗牙');
  assert.deepEqual(r.doc.items.map((i) => i.title), ['出國', '健康檢查', '洗牙']);
  r = say(r.doc, 'm1', '出國改成二月初');
  assert.deepEqual([r.doc.items[0].when.start, r.doc.items[0].when.end], ['2027-02-01', '2027-02-07']);
  r = say(r.doc, 'm1', '刪掉健康檢查');
  assert.deepEqual(r.doc.items.map((i) => i.title), ['出國', '洗牙']);
  r = say(r.doc, 'm1', '洗牙完成了');
  assert.deepEqual(r.doc.items[1].done, ['2027-03-01']);
});

test('看不懂的句子不做任何變更', () => {
  assert.throws(() => say(base(), 'm1', 'asdf qwer'), PlanError);
  assert.throws(() => say(base(), 'm1', '刪掉不存在的東西'), PlanError);
});
