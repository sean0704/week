// 資料格式驗證與上限。網頁與 Worker 共用。
import { isValidDate, SEASONS, PARTS } from './dates.js';

export const LIMITS = {
  members: 4,
  items: 2000,
  title: 60,
  note: 300,
  name: 12,
  alias: 12,
  aliases: 8,
  keys: 500,
  docBytes: 1_000_000,
  lifespanMin: 50,
  lifespanMax: 120,
};

export const COLORS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];

export function emptyDoc() {
  return { schema: 1, nextMemberSeq: 1, members: [], items: [] };
}

const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const isStr = (v, max, min = 0) => typeof v === 'string' && v.length >= min && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const onlyKeys = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => keys.includes(k));

export function cleanText(s, max) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function validateMember(m) {
  if (!onlyKeys(m, ['id', 'name', 'aliases', 'birth', 'lifespan', 'color'])) return 'member: 欄位不正確';
  if (typeof m.id !== 'string' || !/^m[1-9]\d{0,5}$/.test(m.id)) return 'member: 編號不正確';
  if (!isStr(m.name, LIMITS.name, 1) || m.name !== m.name.trim()) return '稱呼需為 1–12 個字';
  if (!Array.isArray(m.aliases) || m.aliases.length > LIMITS.aliases || !m.aliases.every((a) => isStr(a, LIMITS.alias, 1))) return '別名格式不正確';
  if (!isValidDate(m.birth)) return '生日格式不正確';
  if (!isInt(m.lifespan, LIMITS.lifespanMin, LIMITS.lifespanMax)) return '預計壽命需在 50–120 之間';
  if (!COLORS.includes(m.color)) return '代表色不正確';
  return null;
}

export function validateWhen(w) {
  if (!w || typeof w !== 'object') return 'when: 缺少時間';
  if (w.type === 'once') {
    if (!onlyKeys(w, ['type', 'start', 'end', 'precision'])) return 'when: 欄位不正確';
    if (!isValidDate(w.start) || !isValidDate(w.end) || w.end < w.start) return 'when: 日期不正確';
    if (!['day', 'part', 'month', 'season', 'year'].includes(w.precision)) return 'when: 精度不正確';
    return null;
  }
  if (w.type === 'recur') {
    if (!onlyKeys(w, ['type', 'every', 'unit', 'anchor', 'from', 'until', 'durationDays'])) return 'when: 欄位不正確';
    if (!isInt(w.every, 1, 100)) return 'when: 週期不正確';
    if (!isValidDate(w.from)) return 'when: 起始日不正確';
    if (w.until !== null && !isValidDate(w.until)) return 'when: 結束日不正確';
    if (!isInt(w.durationDays, 1, 366)) return 'when: 天數不正確';
    const a = w.anchor;
    if (!a || typeof a !== 'object') return 'when: 缺少錨點';
    if (w.unit === 'year') {
      if (a.kind === 'date') return onlyKeys(a, ['kind', 'month', 'day']) && isInt(a.month, 1, 12) && isInt(a.day, 1, 31) ? null : 'when: 錨點不正確';
      if (a.kind === 'part') return onlyKeys(a, ['kind', 'month', 'part']) && isInt(a.month, 1, 12) && a.part in PARTS ? null : 'when: 錨點不正確';
      if (a.kind === 'month') return onlyKeys(a, ['kind', 'month']) && isInt(a.month, 1, 12) ? null : 'when: 錨點不正確';
      if (a.kind === 'season') return onlyKeys(a, ['kind', 'season']) && Object.hasOwn(SEASONS, a.season) ? null : 'when: 錨點不正確';
      return 'when: 錨點不正確';
    }
    if (w.unit === 'month') {
      if (a.kind === 'day') return onlyKeys(a, ['kind', 'day']) && isInt(a.day, 1, 31) ? null : 'when: 錨點不正確';
      if (a.kind === 'part') return onlyKeys(a, ['kind', 'part']) && a.part in PARTS ? null : 'when: 錨點不正確';
      return 'when: 錨點不正確';
    }
    if (w.unit === 'week') {
      return a.kind === 'weekday' && onlyKeys(a, ['kind', 'weekday']) && isInt(a.weekday, 1, 7) ? null : 'when: 錨點不正確';
    }
    return 'when: 單位不正確';
  }
  if (w.type === 'age') {
    return onlyKeys(w, ['type', 'age']) && isInt(w.age, 0, 120) ? null : 'when: 年齡不正確';
  }
  return 'when: 類型不正確';
}

export function validateItem(it, memberIds) {
  if (!onlyKeys(it, ['id', 'rev', 'title', 'note', 'who', 'when', 'done', 'skip'])) return 'item: 欄位不正確';
  if (typeof it.id !== 'string' || !/^i_[A-Za-z0-9]{6,24}$/.test(it.id)) return 'item: 編號不正確';
  if (!isInt(it.rev, 1, 1e9)) return 'item: rev 不正確';
  if (!isStr(it.title, LIMITS.title, 1)) return '標題需為 1–60 個字';
  if (!isStr(it.note, LIMITS.note)) return '備註過長';
  if (it.who !== 'family') {
    if (!Array.isArray(it.who) || it.who.length < 1 || new Set(it.who).size !== it.who.length) return '對象不正確';
    if (!it.who.every((id) => memberIds.has(id))) return '對象不存在';
  }
  const e = validateWhen(it.when);
  if (e) return e;
  if (it.when.type === 'age' && it.who === 'family') return '里程碑需指定成員';
  for (const k of ['done', 'skip']) {
    if (!Array.isArray(it[k]) || it[k].length > LIMITS.keys || !it[k].every(isValidDate)) return 'item: ' + k + ' 不正確';
  }
  return null;
}

// 回傳錯誤訊息；null 表示合格。
export function validateDoc(doc) {
  if (!onlyKeys(doc, ['schema', 'nextMemberSeq', 'members', 'items'])) return '資料格式不正確';
  if (doc.schema !== 1) return '不支援的資料版本';
  if (!isInt(doc.nextMemberSeq, 1, 999999)) return '資料格式不正確';
  if (!Array.isArray(doc.members) || doc.members.length > LIMITS.members) return '成員最多 4 位';
  if (!Array.isArray(doc.items) || doc.items.length > LIMITS.items) return '事項數量超過上限';
  const ids = new Set();
  for (const m of doc.members) {
    const e = validateMember(m);
    if (e) return e;
    if (ids.has(m.id)) return '成員編號重複';
    if (+m.id.slice(1) >= doc.nextMemberSeq) return '成員編號不正確';
    ids.add(m.id);
  }
  const itemIds = new Set();
  for (const it of doc.items) {
    const e = validateItem(it, ids);
    if (e) return e;
    if (itemIds.has(it.id)) return '事項編號重複';
    itemIds.add(it.id);
  }
  return null;
}

export function docBytes(doc) {
  return new TextEncoder().encode(JSON.stringify(doc)).length;
}

// 全家共用的密碼：6 到 64 個英文字母、數字或符號（不含空白與中文）。網頁與 Worker 共用同一條規則。
export const PASSCODE_RULE = '密碼是 6 到 64 個英文字母、數字或符號，不含空白';
export const isValidPasscode = (s) => typeof s === 'string' && /^[\x21-\x7E]{6,64}$/.test(s);
