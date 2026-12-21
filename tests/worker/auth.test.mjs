import test from 'node:test';
import assert from 'node:assert/strict';
import { call, reset, state, advance, login, cid, addMember, PIN, WRONG, FAKE_KEY, BASE, MIN, HOUR, DAY } from './helpers.mjs';

const PROTECTED = [
  ['POST', '/session'], ['POST', '/logout'], ['POST', '/logout-all'], ['GET', '/doc'], ['POST', '/commit'],
  ['POST', '/undo'], ['GET', '/versions'], ['GET', '/versions/1'], ['POST', '/restore'], ['POST', '/import'],
  ['GET', '/suggestions'], ['PUT', '/suggestions'],
];

test('未登入時無法讀寫任何資料', async () => {
  await reset();
  const fake = 'a'.repeat(64);
  for (const [method, path] of PROTECTED) {
    const body = method === 'GET' ? undefined : {};
    for (const token of [undefined, fake, 'short', "' OR 1=1 --"]) {
      const r = await call(method, path, { token, body });
      assert.equal(r.status, 401, `${method} ${path} token=${token}`);
      assert.ok(!JSON.stringify(r.data).includes('members'));
    }
  }
});

test('CORS：只允許設定的來源，且不能取代憑證檢查', async () => {
  await reset();
  const evil = await call('GET', '/doc', { origin: 'https://evil.example' });
  assert.equal(evil.status, 403);
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  const pre = await call('OPTIONS', '/doc', { origin: 'https://evil.example' });
  assert.equal(pre.status, 403);
  assert.equal(pre.headers.get('access-control-allow-origin'), null);
  // 正確來源但沒有憑證 → 仍然 401
  const ok = await call('GET', '/doc');
  assert.equal(ok.status, 401);
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:8080');
  const pre2 = await call('OPTIONS', '/commit');
  assert.equal(pre2.status, 204);
  assert.match(pre2.headers.get('access-control-allow-headers'), /Authorization/);
  // 正式網域在任何環境都允許
  const prod = await call('OPTIONS', '/doc', { origin: 'https://sean0704.github.io' });
  assert.equal(prod.headers.get('access-control-allow-origin'), 'https://sean0704.github.io');
  // 非 /api 路徑
  assert.equal((await fetch(BASE + '/')).status, 404);
});

test('登入成功：回傳憑證、金鑰與資料；憑證可讀寫', async () => {
  await reset();
  const s = await login();
  assert.match(s.token, /^[0-9a-f]{64}$/);
  assert.equal(s.apiKey, FAKE_KEY);
  assert.equal(s.version, 0);
  assert.deepEqual(s.doc.members, []);
  const c = await call('POST', '/commit', { token: s.token, body: { commitId: cid(), label: '新增成員', ops: [addMember()] } });
  assert.equal(c.status, 200);
  assert.equal(c.data.version, 1);
  const again = await call('POST', '/session', { token: s.token, body: {} });
  assert.equal(again.data.doc.members[0].name, '成員1');
  assert.equal(again.data.apiKey, FAKE_KEY);
});

test('較長的英數密碼：可登入、區分大小寫、錯誤照樣計數與鎖定', async () => {
  await reset();
  const LONG = 'Kite-Harbor-27x';
  await call('POST', '/__test/pin', { body: { pin: LONG } });
  try {
    assert.equal((await call('POST', '/login', { body: { pin: PIN } })).status, 401, '原本的數字密碼不再有效');
    assert.equal((await call('POST', '/login', { body: { pin: LONG.toLowerCase() } })).status, 401, '大小寫不同視為錯誤');
    assert.equal((await call('POST', '/login', { body: { pin: LONG + 'x' } })).status, 401, '多一個字也是錯誤');
    const ok = await call('POST', '/login', { body: { pin: LONG } });
    assert.equal(ok.status, 200);
    assert.equal((await call('GET', '/doc', { token: ok.data.token })).status, 200);
    for (let i = 0; i < 5; i++) await call('POST', '/login', { body: { pin: 'wrong-guess-' + i } });
    assert.equal((await call('POST', '/login', { body: { pin: LONG } })).status, 429, '錯 5 次後鎖定');
    // 不合規則的輸入一律 400，且不經過比對
    for (const pin of ['abc12', 'has space1', '密碼密碼密碼密碼', 'x'.repeat(65), 'tab\tinside']) {
      assert.equal((await call('POST', '/login', { body: { pin } })).status, 400, JSON.stringify(pin));
    }
  } finally {
    await call('POST', '/__test/pin', { body: { pin: null } });
  }
});

