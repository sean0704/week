// FamilyDO：全域唯一的 Durable Object（SQLite）。保管密碼鎖定狀態、登入憑證、家庭資料與版本。
// 注意：不記錄任何請求內容、密碼、金鑰、憑證或家庭資料。
import { DurableObject } from 'cloudflare:workers';
import { applyOps, OpError } from '../../js/core/ops.js';
import { emptyDoc, validateDoc, docBytes, cleanText, LIMITS } from '../../js/core/schema.js';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const MAX_FAILS = 5;
const LOCK_STEPS = [15 * MIN, HOUR, 4 * HOUR, 24 * HOUR];
const FAIL_MEMORY = 7 * DAY;
const SESSION_SHORT = 12 * HOUR;
const SESSION_LONG = 90 * DAY;
const KEEP_VERSIONS = 200;
const KEEP_DAILY = 90 * DAY;
const MAX_BODY = 1_500_000;
const NO_LOCK = { fails: 0, until: 0, level: 0, last: 0 };

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
const err = (status, error, message, extra = {}) => json(status, { error, message, ...extra });

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));

// 固定時間比較（兩邊都是等長的雜湊字串）。
function sameHash(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return undefined;
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

export class FamilyDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.dev = env.ENVIRONMENT === 'development';
    this.clockOffset = 0;
    this.devPin = null;
    this.compares = 0;
    this.pinCache = null;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (h TEXT PRIMARY KEY, exp INTEGER NOT NULL, remember INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS versions (
        version INTEGER PRIMARY KEY, ts INTEGER NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL,
        doc TEXT NOT NULL, inverse TEXT, commit_id TEXT UNIQUE, undone INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  now() {
    return Date.now() + this.clockOffset;
  }

  meta(k) {
    const rows = this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray();
    return rows.length ? JSON.parse(rows[0].v) : null;
  }

  setMeta(k, v) {
    this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v));
  }

  // 目前的密碼。指紋改變（＝換過密碼）時，所有登入憑證失效並解除鎖定。
  async pinState() {
    const pin = this.devPin ?? this.env.FAMILY_PIN;
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) return null;
    if (this.pinCache?.pin !== pin) {
      let salt = this.meta('salt');
      if (!salt) {
        salt = randomHex(16);
        this.setMeta('salt', salt);
      }
      const fp = await sha256(salt + ':' + pin);
      const hash = await sha256('pin:' + pin);
      if (this.meta('pinFp') !== fp) {
        this.sql.exec('DELETE FROM sessions');
        this.setMeta('lock', NO_LOCK);
        this.setMeta('pinFp', fp);
      }
      this.pinCache = { pin, hash };
    }
    return this.pinCache;
  }

  current() {
    const rows = this.sql.exec('SELECT version, doc FROM versions ORDER BY version DESC LIMIT 1').toArray();
    return rows.length ? { version: rows[0].version, doc: JSON.parse(rows[0].doc) } : { version: 0, doc: emptyDoc() };
  }

  save(cur, doc, kind, label, inverse, commitId) {
    const version = cur.version + 1;
    const now = this.now();
    this.sql.exec(
      'INSERT INTO versions (version, ts, kind, label, doc, inverse, commit_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      version, now, kind, label, JSON.stringify(doc), inverse ? JSON.stringify(inverse) : null, commitId ?? null,
    );
    // 保留最近 200 版，加上 90 天內每天的最後一版。
    this.sql.exec(
      `DELETE FROM versions WHERE version <= ?1 AND (ts < ?2 OR version NOT IN (
         SELECT MAX(version) FROM versions GROUP BY CAST(ts / 86400000 AS INTEGER)))`,
      version - KEEP_VERSIONS, now - KEEP_DAILY,
    );
    return { version, doc };
  }

  async auth(request) {
    const h = request.headers.get('Authorization') ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!/^[0-9a-f]{64}$/.test(token)) return null;
    const th = await sha256('token:' + token);
    const rows = this.sql.exec('SELECT exp, remember FROM sessions WHERE h = ?', th).toArray();
    if (!rows.length) return null;
    const now = this.now();
    let { exp, remember } = rows[0];
    if (exp <= now) {
      this.sql.exec('DELETE FROM sessions WHERE h = ?', th);
      return null;
    }
    // 「記住我」的憑證每次使用時延長（一天最多寫一次）。
    if (remember && exp - now < SESSION_LONG - DAY) {
      exp = now + SESSION_LONG;
      this.sql.exec('UPDATE sessions SET exp = ? WHERE h = ?', exp, th);
    }
    return { th, exp };
  }

  async login(request, pinState) {
    const body = await readBody(request);
    const pin = body?.pin;
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) return err(400, 'bad_request', '請輸入 6 位數密碼');
    const remember = body.remember === true;
    // 需要 await 的運算先做完；下面這段到回應為止完全同步，
    // 同時湧入的請求會逐一檢查與計數，不會漏算。
    const given = await sha256('pin:' + pin);
    const token = randomHex(32);
    const th = await sha256('token:' + token);

    const now = this.now();
    let lock = this.meta('lock') ?? NO_LOCK;
    if (lock.last && now >= lock.until && now - lock.last > FAIL_MEMORY) lock = NO_LOCK;
    if (now < lock.until) {
      return err(429, 'locked', '輸入錯誤次數過多，已暫時鎖定', { retryAfterSec: Math.ceil((lock.until - now) / 1000) });
    }
    this.compares += 1;
    if (!sameHash(given, pinState.hash)) {
      lock = { ...lock, fails: lock.fails + 1, last: now };
      if (lock.fails >= MAX_FAILS) {
        lock.until = now + LOCK_STEPS[Math.min(lock.level, LOCK_STEPS.length - 1)];
        lock.level += 1;
        lock.fails = 0;
      }
      this.setMeta('lock', lock);
      if (lock.until > now) {
        return err(429, 'locked', '輸入錯誤次數過多，已暫時鎖定', { retryAfterSec: Math.ceil((lock.until - now) / 1000) });
      }
      return err(401, 'bad_pin', '密碼不正確', { remaining: MAX_FAILS - lock.fails });
    }
    if (lock.fails || lock.level || lock.until || lock.last) this.setMeta('lock', NO_LOCK);
    const exp = now + (remember ? SESSION_LONG : SESSION_SHORT);
    this.sql.exec('DELETE FROM sessions WHERE exp <= ?', now);
    this.sql.exec('INSERT INTO sessions (h, exp, remember) VALUES (?, ?, ?)', th, exp, remember ? 1 : 0);
    return json(200, { token, expiresAt: exp, apiKey: this.apiKey(), ...this.current() });
  }

  apiKey() {
    const k = this.env.ANTHROPIC_API_KEY;
    return typeof k === 'string' && k.length > 0 ? k : null;
  }

  commit(body) {
    const { commitId, ops } = body;
    if (typeof commitId !== 'string' || !/^[A-Za-z0-9_-]{8,40}$/.test(commitId)) return err(422, 'invalid', '請求格式不正確');
    if (!Array.isArray(ops) || ops.some((o) => o?.t === 'doc.replace')) return err(422, 'invalid', '請求格式不正確');
    const cur = this.current();
    // 同一個 commitId 重送時不重複套用。
    if (this.sql.exec('SELECT 1 FROM versions WHERE commit_id = ?', commitId).toArray().length) {
      return json(200, { ...cur, duplicate: true });
    }
    let r;
    try {
      r = applyOps(cur.doc, ops);
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
      if (e.code === 'conflict') return err(409, 'conflict', e.message, cur);
      return err(422, 'invalid', e.message);
    }
    return json(200, this.save(cur, r.doc, 'commit', cleanText(body.label, 80) || '變更', r.inverse, commitId));
  }

  undo(body) {
    const rows = this.sql.exec('SELECT version, label, inverse, undone, kind FROM versions WHERE commit_id = ?', String(body.commitId ?? '')).toArray();
    const cur = this.current();
    if (!rows.length || !rows[0].inverse || !['commit', 'undo'].includes(rows[0].kind)) {
      return err(409, 'conflict', '這次變更已無法自動復原，請改用版本紀錄還原', cur);
    }
    const row = rows[0];
    if (row.undone) return json(200, { ...cur, duplicate: true });
    let r;
    try {
      r = applyOps(cur.doc, JSON.parse(row.inverse));
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
      return err(409, 'conflict', '之後又有人修改過，無法自動復原；請改用版本紀錄還原', cur);
    }
    const label = row.label.startsWith('復原：') ? '重做：' + row.label.slice(3) : '復原：' + row.label;
    const out = this.save(cur, r.doc, 'undo', label.slice(0, 80), r.inverse, 'u_' + randomHex(12));
    this.sql.exec('UPDATE versions SET undone = 1 WHERE version = ?', row.version);
    return json(200, out);
  }

  replace(doc, kind, label) {
    const e = validateDoc(doc);
    if (e) return err(422, 'invalid', '檔案內容不正確：' + e);
    if (docBytes(doc) > LIMITS.docBytes) return err(422, 'invalid', '資料量超過上限');
    const cur = this.current();
    return json(200, this.save(cur, doc, kind, label, null, null));
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname.slice('/api'.length);
    const route = request.method + ' ' + path;

    if (this.dev && path.startsWith('/__test/')) return this.testHook(route, request);

    const pinState = await this.pinState();
    if (!pinState) return err(503, 'not_configured', '尚未設定密碼，請管理者完成設定');

    if (route === 'POST /login') return this.login(request, pinState);

    const session = await this.auth(request);
    if (!session) return err(401, 'unauthorized', '請重新登入');

    if (route === 'POST /session') return json(200, { expiresAt: session.exp, apiKey: this.apiKey(), ...this.current() });
    if (route === 'POST /logout') {
      this.sql.exec('DELETE FROM sessions WHERE h = ?', session.th);
      return json(200, { ok: true });
    }
    if (route === 'POST /logout-all') {
      this.sql.exec('DELETE FROM sessions');
      return json(200, { ok: true });
    }
    if (route === 'GET /doc') {
      const cur = this.current();
      if (url.searchParams.get('since') === String(cur.version)) return new Response(null, { status: 304 });
      return json(200, cur);
    }
    if (route === 'GET /versions') {
      const list = this.sql.exec('SELECT version, ts, kind, label, commit_id, undone, inverse IS NOT NULL AS inv FROM versions ORDER BY version DESC LIMIT 300').toArray();
      return json(200, {
        versions: list.map((v) => ({
          version: v.version, ts: v.ts, kind: v.kind, label: v.label, commitId: v.commit_id,
          undone: !!v.undone, canUndo: !!v.inv && !v.undone && (v.kind === 'commit' || v.kind === 'undo'),
        })),
      });
    }
    const vm = /^GET \/versions\/(\d{1,9})$/.exec(route);
    if (vm) {
      const rows = this.sql.exec('SELECT version, ts, label, doc FROM versions WHERE version = ?', +vm[1]).toArray();
      if (!rows.length) return err(404, 'not_found', '找不到這個版本');
      return json(200, { version: rows[0].version, ts: rows[0].ts, label: rows[0].label, doc: JSON.parse(rows[0].doc) });
    }
    if (route === 'GET /suggestions') return json(200, { suggestions: this.meta('suggestions') });

    if (request.method === 'GET') return err(404, 'not_found', '找不到');
    const body = await readBody(request);
    if (!body) return err(400, 'bad_request', '請求格式不正確');

    // 以下都是同步執行，單一 Durable Object 內不會互相穿插。
    if (route === 'POST /commit') return this.commit(body);
    if (route === 'POST /undo') return this.undo(body);
    if (route === 'POST /restore') {
      const rows = this.sql.exec('SELECT doc FROM versions WHERE version = ?', Number.isInteger(body.version) ? body.version : -1).toArray();
      if (!rows.length) return err(404, 'not_found', '找不到這個版本');
      return this.replace(JSON.parse(rows[0].doc), 'restore', `還原到第 ${body.version} 版`);
    }
    if (route === 'POST /import') return this.replace(body.doc, 'import', '匯入備份');
    if (route === 'PUT /suggestions') {
      if (JSON.stringify(body).length > 60_000) return err(413, 'too_large', '資料量過大');
      this.setMeta('suggestions', body);
      return json(200, { ok: true });
    }
    return err(404, 'not_found', '找不到');
  }

  // 僅開發環境（.dev.vars 的 ENVIRONMENT=development）可用的測試輔助。
  async testHook(route, request) {
    if (route === 'POST /__test/reset') {
      this.sql.exec('DELETE FROM meta; DELETE FROM sessions; DELETE FROM versions;');
      this.clockOffset = 0;
      this.devPin = null;
      this.compares = 0;
      this.pinCache = null;
      return json(200, { ok: true });
    }
    if (route === 'POST /__test/clock') {
      const b = await readBody(request);
      this.clockOffset += Number(b?.advanceMs ?? 0);
      return json(200, { offset: this.clockOffset });
    }
    if (route === 'POST /__test/pin') {
      const b = await readBody(request);
      this.devPin = b?.pin ?? null;
      return json(200, { ok: true });
    }
    if (route === 'GET /__test/state') {
      return json(200, {
        lock: this.meta('lock'),
        compares: this.compares,
        sessions: this.sql.exec('SELECT COUNT(*) AS n FROM sessions').one().n,
        versions: this.sql.exec('SELECT COUNT(*) AS n FROM versions').one().n,
      });
    }
    return err(404, 'not_found', '找不到');
  }
}
