// 模擬的 Claude API：只在本機開發與測試使用，不會部署。
// 用簡單的規則把常見句型轉成結構化輸出，並可用「模擬xxx」觸發各種錯誤。

const NUM = { 零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5 };
function num(s) {
  if (s == null) return null;
  if (/^\d+$/.test(s)) return +s;
  if (s.length === 1) return NUM[s] ?? null;
  if (s[0] === '十') return 10 + (NUM[s[1]] ?? 0);
  if (s[1] === '十') return NUM[s[0]] * 10 + (NUM[s[2]] ?? 0);
  return null;
}
const N = '(\\d+|[一二兩三四五六七八九十]+)';

const W0 = {
  type: 'none', year_ref: 'unspecified', year_value: 0, month: 0, day: 0, part: 'none', season: 'none',
  relative_unit: 'none', relative_amount: 0, weekday: 0, duration_days: 0, every: 0, unit: 'none', age: 0, tense: 'unspecified',
};

function parseWhen(text) {
  const w = { ...W0 };
  let rest = text;
  const take = (re, fn) => {
    const m = re.exec(rest);
    if (!m) return false;
    fn(m);
    rest = rest.replace(m[0], ' ');
    return true;
  };
  let found = false;
  const hit = (re, fn) => { if (take(re, fn)) found = true; };

  hit(new RegExp(`${N}\\s*歲`), (m) => { w.type = 'age'; w.age = num(m[1]); });
  hit(new RegExp(`每\\s*${N}?\\s*(年|個月|月|週|星期|禮拜)`), (m) => {
    w.type = 'recurring';
    w.every = m[1] ? num(m[1]) : 1;
    w.unit = m[2] === '年' ? 'year' : m[2].includes('月') ? 'month' : 'week';
  });
  hit(/每半年/, () => { w.type = 'recurring'; w.every = 6; w.unit = 'month'; });
  hit(/(\d{4})\s*年/, (m) => { w.year_ref = 'absolute'; w.year_value = +m[1]; });
  hit(new RegExp(`${N}\\s*年前`), (m) => { w.year_ref = 'offset'; w.year_value = -num(m[1]); w.tense = 'past'; });
  if (/去了|出生|已經|當年|那年|去年|前年/.test(rest)) w.tense = 'past';
  hit(/大後年|後年|明年|今年|去年/, (m) => { w.year_ref = 'offset'; w.year_value = { 大後年: 3, 後年: 2, 明年: 1, 今年: 0, 去年: -1 }[m[0]]; });
  hit(/寒假|暑假|春天|夏天|秋天|冬天/, (m) => { w.season = { 寒假: 'winter_break', 暑假: 'summer_break', 春天: 'spring', 夏天: 'summer', 秋天: 'autumn', 冬天: 'winter' }[m[0]]; });
  hit(new RegExp(`${N}\\s*月`), (m) => { w.month = num(m[1]); });
  hit(new RegExp(`${N}\\s*[日號]`), (m) => { w.day = num(m[1]); });
  hit(/月?底|下旬/, () => { w.part = 'late'; });
  hit(/月?初|上旬/, () => { w.part = 'early'; });
  hit(/月?中旬?(?!國)/, () => { w.part = 'mid'; });
  hit(new RegExp(`${N}\\s*天後`), (m) => { w.relative_unit = 'day'; w.relative_amount = num(m[1]); });
  hit(/明天|後天|今天/, (m) => { w.relative_unit = 'day'; w.relative_amount = { 今天: 0, 明天: 1, 後天: 2 }[m[0]]; });
  hit(/(下下|下|這|本)(週|星期|禮拜)([一二三四五六日天])?/, (m) => {
    w.relative_unit = 'week';
    w.relative_amount = { 下下: 2, 下: 1, 這: 0, 本: 0 }[m[1]];
    if (m[3]) w.weekday = m[3] === '日' || m[3] === '天' ? 7 : NUM[m[3]];
  });
  hit(/下個月/, () => { w.relative_unit = 'month'; w.relative_amount = 1; });
  hit(new RegExp(`${N}\\s*天`), (m) => { w.duration_days = num(m[1]); });
  if (found && w.type === 'none') w.type = 'once';
  return { when: w, rest, found };
}

const FILLER = /預計|打算|想要|要去|要|去|一次|會|的|了|記得|幫我|請|安排|在|做|到|把|。|！|\s/g;