test('密碼設定不合規則（太短）時，服務維持關閉', async () => {
  await reset();
  await call('POST', '/__test/pin', { body: { pin: '12345' } });
  try {
    assert.equal((await call('POST', '/login', { body: { pin: '12345' } })).status, 503);
    assert.equal((await call('GET', '/doc')).status, 503);
  } finally {
    await call('POST', '/__test/pin', { body: { pin: null } });
  }
});

test('格式不對的密碼不計入錯誤次數', async () => {
  await reset();
  for (const pin of ['12345', 'ab cd12', 'x'.repeat(65), 123456, null, '']) {
    assert.equal((await call('POST', '/login', { body: { pin } })).status, 400);
  }
  assert.equal((await state()).compares, 0);
});

test('連續錯 5 次鎖定；鎖定中正確密碼也被拒；已登入裝置照常使用', async () => {
  await reset();
  const s = await login();
  for (let i = 1; i <= 4; i++) {
    const r = await call('POST', '/login', { body: { pin: WRONG } });
    assert.equal(r.status, 401);
    assert.equal(r.data.remaining, 5 - i);
  }
  const fifth = await call('POST', '/login', { body: { pin: WRONG } });
  assert.equal(fifth.status, 429);
  assert.equal(fifth.data.retryAfterSec, 15 * 60);
  const right = await call('POST', '/login', { body: { pin: PIN } });
  assert.equal(right.status, 429, '鎖定中即使密碼正確也拒絕');
  assert.equal((await state()).compares, 6, '鎖定中不再比對密碼');
  // 已登入的裝置不受影響
  assert.equal((await call('GET', '/doc', { token: s.token })).status, 200);
  assert.equal((await call('POST', '/commit', { token: s.token, body: { commitId: cid(), ops: [addMember()] } })).status, 200);
  // 15 分鐘後解除
  await advance(15 * MIN - 1000);
  assert.equal((await call('POST', '/login', { body: { pin: PIN } })).status, 429);
  await advance(2000);
  assert.equal((await call('POST', '/login', { body: { pin: PIN } })).status, 200);
  assert.deepEqual((await state()).lock, { fails: 0, until: 0, level: 0, last: 0 });
});

test('累進鎖定：15 分鐘 → 1 小時 → 4 小時 → 24 小時（之後維持 24 小時）', async () => {
  await reset();
  const expected = [15 * MIN, HOUR, 4 * HOUR, DAY, DAY];
  for (const ms of expected) {
    let last;
    for (let i = 0; i < 5; i++) last = await call('POST', '/login', { body: { pin: WRONG } });
    assert.equal(last.status, 429);
    assert.equal(last.data.retryAfterSec, ms / 1000);
    await advance(ms + 1000);
  }
  // 成功登入後級數歸零
  assert.equal((await call('POST', '/login', { body: { pin: PIN } })).status, 200);
  let last;
  for (let i = 0; i < 5; i++) last = await call('POST', '/login', { body: { pin: WRONG } });
  assert.equal(last.data.retryAfterSec, 15 * 60);
});

test('7 天沒有再輸錯，級數與次數自動歸零', async () => {
  await reset();
  for (let i = 0; i < 5; i++) await call('POST', '/login', { body: { pin: WRONG } });
  await advance(7 * DAY + 16 * MIN);
  for (let i = 0; i < 4; i++) assert.equal((await call('POST', '/login', { body: { pin: WRONG } })).status, 401);
  const r = await call('POST', '/login', { body: { pin: WRONG } });
  assert.equal(r.data.retryAfterSec, 15 * 60, '重新從第一級開始');
});

