import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../../js/core/dates.js';

test('日序數往返與已知日期', () => {
  assert.equal(D.dn('1970-01-01'), 0);
  assert.equal(D.dn('2000-03-01'), 11017);
  for (let n = -30000; n < 60000; n += 37) assert.equal(D.dn(D.ds(n)), n);
  assert.equal(D.addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(D.addDays('2023-02-28', 1), '2023-03-01');
  assert.equal(D.addDays('2026-12-31', 1), '2027-01-01');
});

test('星期：1=週一', () => {
  assert.equal(D.weekday('2026-12-21'), 1);
  assert.equal(D.weekday('2026-12-27'), 7);
  assert.equal(D.weekday('1970-01-01'), 4);
});

test('日期驗證', () => {
  assert.ok(D.isValidDate('2024-02-29'));
  assert.ok(!D.isValidDate('2023-02-29'));
  assert.ok(!D.isValidDate('2023-2-9'));
  assert.ok(!D.isValidDate('2023-13-01'));
  assert.ok(!D.isValidDate(20230101));
});

test('今天取裝置當地日期，不受時區換算影響', () => {
  assert.equal(D.todayLocal(new Date(2026, 11, 31, 23, 59, 59)), '2026-12-31');
  assert.equal(D.todayLocal(new Date(2027, 0, 1, 0, 0, 0)), '2027-01-01');
});

test('2/29 生日在非閏年以 2/28 計', () => {
  assert.equal(D.birthdayIn('2000-02-29', 1), '2001-02-28');
  assert.equal(D.birthdayIn('2000-02-29', 4), '2004-02-29');
  assert.equal(D.ageOn('2000-02-29', '2001-02-27'), 0);
  assert.equal(D.ageOn('2000-02-29', '2001-02-28'), 1);
  assert.equal(D.ageOn('2000-02-29', '2004-02-28'), 3);
  assert.equal(D.ageOn('2000-02-29', '2004-02-29'), 4);
});

test('每列固定 52 格，第 52 格吸收剩餘 8 或 9 天', () => {
  for (const birth of ['1980-03-15', '2000-02-29', '1999-12-31', '2001-01-01', '2004-03-01']) {
    for (let row = 0; row < 90; row++) {
      const first = D.cellRange(birth, row, 0);
      assert.equal(first.start, D.birthdayIn(birth, row));
      const last = D.cellRange(birth, row, 51);
      assert.equal(D.addDays(last.end, 1), D.birthdayIn(birth, row + 1));
      const len = D.diffDays(last.end, last.start) + 1;
      assert.ok(len === 8 || len === 9, `row ${row} len ${len}`);
      for (let col = 0; col < 51; col++) {
        const r = D.cellRange(birth, row, col);
        assert.equal(D.diffDays(r.end, r.start), 6);
      }
    }
  }
});

test('每個日期恰好對應一格，且與格子範圍一致', () => {
  const birth = '1980-03-15';
  let prev = -1;
  for (let n = D.dn(birth); n < D.dn(birth) + 366 * 12; n++) {
    const date = D.ds(n);
    const c = D.cellOf(birth, date);
    assert.ok(c.col >= 0 && c.col <= 51);
    const r = D.cellRange(birth, c.row, c.col);
    assert.ok(r.start <= date && date <= r.end, date);
    const idx = c.row * 52 + c.col;
    assert.ok(idx === prev || idx === prev + 1, date);
    prev = idx;
  }
});

test('跨歲：生日當天進入新的一列第 1 格', () => {
  assert.deepEqual(D.cellOf('1980-03-15', '2027-03-14'), { row: 46, col: 51 });
  assert.deepEqual(D.cellOf('1980-03-15', '2027-03-15'), { row: 47, col: 0 });
});

test('人生統計', () => {
  const s = D.lifeStats('1980-03-15', 80, '1980-03-15');
  assert.deepEqual([s.total, s.passed, s.remaining], [4160, 0, 4159]);
  const t = D.lifeStats('1980-03-15', 80, '2027-03-22');
  assert.equal(t.passed, 47 * 52 + 1);
  assert.equal(t.passed + t.remaining + 1, 4160);
  const end = D.lifeStats('1980-03-15', 80, D.lifeEnd('1980-03-15', 80));
  assert.deepEqual([end.passed, end.remaining, end.over], [4159, 0, 0]);
  const over = D.lifeStats('1980-03-15', 80, '2060-03-15');
  assert.deepEqual([over.passed, over.remaining, over.over], [4160, 0, 1]);
  assert.equal(D.lifeStats('2030-01-01', 80, '2026-01-01').passed, 0);
});

test('預計壽命最後一天是該歲數生日前一天', () => {
  assert.equal(D.lifeEnd('1980-03-15', 80), '2060-03-14');
  assert.equal(D.lifeEnd('2000-02-29', 80), '2080-02-28');
  assert.equal(D.lifeEnd('2000-02-29', 81), '2081-02-27');
});

test('西元年格子：1/1 起算、52 格', () => {
  assert.deepEqual(D.yearCell('2027-01-01'), { year: 2027, col: 0 });
  assert.deepEqual(D.yearCell('2027-12-31'), { year: 2027, col: 51 });
  assert.deepEqual(D.yearCell('2028-12-31'), { year: 2028, col: 51 });
  assert.equal(D.yearCellRange(2028, 51).end, '2028-12-31');
});

test('月底對齊與旬', () => {
  assert.equal(D.clampDate(2027, 2, 31), '2027-02-28');
  assert.equal(D.clampDate(2028, 2, 31), '2028-02-29');
  assert.equal(D.clampDate(2027, 4, 31), '2027-04-30');
  assert.deepEqual(D.partRange(2027, 1, 'late', 0), { start: '2027-01-25', end: '2027-01-31' });
  assert.deepEqual(D.partRange(2027, 1, 'late', 7), { start: '2027-01-25', end: '2027-01-31' });
  assert.deepEqual(D.partRange(2027, 2, 'late', 0), { start: '2027-02-22', end: '2027-02-28' });
  assert.deepEqual(D.partRange(2027, 1, 'late', 10), { start: '2027-01-22', end: '2027-01-31' });
  assert.deepEqual(D.partRange(2027, 12, 'late', 3), { start: '2027-12-25', end: '2027-12-27' });
  assert.deepEqual(D.partRange(2027, 2, 'early', 0), { start: '2027-02-01', end: '2027-02-10' });
  assert.deepEqual(D.partRange(2027, 2, 'mid', 5), { start: '2027-02-11', end: '2027-02-15' });
});

test('寒暑假與跨年的冬天', () => {
  assert.deepEqual(D.seasonWindow('winter_break', 2027), { start: '2027-01-21', end: '2027-02-10' });
  assert.deepEqual(D.seasonWindow('summer_break', 2027), { start: '2027-07-01', end: '2027-08-31' });
  assert.deepEqual(D.seasonWindow('winter', 2027), { start: '2027-12-01', end: '2028-02-29' });
});