function parseClause(clause, ctx, items) {
  let text = clause.trim();
  if (!text) return null;
  const who = { scope: 'current', member_ids: [] };
  if (/全家|大家|我們/.test(text)) {
    who.scope = 'family';
    text = text.replace(/全家人?|大家|我們/g, ' ');
  } else {
    for (const m of ctx.members) {
      for (const name of [m.name, ...m.aliases]) {
        if (name && text.includes(name)) {
          who.scope = 'members';
          if (!who.member_ids.includes(m.id)) who.member_ids.push(m.id);
          text = text.replaceAll(name, ' ');
        }
      }
    }
  }
  const findItem = (s) => items
    .filter((it) => s.includes(it.title) || (it.title.length >= 2 && it.title.includes(s.replace(FILLER, '').slice(0, 4)) && s.replace(FILLER, '').length >= 2))
    .sort((a, b) => b.title.length - a.title.length)[0];

  if (/刪掉|刪除|取消|不用了/.test(text)) {
    const it = findItem(text.replace(/刪掉|刪除|取消|不用了/g, ''));
    return it ? { action: 'delete', target_id: it.id, title: '', who: { scope: 'unchanged', member_ids: [] }, when: { ...W0 } } : null;
  }
  if (/完成了?|做完了?|已經.+了/.test(text) && !/每/.test(text)) {
    const it = findItem(text.replace(/完成了?|做完了?|已經/g, ''));
    return it ? { action: 'complete', target_id: it.id, title: '', who: { scope: 'unchanged', member_ids: [] }, when: { ...W0 } } : null;
  }
  const change = /(.+?)(改成|改到|改為|延到|提前到|換成)(.+)/.exec(text);
  if (change) {
    const it = findItem(change[1]);
    if (!it) return null;
    const p = parseWhen(change[3]);
    return { action: 'update', target_id: it.id, title: '', who: who.scope === 'current' ? { scope: 'unchanged', member_ids: [] } : who, when: p.when };
  }
  const p = parseWhen(text);
  const title = p.rest.replace(FILLER, '').replace(/健檢/, '健康檢查').slice(0, 20);
  if (!p.found || !title) return null;
  return { action: 'add', target_id: '', title, who, when: p.when };
}

function commandReply(user) {
  const ctx = JSON.parse(/<context>\n([\s\S]*?)\n<\/context>/.exec(user)[1]);
  const items = JSON.parse(/<items>\n([\s\S]*?)\n<\/items>/.exec(user)[1]);
  const command = /<command>\n([\s\S]*?)\n<\/command>/.exec(user)[1];
  const ops = [];
  for (const clause of command.split(/[，,；;]|然後|還有|另外/)) {
    const op = parseClause(clause, ctx, items);
    if (op) ops.push(op);
  }
  return { understood: ops.length > 0, ops, assumptions: [] };
}

function suggestReply(user) {
  const ctx = JSON.parse(/<context>\n([\s\S]*?)\n<\/context>/.exec(user)[1]);
  const one = (id) => ({ scope: 'members', member_ids: [id] });
  const out = [];
  if (ctx.members.length > 1) out.push({ label: '每年全家出遊', op: { action: 'add', target_id: '', title: '全家出遊', who: { scope: 'family', member_ids: [] }, when: { ...W0, type: 'recurring', every: 1, unit: 'year', season: 'summer_break' } } });
  for (const m of ctx.members) {
    if (m.age >= 18) out.push({ label: '每兩年健康檢查', op: { action: 'add', target_id: '', title: '健康檢查', who: one(m.id), when: { ...W0, type: 'recurring', every: 2, unit: 'year' } } });
    if (m.age >= 30 && m.age < 65) out.push({ label: '65 歲退休', op: { action: 'add', target_id: '', title: '退休', who: one(m.id), when: { ...W0, type: 'age', age: 65 } } });
    if (m.age < 18) out.push({ label: '18 歲成年禮', op: { action: 'add', target_id: '', title: '成年禮', who: one(m.id), when: { ...W0, type: 'age', age: 18 } } });
  }
  return { suggestions: out.slice(0, 8) };
}

// 模擬「讀到一張學校行事曆」：三筆有把握（其中一筆故意不合格）、兩筆不確定。
function imageReply(note) {
  const who = { scope: 'current', member_ids: [] };
  const add = (title, when) => ({ action: 'add', target_id: '', title, who, when: { ...W0, type: 'once', ...when } });
  const ops = [
    add('段考', { year_ref: 'absolute', year_value: 2027, month: 3, day: 24, duration_days: 2 }),
    add('校外教學', { year_ref: 'absolute', year_value: 2027, month: 4, day: 9 }),
    { ...add('壞掉的一筆', { year_ref: 'absolute', year_value: 2027, month: 2, day: 3 }), who: { scope: 'members', member_ids: ['m9'] } },
  ];
  const options = note.includes('模擬只有選項') ? [] : [
    { reason: '日期看不清楚', op: add('家長日', { year_ref: 'absolute', year_value: 2027, month: 3, day: 6 }) },
    { reason: '可能只有高年級', op: add('畢業旅行', { year_ref: 'absolute', year_value: 2027, month: 5, day: 12, duration_days: 3 }) },
  ];
  if (note.includes('模擬只有選項')) return { understood: true, ops: [], options: [{ reason: '看不出是不是你們的', op: ops[0] }], assumptions: [] };
  return { understood: true, ops, options, assumptions: ['圖上是 116 年，換算為 2027'] };
}

