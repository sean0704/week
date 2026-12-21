// 掃描整個專案：不用 innerHTML、不連外部網址、不含疑似金鑰或密碼。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SKIP = new Set(['node_modules', '.git', '.wrangler', '.dev.vars', 'package-lock.json', '.DS_Store']);
const TEXT = /\.(m?js|css|html|jsonc?|md|example)$|^\.gitignore$/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (TEXT.test(name)) out.push(p);
  }
  return out;
}

const files = walk(ROOT).map((p) => ({ path: relative(ROOT, p), text: readFileSync(p, 'utf8') }));
const shipped = files.filter((f) => f.path === 'index.html' || /^(js|css)\//.test(f.path));
const SELF = 'tests/unit/hygiene.test.mjs';

test('有掃到檔案', () => {
  assert.ok(shipped.length > 20);
});

test('網頁程式不使用會解析 HTML 的寫法', () => {
  const bad = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(|DOMParser|srcdoc/;
  for (const f of shipped) assert.ok(!bad.test(f.text), f.path);
});

test('網頁只會連到 Worker 與 api.anthropic.com，且不載入外部資源', () => {
  const allowed = ['https://week.sean0704.workers.dev', 'https://api.anthropic.com', 'http://www.w3.org/2000/svg'];
  for (const f of shipped) {
    for (const url of f.text.match(/https?:\/\/[^\s'"`)<>]+/g) ?? []) {
      assert.ok(allowed.some((a) => url.startsWith(a)), `${f.path}: ${url}`);
    }
  }
  const html = files.find((f) => f.path === 'index.html').text;
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /default-src 'none'/);
  assert.ok(!/unsafe-inline|unsafe-eval/.test(html));
  assert.ok(!/<script(?![^>]*src="js\/)/.test(html), '不可有行內 script');
  assert.ok(!/\sstyle="/.test(html), '不可有行內 style');
});

test('沒有疑似金鑰、憑證或密碼的字串', () => {
  const patterns = [
    /sk-ant-[A-Za-z0-9_-]{8,}/,                       // Claude API key
    /\b[0-9a-f]{64}\b/,                               // 登入憑證
    /(FAMILY_PIN|pin)\s*[:=]\s*["']\d{6}["']/i,       // 寫死的 6 位數密碼
    /Bearer\s+[A-Za-z0-9_-]{20,}/,
  ];
  for (const f of files) {
    if (f.path === SELF) continue;
    for (const re of patterns) assert.ok(!re.test(f.text), `${f.path} 符合 ${re}`);
  }
});

test('不含電子郵件地址（noreply 除外）', () => {
  for (const f of files) {
    for (const m of f.text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? []) {
      assert.ok(/noreply/.test(m), `${f.path}: ${m}`);
    }
  }
});

test('localStorage／sessionStorage 只經由 store.js 的前綴函式存取', () => {
  const code = (t) => t.replace(/\/\/.*$/gm, '');
  for (const f of shipped) {
    if (f.path === 'js/state/store.js') continue;
    assert.ok(!/(local|session)Storage/.test(code(f.text)), f.path + ' 不應直接存取儲存空間');
  }
  const store = code(files.find((f) => f.path === 'js/state/store.js').text);
  assert.match(store, /STORAGE_PREFIX \+/);
  assert.ok(!/(local|session)Storage\s*[.[]/.test(store), '只能透過 read()／write() 存取');
});

test('.gitignore 排除機密與備份檔', () => {
  const gi = files.find((f) => f.path === '.gitignore').text;
  for (const line of ['.dev.vars', 'node_modules/', '.wrangler/', '*.backup.json', 'week-*.json']) assert.ok(gi.includes(line), line);
});
