import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, OpError, newItemId, defaultMemberName } from '../../js/core/ops.js';
import { emptyDoc, validateDoc } from '../../js/core/schema.js';
import { familyDoc, item, once, yearly } from '../fixtures/docs.mjs';

const strip = (doc) => ({ ...doc, nextMemberSeq: 0 });
const throwsCode = (fn, code) => assert.throws(fn, (e) => e instanceof OpError && e.code === code);

function seeded() {
  const doc = familyDoc(3);
  doc.items.push(
    item('solo01', '健檢', ['m2'], once('2027-03-01', '2027-03-31', 'month')),
    item('pair01', '聚餐', ['m1', 'm2'], once('2027-05-05')),
    item('fam001', '出國', 'family', yearly(1, { kind: 'season', season: 'winter_break' }, '2026-12-21')),
    item('mile01', '退休', ['m2'], { type: 'age', age: 60 }),
    item('other1', '考試', ['m3'], once('2027-06-01'), { done: ['2027-06-01'] }),
  );
  assert.equal(validateDoc(doc), null);
  return doc;
}

test('新增 1 到 4 位成員，第 5 位被拒', () => {
  let doc = emptyDoc();
  for (let n = 1; n <= 4; n++) {
    assert.equal(defaultMemberName(doc), '成員' + n);
    doc = applyOps(doc, [{ t: 'member.add', member: { birth: `19${80 + n}-01-0${n}` } }]).doc;
    assert.equal(doc.members.length, n);
    assert.equal(doc.members[n - 1].id, 'm' + n);
    assert.equal(doc.members[n - 1].name, '成員' + n);
  }
  assert.equal(new Set(doc.members.map((m) => m.color)).size, 4);
  throwsCode(() => applyOps(doc, [{ t: 'member.add', member: { birth: '2000-01-01' } }]), 'invalid');
});

test('成員編號不重複使用；預設名稱取最小空號', () => {
  let doc = familyDoc(3);
  doc = applyOps(doc, [{ t: 'member.remove', id: 'm2' }]).doc;
  assert.equal(defaultMemberName(doc), '成員2');
  doc = applyOps(doc, [{ t: 'member.add', member: { birth: '1990-01-01' } }]).doc;
  assert.deepEqual(doc.members.map((m) => m.id), ['m1', 'm3', 'm4']);
  assert.equal(doc.members[2].name, '成員2');
});

test('改稱呼與別名不影響既有事項', () => {
  const doc = seeded();
  const r = applyOps(doc, [{ t: 'member.update', id: 'm2', set: { name: '甲', aliases: ['乙', '丙'] } }]);
  assert.deepEqual(r.doc.items, doc.items);
  assert.equal(r.doc.members[1].name, '甲');
  assert.deepEqual(applyOps(r.doc, r.inverse).doc, doc);
});

test('移除成員：連帶處理事項，並可一次復原', () => {
  const doc = seeded();
  const r = applyOps(doc, [{ t: 'member.remove', id: 'm2' }]);
  assert.deepEqual(r.doc.items.map((i) => i.id), ['i_pair01', 'i_fam001', 'i_other1']);
  assert.deepEqual(r.doc.items[0].who, ['m1']);
  assert.equal(r.doc.items[1].who, 'family');
  assert.equal(validateDoc(r.doc), null);
  const back = applyOps(r.doc, r.inverse).doc;
  assert.deepEqual(strip(back), strip(doc));
  assert.deepEqual(back.members, doc.members);
});

test('至少保留一位成員', () => {
  throwsCode(() => applyOps(familyDoc(1), [{ t: 'member.remove', id: 'm1' }]), 'invalid');
});

test('每種 op 的 inverse 都能完全還原', () => {
  const doc = seeded();
  const cases = [
    [{ t: 'item.add', item: { id: newItemId(), title: '新事項', who: 'family', when: once('2028-01-01') } }],
    [{ t: 'item.update', id: 'i_solo01', rev: 1, set: { title: '健康檢查', who: ['m1', 'm2'] } }],
    [{ t: 'item.update', id: 'i_other1', rev: 1, set: { when: once('2027-07-01') } }],
    [{ t: 'item.remove', id: 'i_pair01', rev: 1 }],
    [{ t: 'item.done', id: 'i_fam001', key: '2027-01-21', on: true }],
    [{ t: 'item.done', id: 'i_other1', key: '2027-06-01', on: false }],
    [{ t: 'item.skip', id: 'i_fam001', key: '2028-01-21', on: true }],
    [{ t: 'member.update', id: 'm3', set: { birth: '2011-11-11', lifespan: 90, color: 'c8' } }],
    [{ t: 'member.add', member: { birth: '2020-02-29', name: '小' } }],
    [{ t: 'member.remove', id: 'm1' }],
    [{ t: 'doc.replace', doc: familyDoc(2) }],
    [
      { t: 'item.add', item: { id: 'i_multi001', title: '甲', who: ['m1'], when: once('2028-01-01') } },
      { t: 'item.update', id: 'i_multi001', set: { title: '乙' } },
      { t: 'item.remove', id: 'i_solo01' },
      { t: 'member.remove', id: 'm3' },
      { t: 'item.done', id: 'i_fam001', key: '2027-01-21' },
    ],
  ];
  for (const ops of cases) {
    const r = applyOps(doc, ops);
    assert.notDeepEqual(strip(r.doc), strip(doc), JSON.stringify(ops));
    const back = applyOps(r.doc, r.inverse).doc;
    assert.deepEqual(strip(back), strip(doc), JSON.stringify(ops));
    assert.equal(validateDoc(back), null);
  }
});