const message = (model, text, stop_reason = 'end_turn') => ({
  id: 'msg_mock', type: 'message', role: 'assistant', model,
  content: [{ type: 'text', text }], stop_reason, stop_sequence: null,
  usage: { input_tokens: 0, output_tokens: 0 },
});
const error = (status, type, msg) => ({ status, body: { type: 'error', error: { type, message: msg } } });

export const mockStats = { calls: 0, suggestCalls: 0, imageCalls: 0, last: null };

// 回傳 { status, body } 或 { drop: true }（模擬斷線）。
export function mockMessages(headers, req) {
  mockStats.calls += 1;
  mockStats.last = { headers: Object.keys(headers), body: req };
  // 檢查請求格式是否符合正式 API 的要求
  for (const h of ['x-api-key', 'anthropic-version', 'anthropic-dangerous-direct-browser-access']) {
    if (!headers[h]) return error(400, 'invalid_request_error', 'missing header ' + h);
  }
  if (headers['x-api-key'] === 'expired') return error(401, 'authentication_error', 'invalid x-api-key');
  for (const bad of ['temperature', 'top_p', 'top_k', 'thinking']) if (bad in req) return error(400, 'invalid_request_error', bad + ' is not supported');
  const fmt = req.output_config?.format;
  if (fmt?.type !== 'json_schema' || fmt.schema?.type !== 'object' || !req.max_tokens || !Array.isArray(req.messages)) {
    return error(400, 'invalid_request_error', 'bad request shape');
  }
  const content = req.messages.at(-1)?.content;
  const blocks = Array.isArray(content) ? content : [{ type: 'text', text: String(content ?? '') }];
  const user = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const image = blocks.find((b) => b.type === 'image');
  if (image) {
    mockStats.imageCalls += 1;
    if (image.source?.type !== 'base64' || !/^image\/(jpeg|png|webp|gif)$/.test(image.source.media_type) || !image.source.data) {
      return error(400, 'invalid_request_error', 'bad image block');
    }
    const note = /<note>\n([\s\S]*?)\n<\/note>/.exec(user)?.[1] ?? '';
    if (note.includes('模擬空白')) return { status: 200, body: message(req.model, JSON.stringify({ understood: false, ops: [], options: [], assumptions: [] })) };
    return { status: 200, body: message(req.model, JSON.stringify(imageReply(note))) };
  }
  if (String(req.system).includes('建議產生器')) {
    mockStats.suggestCalls += 1;
    return { status: 200, body: message(req.model, JSON.stringify(suggestReply(user))) };
  }
  const command = /<command>\n([\s\S]*?)\n<\/command>/.exec(user)?.[1] ?? '';
  if (command.startsWith('模擬')) {
    if (command.includes('401')) return error(401, 'authentication_error', 'invalid x-api-key');
    if (command.includes('額度')) return error(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.');
    if (command.includes('忙碌')) return error(529, 'overloaded_error', 'Overloaded');
    if (command.includes('限流')) return error(429, 'rate_limit_error', 'rate limited');
    if (command.includes('截斷')) return { status: 200, body: message(req.model, '{"understood": true, "ops": [{"action": "ad', 'max_tokens') };
    if (command.includes('拒絕')) return { status: 200, body: { ...message(req.model, '', 'refusal'), content: [], stop_details: { type: 'refusal', category: null } } };
    if (command.includes('斷線')) return { drop: true };
    if (command.includes('亂碼')) return { status: 200, body: message(req.model, 'not json') };
    if (command.includes('惡意')) {
      return { status: 200, body: message(req.model, JSON.stringify({ understood: true, assumptions: ['<b>假設</b>'], ops: [{ action: 'add', target_id: '', title: '<img src=x onerror=alert(1)>', who: { scope: 'current', member_ids: [] }, when: { ...W0, type: 'once', month: 6, day: 1 } }] })) };
    }
  }
  return { status: 200, body: message(req.model, JSON.stringify(commandReply(user))) };
}
