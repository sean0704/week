import test from 'node:test';
import assert from 'node:assert/strict';
import { occurrences, remainingCount, upcoming, cellMarks, yearMarks, itemsInRange, MARK } from '../../js/core/expand.js';
import { cellOf } from '../../js/core/dates.js';
import { familyDoc, item, once, yearly, member } from '../fixtures/docs.mjs';

const TODAY = '2026-12-21';
const m1 = member(1, '1980-03-15');

test('每 3 年：標到預計壽命為止', () => {
  const it = item('aaaaaa', '健康檢查', ['m1'], yearly(3, { kind: 'month', month: 12 }, TODAY));
  const occ = occurrences(it, TODAY, '2300-12-31', m1);
  assert.equal(occ[0].start, '2026-12-01');
  assert.equal(occ[1].start, '2029-12-01');
  assert.equal(occ.at(-1).start, '2059-12-01');
  assert.equal(occ.length, 12);
  assert.equal(remainingCount(it, m1, TODAY), 11, '進行中的那次不算「還有」');
});

test('每年寒假：今年的已過就從明年開始', () => {
  const it = item('bbbbbb', '出國', ['m1'], yearly(1, { kind: 'season', season: 'winter_break' }, TODAY));
  const occ = occurrences(it, TODAY, '2300-12-31', m1);
  assert.deepEqual([occ[0].start, occ[0].end], ['2027-01-21', '2027-02-10']);
  assert.equal(occ.at(-1).start, '2060-01-21');
  assert.equal(remainingCount(it, m1, TODAY), 34);
});

test('每月 31 日：月底對齊且不累積偏移', () => {
  const it = item('cccccc', '繳費', ['m1'], { type: 'recur', every: 1, unit: 'month', anchor: { kind: 'day', day: 31 }, from: '2027-01-01', until: '2028-03-31', durationDays: 1 });
  const s = occurrences(it, '2027-01-01', '2028-12-31').map((o) => o.start);
  assert.deepEqual(s.slice(0, 5), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  assert.equal(s[13], '2028-02-29');
  assert.equal(s.at(-1), '2028-03-31');
});

test('每 6 個月與每 2 週', () => {
  const half = item('dddddd', '洗牙', ['m1'], { type: 'recur', every: 6, unit: 'month', anchor: { kind: 'day', day: 21 }, from: TODAY, until: null, durationDays: 1 });
  assert.deepEqual(occurrences(half, TODAY, '2028-01-01').map((o) => o.start), ['2026-12-21', '2027-06-21', '2027-12-21']);
  const wk = item('eeeeee', '回診', ['m1'], { type: 'recur', every: 2, unit: 'week', anchor: { kind: 'weekday', weekday: 3 }, from: TODAY, until: null, durationDays: 1 });
  assert.deepEqual(occurrences(wk, TODAY, '2027-01-31').map((o) => o.start), ['2026-12-23', '2027-01-06', '2027-01-20']);
  assert.deepEqual(occurrences(wk, '2027-01-07', '2027-01-31').map((o) => o.start), ['2027-01-20']);
});

test('2/29 的年度事件在非閏年落在 2/28', () => {
  const it = item('ffffff', '紀念日', ['m1'], yearly(1, { kind: 'date', month: 2, day: 29 }, '2027-01-01'));
  assert.deepEqual(occurrences(it, '2027-01-01', '2029-12-31').map((o) => o.start), ['2027-02-28', '2028-02-29', '2029-02-28']);
});

test('skip 與 done', () => {
  const it = item('gggggg', '出國', ['m1'], yearly(1, { kind: 'date', month: 5, day: 1 }, '2027-01-01'), { skip: ['2028-05-01'], done: ['2027-05-01'] });
  assert.deepEqual(occurrences(it, '2027-01-01', '2029-12-31').map((o) => o.start), ['2027-05-01', '2029-05-01']);
  const doc = { ...familyDoc(1), items: [it] };
  const up = upcoming(doc, '2027-04-01', 60);
  assert.equal(up.length, 1);
  assert.equal(up[0].done, true);
});

test('里程碑依各成員生日推算', () => {
  const doc = familyDoc(2);
  doc.items.push(item('hhhhhh', '退休', ['m1', 'm2'], { type: 'age', age: 60 }));
  const rows = itemsInRange(doc, null, '2040-01-01', '2043-01-01');
  assert.deepEqual(rows.map((r) => [r.start, r.members]), [['2040-03-15', ['m1']], ['2042-07-01', ['m2']]]);
});

test('全家事項：各成員分別計算剩餘次數，且不超過各自壽命', () => {
  const doc = familyDoc(4);
  doc.items.push(item('iiiiii', '全家旅行', 'family', yearly(1, { kind: 'month', month: 7 }, TODAY)));
  const up = upcoming(doc, '2027-06-25', 30);
  assert.equal(up.length, 1);
  assert.deepEqual(up[0].members, ['m1', 'm2', 'm3', 'm4']);
  assert.equal(up[0].remaining.m1, 2059 - 2027 + 1);
  assert.equal(up[0].remaining.m4, 2096 - 2027 + 1);
  // 選單一成員時只看他的
  assert.deepEqual(upcoming(doc, '2027-06-25', 30, 'm3')[0].members, ['m3']);
});

test('跨週與跨歲的事件會標記所有涵蓋的格子', () => {
  const doc = familyDoc(1);
  doc.items.push(item('jjjjjj', '長途旅行', ['m1'], once('2027-03-10', '2027-03-20')));
  const marks = cellMarks(doc, doc.members[0]);
  const a = cellOf('1980-03-15', '2027-03-10'), b = cellOf('1980-03-15', '2027-03-20');
  assert.deepEqual([a, b], [{ row: 46, col: 51 }, { row: 47, col: 0 }]);
  assert.equal(marks.get(46 * 52 + 51), MARK.once);
  assert.equal(marks.get(47 * 52 + 0), MARK.once);
  assert.equal(marks.size, 2);
  const ym = yearMarks(doc, doc.members[0]);
  assert.deepEqual([...ym.keys()], [2027 * 52 + 9, 2027 * 52 + 10, 2027 * 52 + 11]);
});

test('出生前與壽命後的發生不會出現在該成員的格子上', () => {
  const doc = familyDoc(4);
  doc.items.push(item('kkkkkk', '舊事', 'family', once('2012-05-01')));
  assert.deepEqual(itemsInRange(doc, null, '2012-01-01', '2012-12-31')[0].members, ['m1', 'm2', 'm3']);
});
