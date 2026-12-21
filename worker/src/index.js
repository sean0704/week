// 入口：只負責 CORS、來源檢查與大小限制，其餘交給唯一的 FamilyDO。
// 注意：這裡不記錄任何請求內容、密碼、金鑰、憑證或家庭資料。
import { FamilyDO } from './family.js';

export { FamilyDO };

const MAX_BODY = 1_500_000;

function allowedOrigin(origin, env) {
  if (!origin) return null;
  if (origin === env.ALLOWED_ORIGIN) return origin;
  if (env.ENVIRONMENT === 'development' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}

function reply(status, body, headers) {
  return new Response(body == null ? null : JSON.stringify(body), {
    status,
    headers: {
      ...(body == null ? {} : { 'Content-Type': 'application/json; charset=utf-8' }),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Origin',
      ...headers,
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const rawOrigin = request.headers.get('Origin');
    const origin = allowedOrigin(rawOrigin, env);
    const cors = origin ? { 'Access-Control-Allow-Origin': origin } : {};

    if (!url.pathname.startsWith('/api/')) return reply(404, { error: 'not_found', message: '找不到' });
    // 瀏覽器從其他網站發出的請求一律拒絕；即使來源正確，各端點仍會各自檢查登入憑證。
    if (rawOrigin && !origin) return reply(403, { error: 'forbidden_origin', message: '不允許的來源' });

    if (request.method === 'OPTIONS') {
      if (!origin) return reply(403, null);
      return reply(204, null, {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '86400',
      });
    }
    if (!['GET', 'POST', 'PUT'].includes(request.method)) return reply(405, { error: 'method', message: '不支援的方法' }, cors);
    if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY) return reply(413, { error: 'too_large', message: '資料量過大' }, cors);

    let res;
    try {
      res = await env.FAMILY.get(env.FAMILY.idFromName('family')).fetch(request);
    } catch {
      return reply(500, { error: 'server', message: '伺服器發生錯誤，請稍後再試' }, cors);
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    out.headers.set('Cache-Control', 'no-store');
    out.headers.set('X-Content-Type-Options', 'nosniff');
    out.headers.set('Vary', 'Origin');
    return out;
  },
};
