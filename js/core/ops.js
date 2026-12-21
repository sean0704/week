// 所有資料變更都以 ops 表示。applyOps 回傳新資料與可還原的 inverse ops。
import { validateDoc, validateMember, validateItem, validateWhen, LIMITS, COLORS, cleanText, docBytes } from './schema.js';
import { isValidDate } from './dates.js';

export class OpError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // 'conflict' | 'invalid'
  }
}

const conflict = (m) => new OpError('conflict', m);
const invalid = (m) => new OpError('invalid', m);
const clone = (v) => JSON.parse(JSON.stringify(v));

export function newItemId() {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36];
  return 'i_' + s;
}

export function defaultMemberName(doc) {
  for (let n = 1; n <= LIMITS.members; n++) {
    if (!doc.members.some((m) => m.name === '成員' + n)) return '成員' + n;
  }
  return '成員';
}

export function nextColor(doc) {
  return COLORS.find((c) => !doc.members.some((m) => m.color === c)) ?? COLORS[0];
}

const MEMBER_FIELDS = ['name', 'aliases', 'birth', 'lifespan', 'color'];
const ITEM_FIELDS = ['title', 'note', 'who', 'when'];

function findItem(doc, id) {
  const i = doc.items.findIndex((x) => x.id === id);
  if (i < 0) throw conflict('這筆事項已被刪除');
  return i;
}

function toggleKey(list, key, on) {
  const has = list.includes(key);
  if (on && !has) list.push(key);
  if (!on && has) list.splice(list.indexOf(key), 1);
  list.sort();
  return has;
}

