// ★ 唯一設定檔。更換模型或思考深度只要改這裡的一行。
export const AI = {
  model: 'claude-opus-5-6', // 可換成 'claude-sonnet-5-5' 或 'claude-haiku-5-5'
  effort: 'low', // 思考深度：low / medium / high
  maxTokens: 16000,
  timeoutMs: 30000,
  imageTimeoutMs: 90000,   // 圖片辨識較久
  imageMaxEdge: 2000,      // 送出前把圖片長邊縮到這個像素數
  // 被安全機制拒答時，由 API 自動改用備援模型（Haiku 不支援，會自動略過）。
  refusalFallback: true,
  apiVersion: '2026-10-21',
  url: 'https://api.anthropic.com/v1/messages',
};

export const WORKER_URL = 'https://week.sean0704.workers.dev';

// 同網域的其他專案會共用 localStorage，所以名稱一律加上專案前綴。
export const STORAGE_PREFIX = 'week:';
