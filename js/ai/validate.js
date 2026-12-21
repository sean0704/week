// 驗證 AI 回傳的操作，並轉成內部 ops。任何一項不合格就整次不套用。
import { resolveWhen, describeWhen, ResolveError } from '../core/resolve.js';
import { occurrences, membersOf } from '../core/expand.js';
import { addDays, diffDays, parse } from '../core/dates.js';
import { cleanText, LIMITS } from '../core/schema.js';

export class PlanError extends Error {}

export const NOT_UNDERSTOOD = '看不懂，請換個說法';
const MAX_OPS = 10;

const lower = (v) => (typeof v === 'string' ? v.toLowerCase() : v);
const pos = (v) => (Number.isInteger(v) && v > 0 ? v : null);

// AI 的哨兵值（0、""、"none"）→ resolveWhen 用的 null。
export function toSpec(w) {
  if (!w || typeof w !== 'object') return null;
  const type = lower(w.type);
  if (type === 'none' || !['once', 'recurring', 'age'].includes(type)) return null;
  const ref = lower(w.year_ref);
  const none = (v) => (lower(v) === 'none' || v === '' ? null : lower(v));
  return {
    type,
    year: ref === 'absolute' ? pos(w.year_value) : null,
    year_offset: ref === 'offset' && Number.isInteger(w.year_value) ? w.year_value : null,
    month: pos(w.month),
    day: pos(w.day),
    part: none(w.part),
    season: none(w.season),
    relative: {
      unit: none(w.relative_unit),
      amount: none(w.relative_unit) && Number.isInteger(w.relative_amount) ? w.relative_amount : null,
      weekday: pos(w.weekday),
    },
    duration_days: pos(w.duration_days),
    every: pos(w.every),
    unit: none(w.unit),
    age: type === 'age' && Number.isInteger(w.age) ? w.age : null,
    past: lower(w.tense) === 'past',
  };
}

export function whoLabel(who, doc) {
  if (who === 'family') return '全家';
  return who.map((id) => doc.members.find((m) => m.id === id)?.name ?? '？').join('、');
}

function resolveWho(w, ctx, mentioned) {
  const scope = lower(w?.scope);
  const ids = new Set(ctx.doc.members.map((m) => m.id));
  if (scope === 'family') return 'family';
  if (scope === 'members') {
    const list = [...new Set(Array.isArray(w.member_ids) ? w.member_ids : [])];
    if (!list.length || !list.every((id) => ids.has(id))) throw new PlanError(NOT_UNDERSTOOD);
    mentioned.value = true;
    return list;
  }
  if (scope === 'current') return ctx.selected === 'family' ? 'family' : [ctx.selected];
  return null; // unchanged
}

// 修改時沒說年份／天數，就沿用原本的。
function inheritFromOld(spec, old) {
  if (old.type !== 'once' || spec.type !== 'once') return;
  const relative = spec.relative.unit != null;
  if (spec.year == null && spec.year_offset == null && !relative && (spec.month || spec.season)) {
    spec.year = parse(old.start).y;
  }
  if (spec.duration_days == null && (old.precision === 'day' || old.precision === 'part')) {
    const len = diffDays(old.end, old.start) + 1;
    if (len > 1) spec.duration_days = len;
  }
}

function pickOccurrence(item, doc, today) {
  if (item.when.type === 'once') return item.when.start;
  const m = membersOf(item, doc)[0];
  if (!m) return null;
  const list = occurrences(item, addDays(today, -400), addDays(today, 366 * 5), m).filter((o) => !item.done.includes(o.key));
  const next = list.find((o) => o.end >= addDays(today, -14)) ?? list[list.length - 1];
  return next?.key ?? null;
}