test('改時間會清掉舊的完成紀錄，復原時還原', () => {
  const doc = seeded();
  const r = applyOps(doc, [{ t: 'item.update', id: 'i_other1', set: { when: once('2027-07-01') } }]);
  assert.deepEqual(r.doc.items.at(-1).done, []);
  assert.deepEqual(applyOps(r.doc, r.inverse).doc.items.at(-1).done, ['2027-06-01']);
});

test('全有或全無：其中一個 op 失敗則原資料不變', () => {
  const doc = seeded();
  const snapshot = JSON.stringify(doc);
  throwsCode(() => applyOps(doc, [
    { t: 'item.remove', id: 'i_solo01' },
    { t: 'item.update', id: 'i_nope0000', set: { title: 'x' } },
  ]), 'conflict');
  assert.equal(JSON.stringify(doc), snapshot);
});

test('衝突偵測：rev 不符或已被刪除', () => {
  const doc = seeded();
  const a = applyOps(doc, [{ t: 'item.update', id: 'i_solo01', rev: 1, set: { title: '甲改的' } }]).doc;
  throwsCode(() => applyOps(a, [{ t: 'item.update', id: 'i_solo01', rev: 1, set: { title: '乙改的' } }]), 'conflict');
  throwsCode(() => applyOps(a, [{ t: 'item.remove', id: 'i_solo01', rev: 1 }]), 'conflict');
  const gone = applyOps(doc, [{ t: 'item.remove', id: 'i_solo01' }]).doc;
  throwsCode(() => applyOps(gone, [{ t: 'item.update', id: 'i_solo01', rev: 1, set: { title: 'x' } }]), 'conflict');
  // 不同事項互不影響
  const b = applyOps(a, [{ t: 'item.update', id: 'i_pair01', rev: 1, set: { title: '乙改別筆' } }]).doc;
  assert.equal(b.items[0].title, '甲改的');
  assert.equal(b.items[1].title, '乙改別筆');
});

test('復原時若之後又被改過，回報衝突而不是蓋掉', () => {
  const doc = seeded();
  const r = applyOps(doc, [{ t: 'item.update', id: 'i_solo01', rev: 1, set: { title: '第一次' } }]);
  const later = applyOps(r.doc, [{ t: 'item.update', id: 'i_solo01', set: { title: '別人又改' } }]).doc;
  throwsCode(() => applyOps(later, r.inverse), 'conflict');
});

test('不合格的資料被拒絕', () => {
  const doc = seeded();
  const bad = [
    [{ t: 'item.add', item: { id: 'i_bad00001', title: '', who: 'family', when: once('2028-01-01') } }],
    [{ t: 'item.add', item: { id: 'i_bad00001', title: 'x', who: ['m9'], when: once('2028-01-01') } }],
    [{ t: 'item.add', item: { id: 'i_bad00001', title: 'x', who: 'family', when: once('2028-02-30') } }],
    [{ t: 'item.add', item: { id: 'i_bad00001', title: 'x', who: 'family', when: { type: 'age', age: 60 } } }],
    [{ t: 'item.add', item: { id: '<script>', title: 'x', who: 'family', when: once('2028-01-01') } }],
    [{ t: 'item.update', id: 'i_solo01', set: { rev: 99 } }],
    [{ t: 'member.update', id: 'm1', set: { birth: 'nope' } }],
    [{ t: 'member.update', id: 'm1', set: { lifespan: 500 } }],
    [{ t: 'member.update', id: 'm1', set: { id: 'm7' } }],
    [{ t: 'unknown' }],
    [],
  ];
  for (const ops of bad) throwsCode(() => applyOps(doc, ops), 'invalid');
});

test('標題與備註會去除控制字元並截長', () => {
  const doc = familyDoc(1);
  const r = applyOps(doc, [{ t: 'item.add', item: { id: 'i_clean001', title: '  出\u0000國\n' + '長'.repeat(100), who: 'family', when: once('2028-01-01') } }]);
  assert.equal(r.doc.items[0].title.length, 60);
  assert.ok(r.doc.items[0].title.startsWith('出 國 長'));
});

test('匯出再匯入：內容完全相同；壞檔被拒', () => {
  const doc = seeded();
  const exported = JSON.parse(JSON.stringify(doc));
  const r = applyOps(familyDoc(1), [{ t: 'doc.replace', doc: exported }]);
  assert.deepEqual(r.doc, doc);
  for (const broken of [null, {}, { ...doc, schema: 2 }, { ...doc, extra: 1 }, { ...doc, members: [...doc.members, ...doc.members] }, { ...doc, items: [{ ...doc.items[0], who: ['m9'] }] }]) {
    throwsCode(() => applyOps(familyDoc(1), [{ t: 'doc.replace', doc: broken }]), 'invalid');
  }
});