test('同時 300 個錯誤密碼：只比對 5 次，其餘全部被鎖定擋下，計數無遺漏', async () => {
  await reset();
  const results = await Promise.all(Array.from({ length: 300 }, (_, i) =>
    call('POST', '/login', { body: { pin: String(100000 + i).replace(PIN, WRONG) } }).catch(() => ({ status: 599 }))));
  const by = {};
  for (const r of results) by[r.status] = (by[r.status] ?? 0) + 1;
  // 瞬間大量連線時，本機的代理或作業系統偶爾會直接斷線（5xx 或連線被重設，記為 599），
  // 那些請求根本沒進到 Worker；進到 Worker 的每一個都必須被正確計數。
  const dropped = Object.entries(by).filter(([k]) => +k >= 500).reduce((n, [, v]) => n + v, 0);
  assert.equal(by[200], undefined);
  assert.equal(by[401], 4);
  assert.equal(by[429] + dropped, 296);
  assert.ok(dropped < 100, 'dropped ' + dropped);
  const st = await state();
  assert.equal(st.compares, 5);
  assert.equal(st.lock.level, 1);
  assert.equal(st.sessions, 0);
});

test('大量亂猜之中夾帶正確密碼：鎖定後一律拒絕', async () => {
  await reset();
  const reqs = Array.from({ length: 100 }, () => call('POST', '/login', { body: { pin: WRONG } }).catch(() => ({ status: 599 })));
  await Promise.all(reqs);
  const right = await call('POST', '/login', { body: { pin: PIN } });
  assert.equal(right.status, 429);
  assert.equal((await state()).sessions, 0);
});

test('憑證期限：未記住 12 小時；記住 90 天且使用時延長', async () => {
  await reset();
  const short = await login(false);
  const long = await login(true);
  assert.ok(Math.abs(short.expiresAt - Date.now() - 12 * HOUR) < MIN);
  assert.ok(Math.abs(long.expiresAt - Date.now() - 90 * DAY) < MIN);
  await advance(12 * HOUR + MIN);
  assert.equal((await call('GET', '/doc', { token: short.token })).status, 401);
  assert.equal((await call('GET', '/doc', { token: long.token })).status, 200);
  // 每 60 天用一次，可以一直延長下去
  for (let i = 0; i < 4; i++) {
    await advance(60 * DAY);
    assert.equal((await call('POST', '/session', { token: long.token, body: {} })).status, 200);
  }
  // 連續 90 天沒用就過期
  await advance(90 * DAY + MIN);
  assert.equal((await call('GET', '/doc', { token: long.token })).status, 401);
});

test('登出與登出所有裝置', async () => {
  await reset();
  const a = await login(), b = await login(true), c = await login(true);
  await call('POST', '/logout', { token: a.token, body: {} });
  assert.equal((await call('GET', '/doc', { token: a.token })).status, 401);
  assert.equal((await call('GET', '/doc', { token: b.token })).status, 200);
  await call('POST', '/logout-all', { token: b.token, body: {} });
  assert.equal((await call('GET', '/doc', { token: b.token })).status, 401);
  assert.equal((await call('GET', '/doc', { token: c.token })).status, 401);
});

test('更換密碼：所有舊憑證失效、鎖定解除、資料保留', async () => {
  await reset();
  const s = await login(true);
  await call('POST', '/commit', { token: s.token, body: { commitId: cid(), ops: [addMember()] } });
  for (let i = 0; i < 5; i++) await call('POST', '/login', { body: { pin: WRONG } });
  const NEW = PIN === '654321' ? '123456' : '654321';
  await call('POST', '/__test/pin', { body: { pin: NEW } });
  assert.equal((await call('GET', '/doc', { token: s.token })).status, 401, '舊憑證失效');
  assert.equal((await call('POST', '/login', { body: { pin: PIN } })).status, 401, '舊密碼不能用，且鎖定已解除');
  const r = await call('POST', '/login', { body: { pin: NEW } });
  assert.equal(r.status, 200);
  assert.equal(r.data.doc.members.length, 1, '資料還在');
  await call('POST', '/__test/pin', { body: { pin: null } });
});