// result：AI 的 JSON。ctx：{ doc, selected, today, newId }。
// 回傳 { ops, lines, notes }。
export function planFromAI(result, ctx, { maxOps = MAX_OPS } = {}) {
  if (!result || result.understood !== true || !Array.isArray(result.ops) || result.ops.length === 0) {
    throw new PlanError(NOT_UNDERSTOOD);
  }
  if (result.ops.length > maxOps) throw new PlanError(`一次最多處理 ${maxOps} 件事，請分開說`);
  const ops = [], lines = [], notes = [];
  const touched = new Set();
  for (const a of Array.isArray(result.assumptions) ? result.assumptions.slice(0, 4) : []) {
    const s = cleanText(a, 40);
    if (s) notes.push(s);
  }
  try {
    for (const raw of result.ops) {
      const action = lower(raw?.action);
      const mentioned = { value: false };
      if (action === 'add') {
        const title = cleanText(raw.title, LIMITS.title);
        const spec = toSpec(raw.when);
        if (!title || !spec) throw new PlanError(NOT_UNDERSTOOD);
        let who = resolveWho(raw.who, ctx, mentioned) ?? (ctx.selected === 'family' ? 'family' : [ctx.selected]);
        if (spec.type === 'age' && who === 'family') {
          // 里程碑要有明確的人：全家只有一位時就是他，否則無法判斷。
          if (ctx.doc.members.length === 1) who = [ctx.doc.members[0].id];
          else throw new PlanError('這是哪一位的里程碑？請加上稱呼再說一次');
        }
        const r = resolveWhen(spec, ctx.today);
        notes.push(...r.notes);
        ops.push({ t: 'item.add', item: { id: ctx.newId(), title, note: '', who, when: r.when } });
        lines.push(`新增「${title}」・${whoLabel(who, ctx.doc)}・${describeWhen(r.when)}`);
        continue;
      }
      const item = ctx.doc.items.find((x) => x.id === raw?.target_id);
      if (!item || touched.has(item.id)) throw new PlanError(NOT_UNDERSTOOD);
      touched.add(item.id);
      if (action === 'delete') {
        ops.push({ t: 'item.remove', id: item.id, rev: item.rev });
        lines.push(`刪除「${item.title}」・${whoLabel(item.who, ctx.doc)}・${describeWhen(item.when)}`);
      } else if (action === 'complete') {
        const key = pickOccurrence(item, ctx.doc, ctx.today);
        if (!key) throw new PlanError(NOT_UNDERSTOOD);
        ops.push({ t: 'item.done', id: item.id, key, on: true });
        lines.push(`完成「${item.title}」`);
      } else if (action === 'update') {
        const set = {};
        const title = cleanText(raw.title, LIMITS.title);
        if (title && title !== item.title) set.title = title;
        const who = resolveWho(raw.who, ctx, mentioned);
        if (who && lower(raw.who?.scope) !== 'current' && JSON.stringify(who) !== JSON.stringify(item.who)) set.who = who;
        const spec = toSpec(raw.when);
        if (spec) {
          inheritFromOld(spec, item.when);
          const r = resolveWhen(spec, ctx.today);
          notes.push(...r.notes);
          if (JSON.stringify(r.when) !== JSON.stringify(item.when)) set.when = r.when;
        }
        if (!Object.keys(set).length) throw new PlanError('這筆事項已經是這樣了，沒有需要變更的地方');
        const after = { ...item, ...set };
        if (after.when.type === 'age' && after.who === 'family') throw new PlanError('里程碑需要指定是哪一位');
        ops.push({ t: 'item.update', id: item.id, rev: item.rev, set });
        lines.push(`修改「${after.title}」・${whoLabel(after.who, ctx.doc)}・${describeWhen(after.when)}`);
      } else {
        throw new PlanError(NOT_UNDERSTOOD);
      }
    }
  } catch (e) {
    if (e instanceof ResolveError) throw new PlanError(NOT_UNDERSTOOD);
    throw e;
  }
  return { ops, lines, notes: [...new Set(notes)].slice(0, 4) };
}

export const IMAGE_EMPTY = '圖片裡找不到可以記下的日期或事項';
const MAX_IMAGE_OPS = 30, MAX_OPTIONS = 8;

const sameItem = (a, b) => a.title === b.title && JSON.stringify(a.who) === JSON.stringify(b.who) && JSON.stringify(a.when) === JSON.stringify(b.when);

// 把單一個 AI op 轉成計畫；不合格回傳 null。
function planOne(raw, ctx) {
  try {
    return planFromAI({ understood: true, ops: [raw], assumptions: [] }, ctx);
  } catch (e) {
    if (e instanceof PlanError) return null;
    throw e;
  }
}

// 圖片辨識的結果：逐筆驗證，不合格或重複的略過（一張圖常有十幾筆，不因一筆有問題就全部作廢）。
// 回傳 { ops, lines, notes, options: [{ text, reason, op }], skipped, duplicates }；
// ops 與 options 都是空的時候丟出 PlanError。
export function planImage(result, ctx) {
  if (!result || typeof result !== 'object') throw new PlanError(IMAGE_EMPTY);
  const ops = [], lines = [], notes = [], options = [];
  const touched = new Set(), added = [];
  let skipped = 0, duplicates = 0;
  for (const a of Array.isArray(result.assumptions) ? result.assumptions.slice(0, 4) : []) {
    const s = cleanText(a, 40);
    if (s) notes.push(s);
  }
  // 與既有事項或前面幾筆完全相同（例如同一張圖傳了兩次）就不再新增。
  const isDup = (op) => op.t === 'item.add' && [...ctx.doc.items, ...added].some((it) => sameItem(it, op.item));
  const rawOps = result.understood === true && Array.isArray(result.ops) ? result.ops : [];
  if (rawOps.length > MAX_IMAGE_OPS) skipped += rawOps.length - MAX_IMAGE_OPS;
  for (const raw of rawOps.slice(0, MAX_IMAGE_OPS)) {
    const p = planOne(raw, ctx);
    const op = p?.ops[0];
    if (!op) { skipped += 1; continue; }
    if (isDup(op)) { duplicates += 1; continue; }
    if (op.id) {
      if (touched.has(op.id)) { skipped += 1; continue; }
      touched.add(op.id);
    }
    if (op.t === 'item.add') added.push(op.item);
    ops.push(op);
    lines.push(p.lines[0]);
    notes.push(...p.notes);
  }
  const seen = [];
  for (const o of (Array.isArray(result.options) ? result.options : []).slice(0, MAX_OPTIONS)) {
    const p = planOne(o?.op, ctx);
    const op = p?.ops[0];
    if (!op || isDup(op) || (op.id && touched.has(op.id))) continue;
    if (seen.includes(p.lines[0])) continue;
    seen.push(p.lines[0]);
    options.push({ text: p.lines[0], reason: cleanText(o.reason, 24), op: o.op });
  }
  if (!ops.length && !options.length) {
    throw new PlanError(duplicates ? '圖片裡的事項先前都已經記過了' : IMAGE_EMPTY);
  }
  if (duplicates) notes.push(`有 ${duplicates} 筆先前已記過，沒有重複新增`);
  if (skipped) notes.push(`有 ${skipped} 筆讀不清楚，已略過`);
  return { ops, lines, notes: [...new Set(notes)].slice(0, 5), options, skipped, duplicates };
}