function applyOne(doc, op, inv) {
  if (!op || typeof op !== 'object') throw invalid('操作格式不正確');
  switch (op.t) {
    case 'member.add': {
      if (doc.members.length >= LIMITS.members) throw invalid('成員最多 4 位');
      const src = op.member ?? {};
      const m = {
        id: 'm' + doc.nextMemberSeq,
        name: cleanText(src.name, LIMITS.name) || defaultMemberName(doc),
        aliases: Array.isArray(src.aliases) ? src.aliases : [],
        birth: src.birth,
        lifespan: src.lifespan ?? 80,
        color: src.color ?? nextColor(doc),
      };
      const e = validateMember(m);
      if (e) throw invalid(e);
      doc.nextMemberSeq += 1;
      doc.members.push(m);
      inv.push({ t: 'member.remove', id: m.id });
      return;
    }
    case 'member.put': {
      if (doc.members.length >= LIMITS.members) throw conflict('成員已滿，無法復原');
      if (doc.members.some((m) => m.id === op.member?.id)) throw conflict('成員已存在');
      const e = validateMember(op.member);
      if (e) throw invalid(e);
      doc.members.splice(Math.min(op.index ?? doc.members.length, doc.members.length), 0, clone(op.member));
      doc.nextMemberSeq = Math.max(doc.nextMemberSeq, +op.member.id.slice(1) + 1);
      inv.push({ t: 'member.remove', id: op.member.id });
      return;
    }
    case 'member.update': {
      const m = doc.members.find((x) => x.id === op.id);
      if (!m) throw conflict('這位成員已被移除');
      const old = {};
      for (const k of Object.keys(op.set ?? {})) {
        if (!MEMBER_FIELDS.includes(k)) throw invalid('成員欄位不正確');
        old[k] = clone(m[k]);
        m[k] = clone(op.set[k]);
      }
      const e = validateMember(m);
      if (e) throw invalid(e);
      inv.push({ t: 'member.update', id: m.id, set: old });
      return;
    }
    case 'member.remove': {
      const idx = doc.members.findIndex((x) => x.id === op.id);
      if (idx < 0) throw conflict('這位成員已被移除');
      if (doc.members.length <= 1) throw invalid('至少要保留一位成員');
      const member = doc.members[idx];
      const back = [];
      // 只屬於他的事項一併刪除；多人事項把他移出；全家事項不變。
      for (let i = doc.items.length - 1; i >= 0; i--) {
        const it = doc.items[i];
        if (it.who === 'family' || !it.who.includes(op.id)) continue;
        if (it.who.length === 1) {
          back.push({ t: 'item.put', item: clone(it), index: i });
          doc.items.splice(i, 1);
        } else {
          back.push({ t: 'item.update', id: it.id, set: { who: clone(it.who) }, keepRev: true });
          it.who = it.who.filter((x) => x !== op.id);
        }
      }
      doc.members.splice(idx, 1);
      // inverse 會被整體反轉執行：先放回成員，再由小到大放回事項。
      inv.push(...back);
      inv.push({ t: 'member.put', member: clone(member), index: idx });
      return;
    }
    case 'item.add': {
      if (doc.items.length >= LIMITS.items) throw invalid('事項數量已達上限');
      const src = op.item ?? {};
      if (doc.items.some((x) => x.id === src.id)) throw conflict('事項已存在');
      const it = {
        id: src.id,
        rev: 1,
        title: cleanText(src.title, LIMITS.title),
        note: cleanText(src.note, LIMITS.note),
        who: clone(src.who),
        when: clone(src.when),
        done: [],
        skip: [],
      };
      const e = validateItem(it, new Set(doc.members.map((m) => m.id)));
      if (e) throw invalid(e);
      doc.items.push(it);
      inv.push({ t: 'item.remove', id: it.id, rev: 1 });
      return;
    }
    case 'item.put': {
      if (doc.items.some((x) => x.id === op.item?.id)) throw conflict('事項已存在');
      if (doc.items.length >= LIMITS.items) throw invalid('事項數量已達上限');
      const it = clone(op.item);
      const ids = new Set(doc.members.map((m) => m.id));
      if (Array.isArray(it.who)) {
        it.who = it.who.filter((x) => ids.has(x));
        if (!it.who.length) throw conflict('這筆事項的成員已不存在');
      }
      const e = validateItem(it, ids);
      if (e) throw invalid(e);
      doc.items.splice(Math.min(op.index ?? doc.items.length, doc.items.length), 0, it);
      inv.push({ t: 'item.remove', id: it.id, rev: it.rev });
      return;
    }
    case 'item.update': {
      const it = doc.items[findItem(doc, op.id)];
      if (op.rev != null && op.rev !== it.rev) throw conflict('這筆事項已被其他人修改');
      const old = {};
      for (const k of Object.keys(op.set ?? {})) {
        if (!ITEM_FIELDS.includes(k)) throw invalid('事項欄位不正確');
        old[k] = clone(it[k]);
        it[k] = k === 'title' ? cleanText(op.set[k], LIMITS.title) : k === 'note' ? cleanText(op.set[k], LIMITS.note) : clone(op.set[k]);
      }
      if (op.set?.who && Array.isArray(it.who)) {
        const ids = new Set(doc.members.map((m) => m.id));
        if (op.keepRev) it.who = it.who.filter((x) => ids.has(x));
      }
      if (op.set?.when) {
        // 時間改變後，舊的完成／略過紀錄不再對得上。
        old.done = clone(it.done);
        old.skip = clone(it.skip);
        if (!op.restoreKeys) { it.done = []; it.skip = []; }
      }
      if (op.restoreKeys) {
        it.done = clone(op.restoreKeys.done);
        it.skip = clone(op.restoreKeys.skip);
      }
      const oldRev = it.rev;
      if (Number.isInteger(op.setRev)) it.rev = op.setRev;
      else if (!op.keepRev) it.rev += 1;
      const e = validateItem(it, new Set(doc.members.map((m) => m.id)));
      if (e) throw invalid(e);
      const back = { t: 'item.update', id: it.id, set: {} };
      for (const k of Object.keys(old)) if (ITEM_FIELDS.includes(k)) back.set[k] = old[k];
      if ('done' in old) back.restoreKeys = { done: old.done, skip: old.skip };
      if (op.keepRev) back.keepRev = true;
      else { back.rev = it.rev; back.setRev = oldRev; }
      inv.push(back);
      return;
    }
    case 'item.remove': {
      const i = findItem(doc, op.id);
      if (op.rev != null && op.rev !== doc.items[i].rev) throw conflict('這筆事項已被其他人修改');
      inv.push({ t: 'item.put', item: clone(doc.items[i]), index: i });
      doc.items.splice(i, 1);
      return;
    }
    case 'item.done':
    case 'item.skip': {
      const it = doc.items[findItem(doc, op.id)];
      if (!isValidDate(op.key)) throw invalid('日期不正確');
      const list = op.t === 'item.done' ? it.done : it.skip;
      const on = op.on !== false;
      const had = toggleKey(list, op.key, on);
      if (list.length > LIMITS.keys) throw invalid('紀錄過多');
      if (had !== on) inv.push({ t: op.t, id: it.id, key: op.key, on: had });
      return;
    }
    case 'doc.replace': {
      const e = validateDoc(op.doc);
      if (e) throw invalid(e);
      inv.push({ t: 'doc.replace', doc: clone(doc) });
      for (const k of Object.keys(doc)) delete doc[k];
      Object.assign(doc, clone(op.doc));
      return;
    }
    default:
      throw invalid('不支援的操作');
  }
}

// 全有或全無。inverse 依相反順序排列，可直接再丟給 applyOps。
export function applyOps(doc, ops) {
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > 200) throw invalid('操作數量不正確');
  const next = clone(doc);
  const steps = [];
  for (const op of ops) {
    const inv = [];
    applyOne(next, op, inv);
    steps.push(inv);
  }
  const e = validateDoc(next);
  if (e) throw invalid(e);
  if (docBytes(next) > LIMITS.docBytes) throw invalid('資料量超過上限');
  const inverse = [];
  for (let i = steps.length - 1; i >= 0; i--) inverse.push(...steps[i].slice().reverse());
  return { doc: next, inverse };
}

export { validateWhen };
