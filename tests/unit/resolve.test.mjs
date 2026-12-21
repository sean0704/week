import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveWhen, describeWhen } from '../../js/core/resolve.js';
import { validateWhen } from '../../js/core/schema.js';
import { toSpec } from '../../js/ai/validate.js';
import { W0 } from '../fixtures/docs.mjs';

const TODAY = '2026-12-21'; // 週一
const R = (w, today = TODAY) => {
  const r = resolveWhen(toSpec({ ...W0, ...w }), today);
  assert.equal(validateWhen(r.when), null);
  return r;
};

test('明年一月底出國七天', () => {
  const r = R({ type: 'once', year_ref: 'offset', year_value: 1, month: 1, part: 'late', duration_days: 7 });
  assert.deepEqual(r.when, { type: 'once', start: '2027-01-25', end: '2027-01-31', precision: 'part' });
  assert.deepEqual(r.notes, []);
});

test('一月底（沒說年份）→ 下一個還沒過的一月，並說明假設', () => {
  const r = R({ type: 'once', month: 1, part: 'late', duration_days: 7 });
  assert.equal(r.when.start, '2027-01-25');
  assert.match(r.notes[0], /明年/);
  // 一月中說「一月底」→ 今年
  const r2 = R({ type: 'once', month: 1, part: 'late' }, '2027-01-10');
  assert.equal(r2.when.start, '2027-01-25');
  assert.deepEqual(r2.notes, []);
});

test('只說月份 → 整個月', () => {
  const r = R({ type: 'once', month: 3 });
  assert.deepEqual(r.when, { type: 'once', start: '2027-03-01', end: '2027-03-31', precision: 'month' });
  assert.equal(describeWhen(r.when), '2027 年 3 月');
  assert.equal(R({ type: 'once', month: 12 }).when.start, '2026-12-01', '本月還沒過完就是今年');
});

test('月底日期：2 月 30 日取月底', () => {
  assert.equal(R({ type: 'once', year_ref: 'absolute', year_value: 2027, month: 2, day: 30 }).when.start, '2027-02-28');
  assert.equal(R({ type: 'once', year_ref: 'absolute', year_value: 2028, month: 2, day: 30 }).when.start, '2028-02-29');
});

test('跨年：12/30 出國五天', () => {
  const r = R({ type: 'once', month: 12, day: 30, duration_days: 5 });
  assert.deepEqual([r.when.start, r.when.end], ['2026-12-30', '2027-01-03']);
  assert.equal(describeWhen(r.when), '2026/12/30–2027/1/3');
});

test('相對時間', () => {
  assert.equal(R({ type: 'once', relative_unit: 'day', relative_amount: 3 }).when.start, '2026-12-24');
  assert.equal(R({ type: 'once', relative_unit: 'week', relative_amount: 1, weekday: 3 }).when.start, '2026-12-30');
  assert.deepEqual(R({ type: 'once', relative_unit: 'week', relative_amount: 1 }).when, { type: 'once', start: '2026-12-28', end: '2027-01-03', precision: 'part' });
  assert.equal(R({ type: 'once', relative_unit: 'month', relative_amount: 1 }).when.start, '2027-01-01');
  assert.equal(R({ type: 'once', relative_unit: 'month', relative_amount: 2, day: 5 }).when.start, '2027-02-05');
  assert.equal(R({ type: 'once', relative_unit: 'year', relative_amount: 1 }).when.precision, 'year');
});

test('只說幾號：本月過了就下個月', () => {
  assert.equal(R({ type: 'once', day: 25 }).when.start, '2026-12-25');
  assert.equal(R({ type: 'once', day: 5 }).when.start, '2027-01-05');
});

test('寒假、過去的年份、完全沒說時間', () => {
  assert.deepEqual(R({ type: 'once', season: 'winter_break' }).when, { type: 'once', start: '2027-01-21', end: '2027-02-10', precision: 'season' });
  assert.equal(R({ type: 'once', year_ref: 'absolute', year_value: 2015, month: 6, day: 6 }).when.start, '2015-06-06');
  const none = R({ type: 'once' });
  assert.equal(none.when.start, TODAY);
  assert.match(none.notes[0], /今天/);
});

test('週期', () => {
  const a = R({ type: 'recurring', every: 3, unit: 'year' });
  assert.deepEqual(a.when, { type: 'recur', every: 3, unit: 'year', anchor: { kind: 'month', month: 12 }, from: TODAY, until: null, durationDays: 1 });
  assert.equal(describeWhen(a.when), '每 3 年・12 月');
  assert.equal(a.notes.length, 1);
  const b = R({ type: 'recurring', every: 1, unit: 'year', season: 'winter_break' });
  assert.equal(describeWhen(b.when), '每年・寒假');
  assert.deepEqual(b.notes, []);
  assert.equal(describeWhen(R({ type: 'recurring', every: 6, unit: 'month' }).when), '每 6 個月・21 日');
  assert.equal(describeWhen(R({ type: 'recurring', every: 1, unit: 'month', day: 5 }).when), '每月・5 日');
  assert.equal(describeWhen(R({ type: 'recurring', every: 1, unit: 'week', weekday: 3 }).when), '每週・週三');
  assert.equal(R({ type: 'recurring', unit: 'year', year_ref: 'offset', year_value: 2, month: 5 }).when.from, '2028-01-01');
});

test('里程碑與不合格的輸入', () => {
  assert.deepEqual(R({ type: 'age', age: 60 }).when, { type: 'age', age: 60 });
  assert.throws(() => resolveWhen(toSpec({ ...W0, type: 'age', age: 300 }), TODAY));
  assert.equal(toSpec({ ...W0, type: 'none' }), null);
  assert.equal(toSpec({ ...W0, type: 'WHATEVER' }), null);
  // enum 大小寫不同也能接受
  assert.equal(toSpec({ ...W0, type: 'Once', part: 'LATE', month: 1 }).part, 'late');
});

test('結果與系統時區無關', () => {
  const r = R({ type: 'once', relative_unit: 'day', relative_amount: 1 }, '2027-03-13');
  assert.equal(r.when.start, '2027-03-14');
});
