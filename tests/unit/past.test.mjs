// 過去的事：解析、顯示在過去的格子、回顧清單。
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveWhen } from '../../js/core/resolve.js';
import { toSpec, planFromAI } from '../../js/ai/validate.js';
import { applyOps } from '../../js/core/ops.js';
import { cellMarks, pastEvents, upcoming, MARK } from '../../js/core/expand.js';
import { cellOf } from '../../js/core/dates.js';
import { familyDoc, aiOp, item, once } from '../fixtures/docs.mjs';

const TODAY = '2026-12-21';
const when = (w) => resolveWhen(toSpec({ ...aiOp('add', { when: { type: 'once', ...w } }).when }), TODAY);
let n = 0;
const ctx = (doc, selected = 'm1') => ({ doc, selected, today: TODAY, newId: () => 'i_past' + String(++n).padStart(4, '0') });

test('有年份的過去日期照樣記下', () => {
  assert.deepEqual(when({ year_ref: 'absolute', year_value: 2008, month: 5, day: 20, tense: 'past' }).when, { type: 'once', start: '2008-05-20', end: '2008-05-20', precision: 'day' });
  assert.deepEqual(when({ year_ref: 'offset', year_value: -3, month: 7, tense: 'past' }).when, { type: 'once', start: '2023-07-01', end: '2023-07-31', precision: 'month' });
  assert.deepEqual(when({ year_ref: 'absolute', year_value: 1999, tense: 'past' }).when, { type: 'once', start: '1999-01-01', end: '1999-12-31', precision: 'year' });
});

test('沒說年份：已發生的事取最近一次，並說明假設', () => {
  const a = when({ month: 3, tense: 'past' });
  assert.equal(a.when.start, '2026-03-01');
  assert.match(a.notes.join(), /當作今年（2026）/);
  // 今年的 12/25 還沒到 → 去年
  const b = when({ month: 12, day: 25, tense: 'past' });
  assert.equal(b.when.start, '2025-12-25');
  assert.match(b.notes.join(), /當作去年（2025）/);
  // 只說幾號：這個月的 28 號還沒到 → 上個月
  assert.equal(when({ day: 28, tense: 'past' }).when.start, '2026-11-28');
  assert.equal(when({ day: 5, tense: 'past' }).when.start, '2026-12-05');
  assert.equal(when({ season: 'summer_break', tense: 'past' }).when.start, '2026-07-01');
  assert.equal(when({ month: 1, part: 'late', tense: 'past' }).when.end, '2026-01-31');
});

test('沒有標示過去時，行為與原本相同（取下一次）', () => {
  assert.equal(when({ month: 3 }).when.start, '2027-03-01');
  assert.equal(when({ month: 3, tense: 'future' }).when.start, '2027-03-01');
  assert.equal(when({ day: 5 }).when.start, '2027-01-05');
});

test('全家的往事：標在當時已出生成員的過去格子上，還沒出生的成員不受影響', () => {
  const doc = familyDoc(4); // m1 1980、m2 1982、m3 2010、m4 2016
  const plan = planFromAI({ understood: true, assumptions: [], ops: [
    aiOp('add', { title: '結婚', who: { scope: 'family', member_ids: [] }, when: { type: 'once', year_ref: 'absolute', year_value: 2008, month: 5, day: 20, tense: 'past' } }),
    aiOp('add', { title: '成員3出生', who: { scope: 'family', member_ids: [] }, when: { type: 'once', year_ref: 'absolute', year_value: 2010, month: 2, day: 28, tense: 'past' } }),
  ] }, ctx(doc));
  assert.deepEqual(plan.lines, ['新增「結婚」・全家・2008/5/20', '新增「成員3出生」・全家・2010/2/28']);
  const after = applyOps(doc, plan.ops).doc;
  const [m1, , m3, m4] = after.members;
  const idx = (m, d) => { const c = cellOf(m.birth, d); return c.row * 52 + c.col; };
  const marks1 = cellMarks(after, m1);
  assert.ok(marks1.get(idx(m1, '2008-05-20')) & MARK.once);
  assert.ok(marks1.get(idx(m1, '2010-02-28')) & MARK.once);
  assert.equal(cellOf(m1.birth, '2008-05-20').row, 28); // 28 歲那一列
  const marks3 = cellMarks(after, m3);
  assert.equal(marks3.size, 1); // 只有自己出生那一格
  assert.ok(marks3.get(0) & MARK.once);
  assert.equal(cellMarks(after, m4).size, 0);
});

test('回顧清單：只列已過去的單次事項與里程碑，由近到遠；近期清單不受影響', () => {
  const doc = familyDoc(4);
  doc.items.push(
    item('wed001', '結婚', 'family', once('2008-05-20')),
    item('grad01', '畢業', ['m1'], once('2002-06-15')),
    item('mile01', '成年', ['m1'], { type: 'age', age: 18 }),
    item('mile02', '退休', ['m1'], { type: 'age', age: 65 }),
    item('soon01', '出國', ['m1'], once('2027-01-25', '2027-01-31')),
    item('yest01', '昨天的事', ['m2'], once('2026-12-20')),
    item('now001', '今天的事', ['m1'], once('2026-12-21')),
  );
  assert.deepEqual(pastEvents(doc, TODAY, 'family').map((r) => r.item.title), ['昨天的事', '結婚', '畢業', '成年']);
  assert.deepEqual(pastEvents(doc, TODAY, 'm1').map((r) => [r.item.title, r.start]), [['結婚', '2008-05-20'], ['畢業', '2002-06-15'], ['成年', '1998-03-15']]);
  assert.deepEqual(pastEvents(doc, TODAY, 'm3').map((r) => r.item.title), []); // 2010 年出生，結婚時還沒出生
  assert.deepEqual(upcoming(doc, TODAY, 366, 'm1').map((r) => r.item.title), ['今天的事', '出國']);
  assert.deepEqual(pastEvents(familyDoc(0), TODAY), []);
});
