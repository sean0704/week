// Worker 整合測試共用工具。對象是本機的 `wrangler dev`（假密碼、假金鑰）。
import { readFileSync } from 'node:fs';

export const BASE = process.env.WORKER_URL ?? 'http://127.0.0.1:8787';
export const ORIGIN = 'http://localhost:8080';

const vars = readFileSync(new URL('../../worker/.dev.vars', import.meta.url), 'utf8');
export const PIN = /FAMILY_PIN="(\d{6})"/.exec(vars)[1];
export const FAKE_KEY = /ANTHROPIC_API_KEY="([^"]+)"/.exec(vars)[1];
export const WRONG = PIN === '111111' ? '222222' : '111111';

export async function call(method, path, { token, body, origin = ORIGIN, headers = {} } = {}) {
  const res = await fetch(BASE + '/api' + path, {
    method,
    headers: {
      ...(origin ? { Origin: origin } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

export const reset = () => call('POST', '/__test/reset', { body: {} });
export const state = async () => (await call('GET', '/__test/state')).data;
export const advance = (ms) => call('POST', '/__test/clock', { body: { advanceMs: ms } });

export async function login(remember = false) {
  const r = await call('POST', '/login', { body: { pin: PIN, remember } });
  if (r.status !== 200) throw new Error('login failed: ' + r.status);
  return r.data;
}

let n = 0;
export const cid = () => 'c_test_' + Date.now().toString(36) + '_' + (++n);

export const addMember = (birth = '1980-03-15') => ({ t: 'member.add', member: { birth } });
export const addItem = (id, title, who = 'family', start = '2027-05-01') => ({
  t: 'item.add', item: { id: 'i_' + id, title, who, when: { type: 'once', start, end: start, precision: 'day' } },
});

export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
