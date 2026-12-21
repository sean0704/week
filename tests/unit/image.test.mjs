// 圖片辨識結果的驗證：逐筆處理、略過不合格與重複、把不確定的留給使用者選。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mockMessages } from '../../tools/mock-ai.mjs';
import { IMAGE_SCHEMA } from '../../js/ai/schema.js';
import { IMAGE_SYSTEM, imageMessage } from '../../js/ai/prompt.js';
import { planImage, planFromAI, PlanError } from '../../js/ai/validate.js';
import { applyOps } from '../../js/core/ops.js';
import { validateDoc } from '../../js/core/schema.js';
import { familyDoc, aiOp } from '../fixtures/docs.mjs';

const TODAY = '2026-12-21';
let n = 0;
const ctx = (doc, selected = 'm3') => ({ doc, selected, today: TODAY, newId: () => 'i_img' + String(++n).padStart(5, '0') });
const add = (title, when, who) => aiOp('add', { title, when: { type: 'once', year_ref: 'absolute', year_value: 2027, ...when }, ...(who ? { who } : {}) });

function askMock(doc, note) {
  const req = {
    model: 'm', max_tokens: 100, system: IMAGE_SYSTEM,
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } }, { type: 'text', text: imageMessage(doc, 'm3', TODAY, note) }] }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: IMAGE_SCHEMA } },
  };
  const out = mockMessages({ 'x-api-key': 'k', 'anthropic-version': 'v', 'anthropic-dangerous-direct-browser-access': 'true' }, req);
  assert.equal(out.status, 200);
  return JSON.parse(out.body.content[0].text);
}

test('有把握的直接記下，不合格的略過，不確定的留給使用者', () => {
  const doc = familyDoc(4);
  const plan = planImage(askMock(doc, ''), ctx(doc));
  assert.equal(plan.ops.length, 2);
  assert.equal(plan.skipped, 1);
  assert.deepEqual(plan.options.map((o) => o.reason), ['日期看不清楚', '可能只有高年級']);
  assert.match(plan.notes.join('；'), /有 1 筆讀不清楚，已略過/);
  const after = applyOps(doc, plan.ops).doc;
  assert.equal(validateDoc(after), null);
  assert.deepEqual(after.items.map((i) => [i.title, i.who, i.when.start, i.when.end]), [
    ['段考', ['m3'], '2027-03-24', '2027-03-25'],
    ['校外教學', ['m3'], '2027-04-09', '2027-04-09'],
  ]);
});

test('點選不確定的項目後才執行', () => {
  const doc = familyDoc(4);
  const plan = planImage(askMock(doc, ''), ctx(doc));
  const after = applyOps(doc, plan.ops).doc;
  const one = planFromAI({ understood: true, ops: [plan.options[1].op], assumptions: [] }, ctx(after));
  const final = applyOps(after, one.ops).doc;
  assert.deepEqual(final.items.at(-1).when, { type: 'once', start: '2027-05-12', end: '2027-05-14', precision: 'day' });
  assert.equal(final.items.length, 3);
});

test('同一張圖傳兩次不會重複新增', () => {
  const doc = familyDoc(4);
  const first = planImage(askMock(doc, ''), ctx(doc));
  let after = applyOps(doc, first.ops).doc;
  for (const o of first.options) after = applyOps(after, planFromAI({ understood: true, ops: [o.op], assumptions: [] }, ctx(after)).ops).doc;
  assert.throws(() => planImage(askMock(after, ''), ctx(after)), /先前都已經記過了/);
});

test('只有不確定的項目：不做任何變更，只列出選項', () => {
  const doc = familyDoc(4);
  const plan = planImage(askMock(doc, '模擬只有選項'), ctx(doc));
  assert.equal(plan.ops.length, 0);
  assert.equal(plan.options.length, 1);
});

test('圖片裡找不到事項：丟出錯誤、不做變更', () => {
  const doc = familyDoc(4);
  assert.throws(() => planImage(askMock(doc, '模擬空白'), ctx(doc)), PlanError);
  assert.throws(() => planImage(null, ctx(doc)), PlanError);
  assert.throws(() => planImage({ understood: true, ops: [], options: [], assumptions: [] }, ctx(doc)), PlanError);
});

test('數量上限、同一張圖內的重複、惡意內容', () => {
  const doc = familyDoc(4);
  const many = Array.from({ length: 40 }, (_, i) => add('活動' + i, { month: 1 + (i % 12), day: 1 + (i % 28) }));
  const plan = planImage({ understood: true, ops: many, options: [], assumptions: [] }, ctx(doc));
  assert.equal(plan.ops.length, 30);
  assert.match(plan.notes.join('；'), /有 10 筆讀不清楚，已略過/);

  const dup = planImage({ understood: true, ops: [add('段考', { month: 3, day: 1 }), add('段考', { month: 3, day: 1 })], options: [{ reason: 'x', op: add('段考', { month: 3, day: 1 }) }], assumptions: [] }, ctx(doc));
  assert.equal(dup.ops.length, 1);
  assert.equal(dup.options.length, 0);

  const evil = planImage({
    understood: true, assumptions: ['<b>x</b>'],
    ops: [add('<script>alert(1)</script>', { month: 3, day: 2 }), add('不存在的人', { month: 3, day: 3 }, { scope: 'members', member_ids: ['m9'] }),
      { action: 'delete', target_id: 'i_notexist', title: '', who: { scope: 'unchanged', member_ids: [] }, when: {} }],
    options: Array.from({ length: 12 }, (_, i) => ({ reason: 'r'.repeat(100), op: add('選項' + i, { month: 6, day: 1 + i }) })),
  }, ctx(doc));
  assert.equal(evil.ops.length, 1); // 標題只是純文字，照樣當文字存；其餘兩筆不合格
  assert.equal(evil.skipped, 2);
  assert.equal(evil.options.length, 8);
  assert.ok(evil.options.every((o) => o.reason.length <= 24));
});

test('送給 AI 的說明不含生日', () => {
  const doc = familyDoc(4);
  const msg = imageMessage(doc, 'm3', TODAY, '這是成員3的行事曆');
  for (const m of doc.members) assert.ok(!msg.includes(m.birth));
  assert.match(msg, /<note>\n這是成員3的行事曆\n<\/note>/);
});
