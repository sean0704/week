// Worker 用戶端。
import { WORKER_URL } from '../config.js';

export class ApiError extends Error {
  constructor(status, code, message, data) {
    super(message);
    this.status = status; // 0 = 連不上
    this.code = code;
    this.data = data;
  }
}

async function request(method, path, { token, body, timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(WORKER_URL + '/api' + path, {
      method,
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'network', '連不上伺服器，請檢查網路');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 304) return null;
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'error', data?.message ?? '伺服器發生錯誤，請稍後再試', data);
  return data;
}

export const api = {
  login: (pin, remember) => request('POST', '/login', { body: { pin, remember } }),
  session: (token) => request('POST', '/session', { token, body: {} }),
  logout: (token) => request('POST', '/logout', { token, body: {} }),
  logoutAll: (token) => request('POST', '/logout-all', { token, body: {} }),
  doc: (token, since) => request('GET', '/doc?since=' + since, { token }),
  commit: (token, body) => request('POST', '/commit', { token, body }),
  undo: (token, commitId) => request('POST', '/undo', { token, body: { commitId } }),
  versions: (token) => request('GET', '/versions', { token }),
  version: (token, v) => request('GET', '/versions/' + v, { token }),
  restore: (token, version) => request('POST', '/restore', { token, body: { version } }),
  importDoc: (token, doc) => request('POST', '/import', { token, body: { doc } }),
  getSuggestions: (token) => request('GET', '/suggestions', { token }),
  putSuggestions: (token, body) => request('PUT', '/suggestions', { token, body }),
};
