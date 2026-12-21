// 直接從瀏覽器呼叫 Claude API（structured outputs）。金鑰只存在記憶體中。
import { AI } from '../config.js';

export class AIError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // auth | credit | busy | network | truncated | refused | bad
  }
}

const MESSAGES = {
  nokey: 'AI 尚未設定金鑰，仍可手動新增與編輯',
  auth: 'AI 金鑰無效或已過期，請管理者更換金鑰',
  credit: '本月 AI 額度已用完，下個月會自動恢復；仍可手動新增',
  busy: 'AI 目前忙碌，請稍後再試',
  network: '連線失敗，請檢查網路',
  truncated: 'AI 回覆不完整，請把句子拆短再試',
  refused: 'AI 無法處理這句話，請換個說法',
  bad: 'AI 回覆的格式不正確，請再試一次',
};

export const aiMessage = (kind) => MESSAGES[kind] ?? MESSAGES.bad;

async function send(apiKey, body, withFallback, timeoutMs = AI.timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(AI.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': AI.apiVersion,
        'anthropic-dangerous-direct-browser-access': 'true',
        ...(withFallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
      },
      body: JSON.stringify(withFallback ? { ...body, fallbacks: 'default' } : body),
      signal: ctrl.signal,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { res, data };
  } catch {
    throw new AIError('network', MESSAGES.network);
  } finally {
    clearTimeout(timer);
  }
}

// 回傳解析後的 JSON 物件；失敗時丟出 AIError。
// image（選填）：{ mediaType, data }，data 為 base64。圖片只隨這一次請求送出，不會儲存。
export async function callClaude({ apiKey, system, user, schema, image, timeoutMs }) {
  if (!apiKey) throw new AIError('nokey', MESSAGES.nokey);
  const body = {
    model: AI.model,
    max_tokens: AI.maxTokens,
    system,
    messages: [{
      role: 'user',
      content: image
        ? [{ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }, { type: 'text', text: user }]
        : user,
    }],
    output_config: { effort: AI.effort, format: { type: 'json_schema', schema } },
  };
  const useFallback = AI.refusalFallback && !AI.model.includes('haiku');
  let { res, data } = await send(apiKey, body, useFallback, timeoutMs);
  // 備援參數若不被接受，改用不含備援的請求再試一次。
  if (useFallback && res.status === 400 && !/credit balance/i.test(String(data?.error?.message ?? ''))) {
    ({ res, data } = await send(apiKey, body, false, timeoutMs));
  }
  if (!res.ok) {
    const msg = String(data?.error?.message ?? '');
    const type = String(data?.error?.type ?? '');
    if (res.status === 401 || res.status === 403) throw new AIError('auth', MESSAGES.auth);
    if (/credit balance|billing/i.test(msg) || type === 'billing_error') throw new AIError('credit', MESSAGES.credit);
    if (res.status === 429 || res.status >= 500) throw new AIError('busy', MESSAGES.busy);
    throw new AIError('bad', MESSAGES.bad);
  }
  if (data?.stop_reason === 'max_tokens') throw new AIError('truncated', MESSAGES.truncated);
  if (data?.stop_reason === 'refusal') throw new AIError('refused', MESSAGES.refused);
  if (data?.stop_reason !== 'end_turn') throw new AIError('bad', MESSAGES.bad);
  const text = (Array.isArray(data.content) ? data.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('');
  try {
    return JSON.parse(text);
  } catch {
    throw new AIError('bad', MESSAGES.bad);
  }
}
