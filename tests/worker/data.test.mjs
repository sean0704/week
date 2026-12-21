import test from 'node:test';
import assert from 'node:assert/strict';
import { call, reset, state, advance, login, cid, addMember, addItem, DAY } from './helpers.mjs';

async function setup() {
  await reset();
  const s = await login(true);
  const post = (path, body) => call('POST', path, { token: s.token, body });
  const r = await post('/commit', { commitId: cid(), label: '建立成員', ops: [addMember('1980-03-15'), addMember('1982-07-01')] });
  assert.equal(r.status, 200);
  return { token: s.token, post, get: (path) => call('GET', path, { token: s.token }) };
}

test('多人同時修改不同事項：兩者都保留', async () => {
  const { post, get } = await setup();
  await post('/commit', { commitId: cid(), ops: [addItem('aaaaaa01', '甲'), addItem('bbbbbb01', '乙')] });
  // 兩個裝置都停在第 2 版，各改一筆
  const [a, b] = await Promise.all([
    post('/commit', { commitId: cid(), baseVersion: 2, ops: [{ t: 'item.update', id: 'i_aaaaaa01', rev: 1, set: { title: '甲改' } }] }),
    post('/commit', { commitId: cid(), baseVersion: 2, ops: [{ t: 'item.update', id: 'i_bbbbbb01', rev: 1, set: { title: '乙改' } }] }),
  ]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  const doc = (await get('/doc')).data;
  assert.equal(doc.version, 4);
  assert.deepEqual(doc.doc.items.map((i) => i.title), ['甲改', '乙改']);
});

test('多人同時修改同一筆：後到的被拒絕，先存的不被蓋掉', async () => {
  const { post, get } = await setup();
  await post('/commit', { commitId: cid(), ops: [addItem('aaaaaa01', '原本')] });
  const results = await Promise.all(['一', '二', '三', '四', '五'].map((t) =>
    post('/commit', { commitId: cid(), baseVersion: 2, ops: [{ t: 'item.update', id: 'i_aaaaaa01', rev: 1, set: { title: t } }] })));
  const okOnes = results.filter((r) => r.status === 200);
  const conflicts = results.filter((r) => r.status === 409);
  assert.equal(okOnes.length, 1);
  assert.equal(conflicts.length, 4);
  const doc = (await get('/doc')).data;
  assert.equal(doc.version, 3);
  assert.equal(doc.doc.items[0].title, okOnes[0].data.doc.items[0].title);
  // 409 會附上最新資料，讓網頁更新畫面
  assert.equal(conflicts[0].data.error, 'conflict');
  assert.equal(conflicts[0].data.doc.items[0].title, doc.doc.items[0].title);
  // 一邊刪除、一邊修改
  const del = await post('/commit', { commitId: cid(), ops: [{ t: 'item.remove', id: 'i_aaaaaa01', rev: 2 }] });
  assert.equal(del.status, 200);
  const late = await post('/commit', { commitId: cid(), ops: [{ t: 'item.update', id: 'i_aaaaaa01', rev: 2, set: { title: '太晚' } }] });
  assert.equal(late.status, 409);
});

test('同一個 commitId 重送不會重複套用', async () => {
  const { post, get } = await setup();
  const id = cid();
  const body = { commitId: id, ops: [addItem('aaaaaa01', '只加一次')] };
  const rs = await Promise.all([post('/commit', body), post('/commit', body), post('/commit', body)]);
  assert.ok(rs.every((r) => r.status === 200));
  const doc = (await get('/doc')).data;
  assert.equal(doc.doc.items.length, 1);
  assert.equal(doc.version, 2);
});

test('不合格的變更被拒絕且不產生版本', async () => {
  const { post, get } = await setup();
  const bad = [
    { commitId: cid(), ops: [] },
    { commitId: cid(), ops: [{ t: 'doc.replace', doc: { schema: 1, nextMemberSeq: 1, members: [], items: [] } }] },
    { commitId: cid(), ops: [addItem('aaaaaa01', '')] },
    { commitId: cid(), ops: [addMember(), addMember(), addMember()] },
    { commitId: 'x', ops: [addItem('aaaaaa01', 'ok')] },
    { ops: [addItem('aaaaaa01', 'ok')] },
  ];
  for (const b of bad) assert.equal((await post('/commit', b)).status, 422, JSON.stringify(b).slice(0, 60));
  assert.equal((await call('POST', '/commit', { token: undefined, body: bad[0] })).status, 401);
  assert.equal((await get('/doc')).data.version, 1);
});

test('GET /doc?since：沒變化回 304', async () => {
  const { get } = await setup();
  assert.equal((await get('/doc?since=1')).status, 304);
  assert.equal((await get('/doc?since=0')).status, 200);
});

test('復原：一次還原整個指令；重複復原不會多做；之後被改過則回報衝突', async () => {
  const { post, get } = await setup();
  const id = cid();
  await post('/commit', { commitId: id, label: '一句話三件事', ops: [addItem('aaaaaa01', '甲'), addItem('bbbbbb01', '乙'), addItem('cccccc01', '丙')] });
  const u = await post('/undo', { commitId: id });
  assert.equal(u.status, 200);
  assert.deepEqual(u.data.doc.items, []);
  const again = await post('/undo', { commitId: id });
  assert.equal(again.data.duplicate, true);
  assert.equal((await get('/doc')).data.version, 3);
  const list = (await get('/versions')).data.versions;
  assert.equal(list[0].label, '復原：一句話三件事');
  assert.equal(list[1].undone, true);
  assert.equal(list[1].canUndo, false);
  // 復原也可以再復原（重做）
  const redo = await post('/undo', { commitId: list[0].commitId });
  assert.equal(redo.data.doc.items.length, 3);

  // 之後被別人改過 → 409，資料不變
  const id2 = cid();
  await post('/commit', { commitId: id2, ops: [{ t: 'item.update', id: 'i_aaaaaa01', set: { title: '我改的' } }] });
  await post('/commit', { commitId: cid(), ops: [{ t: 'item.update', id: 'i_aaaaaa01', set: { title: '別人又改' } }] });
  const conflict = await post('/undo', { commitId: id2 });
  assert.equal(conflict.status, 409);
  assert.equal((await get('/doc')).data.doc.items[0].title, '別人又改');
});

test('移除成員後復原：成員與他的事項都回來', async () => {
  const { post } = await setup();
  await post('/commit', { commitId: cid(), ops: [addItem('aaaaaa01', '他的', ['m2']), addItem('bbbbbb01', '兩人的', ['m1', 'm2']), addItem('cccccc01', '全家的')] });
  const id = cid();
  const rm = await post('/commit', { commitId: id, label: '移除成員', ops: [{ t: 'member.remove', id: 'm2' }] });
  assert.deepEqual(rm.data.doc.items.map((i) => i.title), ['兩人的', '全家的']);
  const u = await post('/undo', { commitId: id });
  assert.deepEqual(u.data.doc.members.map((m) => m.id), ['m1', 'm2']);
  assert.deepEqual(u.data.doc.items.map((i) => [i.title, i.who]), [['他的', ['m2']], ['兩人的', ['m1', 'm2']], ['全家的', 'family']]);
});

test('版本還原與再還原', async () => {
  const { post, get } = await setup();
  await post('/commit', { commitId: cid(), ops: [addItem('aaaaaa01', '重要的事')] });
  await post('/commit', { commitId: cid(), ops: [{ t: 'item.remove', id: 'i_aaaaaa01' }] });
  const old = await get('/versions/2');
  assert.equal(old.data.doc.items[0].title, '重要的事');
  const r = await post('/restore', { version: 2 });
  assert.equal(r.data.version, 4);
  assert.equal(r.data.doc.items.length, 1);
  const back = await post('/restore', { version: 3 });
  assert.equal(back.data.doc.items.length, 0);
  assert.equal((await post('/restore', { version: 999 })).status, 404);
  const kinds = (await get('/versions')).data.versions.map((v) => v.kind);
  assert.deepEqual(kinds, ['restore', 'restore', 'commit', 'commit', 'commit']);
});

test('匯入：驗證後成為新版本，可從版本紀錄還原；壞檔被拒', async () => {
  const { post, get } = await setup();
  const exported = (await get('/doc')).data.doc;
  await post('/commit', { commitId: cid(), ops: [addItem('aaaaaa01', '匯出之後才加的')] });
  const imp = await post('/import', { doc: exported });
  assert.equal(imp.status, 200);
  assert.deepEqual(imp.data.doc, exported);
  for (const doc of [null, {}, { ...exported, schema: 9 }, { ...exported, members: [{ id: 'm1' }] }, 'text']) {
    assert.equal((await post('/import', { doc })).status, 422);
  }
  const r = await post('/restore', { version: 2 });
  assert.equal(r.data.doc.items[0].title, '匯出之後才加的');
});

test('版本清理：保留最近 200 版，加上每天最後一版（90 天內）', async () => {
  const { post, get } = await setup();
  await post('/commit', { commitId: cid(), ops: [addItem('aaaaaa01', '切換用')] });
  const toggle = (on) => post('/commit', { commitId: cid(), ops: [{ t: 'item.done', id: 'i_aaaaaa01', key: '2027-05-01', on }] });
  // 第 1 天 3 版（含 setup 的 2 版共 5 版），之後每天各做幾版
  await toggle(true);
  await advance(DAY);
  for (let i = 0; i < 4; i++) await toggle(i % 2 === 1);
  await advance(DAY);
  for (let i = 0; i < 230; i++) await toggle(i % 2 === 0);
  const list = (await get('/versions')).data.versions.map((v) => v.version);
  const total = 3 + 4 + 230;
  assert.equal(list[0], total);
  assert.equal(list.filter((v) => v > total - 200).length, 200);
  // 較舊的只剩每天的最後一版：第 1 天是第 3 版、第 2 天是第 7 版
  assert.deepEqual(list.filter((v) => v <= total - 200), [7, 3]);
  // 超過 90 天的每日版本也會清掉
  await advance(91 * DAY);
  const fresh = (await login(true)).token; // 原本的憑證已超過 90 天
  await call('POST', '/commit', { token: fresh, body: { commitId: cid(), ops: [{ t: 'item.done', id: 'i_aaaaaa01', key: '2027-05-01', on: true }] } });
  const after = (await call('GET', '/versions', { token: fresh })).data.versions.map((v) => v.version);
  assert.ok(!after.includes(3) && !after.includes(7));
  assert.equal((await state()).versions, after.length);
});

test('建議快取：登入後可讀寫，不產生版本', async () => {
  const { token, get } = await setup();
  assert.equal((await get('/suggestions')).data.suggestions, null);
  const payload = { generatedAt: '2026-12-21', basis: 'x', list: [{ id: 's1', label: '測試', op: {} }], dismissed: [] };
  assert.equal((await call('PUT', '/suggestions', { token, body: payload })).status, 200);
  assert.deepEqual((await get('/suggestions')).data.suggestions, payload);
  assert.equal((await get('/doc')).data.version, 1);
  assert.equal((await call('PUT', '/suggestions', { token, body: { big: 'x'.repeat(70_000) } })).status, 413);
});

test('過大的請求被拒絕', async () => {
  const { token } = await setup();
  const r = await call('POST', '/import', { token, body: { doc: { pad: 'x'.repeat(1_600_000) } } });
  assert.ok(r.status === 413 || r.status === 400);
});
