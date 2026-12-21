// 本機開發伺服器（零依賴）。只在自己的電腦上使用，不會部署。
//   node tools/dev-server.mjs            → http://localhost:8080
// 做三件事：提供靜態檔案、把 CSP 與設定換成本機位址、模擬 Claude API。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mockMessages, mockStats } from './mock-ai.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT ?? 8080);
const WORKER = process.env.WORKER_URL ?? 'http://127.0.0.1:8787';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
const ALLOWED = ['/index.html', '/css/', '/js/'];

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let path = url.pathname === '/' ? '/index.html' : url.pathname;

  if (path === '/mock-anthropic/v1/messages' && req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const out = mockMessages(req.headers, JSON.parse(raw));
    if (out.drop) return req.socket.destroy();
    return send(res, out.status, out.body);
  }
  if (path === '/mock-anthropic/stats') return send(res, 200, mockStats);

  if (req.method !== 'GET' || !ALLOWED.some((p) => path === p || path.startsWith(p))) return send(res, 404, 'not found', 'text/plain');
  const file = normalize(join(ROOT, path));
  if (!file.startsWith(ROOT)) return send(res, 403, 'forbidden', 'text/plain');
  try {
    let data = await readFile(file);
    if (path === '/index.html') {
      // 正式版只允許連到 Worker 與 api.anthropic.com；本機改成本機位址。
      data = data.toString().replace(/connect-src [^;]+;/, `connect-src 'self' ${WORKER};`);
    } else if (path === '/js/config.js') {
      data = data.toString()
        .replace(/WORKER_URL = '[^']+'/, `WORKER_URL = '${WORKER}'`)
        .replace(/url: '[^']+'/, `url: 'http://localhost:${PORT}/mock-anthropic/v1/messages'`);
    }
    send(res, 200, data, TYPES[extname(file)] ?? 'application/octet-stream');
  } catch {
    send(res, 404, 'not found', 'text/plain');
  }
}).listen(PORT, 'localhost', () => {
  console.log(`人生週期表（本機開發）：http://localhost:${PORT}`);
  console.log(`Worker：${WORKER}（請另外執行 cd worker && npx wrangler dev）`);
  console.log('AI：使用內建的模擬回覆，不會呼叫真正的 Claude API');
});
