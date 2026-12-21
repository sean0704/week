// 週期展開、剩餘次數、近期清單、格子標記。日期運算全部在這裡，不交給 AI。
import {
  parse, dn, ds, addDays, clampDate, monthEnd, weekday, birthdayIn, lifeEnd, cellOf, yearCell,
  seasonWindow, partRange, fmt,
} from './dates.js';

export function membersOf(item, doc) {
  if (item.who === 'family') return doc.members;
  return doc.members.filter((m) => item.who.includes(m.id));
}

function yearlyOcc(w, y) {
  const a = w.anchor;
  if (a.kind === 'date') {
    const start = clampDate(y, a.month, a.day);
    return { start, end: addDays(start, w.durationDays - 1) };
  }
  if (a.kind === 'part') return partRange(y, a.month, a.part, w.durationDays > 1 ? w.durationDays : 0);
  if (a.kind === 'month') return { start: fmt(y, a.month, 1), end: monthEnd(y, a.month) };
  return seasonWindow(a.season, y);
}

function monthlyOcc(w, idx) {
  const y = Math.floor(idx / 12), m = (idx % 12) + 1;
  if (w.anchor.kind === 'day') {
    const start = clampDate(y, m, w.anchor.day);
    return { start, end: addDays(start, w.durationDays - 1) };
  }
  return partRange(y, m, w.anchor.part, w.durationDays > 1 ? w.durationDays : 0);
}

// 回傳 [lo, hi] 之間（以發生的起訖與範圍有重疊為準）的各次發生。
// member 用於里程碑與「標到預計壽命為止」。
export function occurrences(item, lo, hi, member = null) {
  const w = item.when;
  const out = [];
  let cap = hi;
  if (member) {
    const le = lifeEnd(member.birth, member.lifespan);
    if (le < cap) cap = le;
    if (member.birth > lo) lo = member.birth;
  }
  const push = (o) => {
    if (o.end < lo || o.start > cap) return;
    if (item.skip.includes(o.start)) return;
    out.push({ start: o.start, end: o.end, key: o.start });
  };
  if (w.type === 'once') {
    push({ start: w.start, end: w.end });
  } else if (w.type === 'age') {
    if (member) {
      const d = birthdayIn(member.birth, w.age);
      push({ start: d, end: d });
    }
  } else {
    if (w.until && w.until < cap) cap = w.until;
    if (cap < lo) return out;
    if (w.unit === 'year') {
      let y0 = parse(w.from).y;
      if (yearlyOcc(w, y0).end < w.from) y0 += 1;
      const yLo = parse(lo).y - 1;
      let k = Math.max(0, Math.ceil((yLo - y0) / w.every));
      for (; ; k++) {
        const o = yearlyOcc(w, y0 + k * w.every);
        if (o.start > cap) break;
        push(o);
      }
    } else if (w.unit === 'month') {
      const f = parse(w.from);
      let i0 = f.y * 12 + f.m - 1;
      if (monthlyOcc(w, i0).end < w.from) i0 += 1;
      const l = parse(lo);
      let k = Math.max(0, Math.ceil((l.y * 12 + l.m - 2 - i0) / w.every));
      for (; ; k++) {
        const o = monthlyOcc(w, i0 + k * w.every);
        if (o.start > cap) break;
        push(o);
      }
    } else {
      let d0 = dn(w.from);
      d0 += (w.anchor.weekday - weekday(w.from) + 7) % 7;
      const step = 7 * w.every;
      let k = Math.max(0, Math.ceil((dn(lo) - w.durationDays - d0) / step));
      for (; ; k++) {
        const s = ds(d0 + k * step);
        if (s > cap) break;
        push({ start: s, end: addDays(s, w.durationDays - 1) });
      }
    }
  }
  return out;
}

// 從今天起到預計壽命為止還會發生幾次；單次事件回傳 null。
export function remainingCount(item, member, today) {
  if (item.when.type !== 'recur') return null;
  return occurrences(item, today, '2300-12-31', member).filter((o) => o.start >= today).length;
}

// 下一次（含進行中）尚未結束的發生。
export function nextOccurrence(item, member, today) {
  const far = addDays(today, 366 * 101);
  return occurrences(item, today, far, member)[0] ?? null;
}

// 近期清單。scope：成員編號或 'family'（全部）。
export function upcoming(doc, today, horizonDays, scope = 'family') {
  const hi = addDays(today, horizonDays);
  const rows = new Map();
  for (const item of doc.items) {
    for (const m of membersOf(item, doc)) {
      if (scope !== 'family' && m.id !== scope) continue;
      for (const o of occurrences(item, today, hi, m)) {
        const k = item.id + '|' + o.start;
        let r = rows.get(k);
        if (!r) {
          r = { item, start: o.start, end: o.end, key: o.key, members: [], done: item.done.includes(o.key), remaining: {} };
          rows.set(k, r);
        }
        r.members.push(m.id);
        const n = remainingCount(item, m, today);
        if (n != null) r.remaining[m.id] = n;
      }
    }
  }
  return [...rows.values()].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.item.title.localeCompare(b.item.title)));
}

// 回顧：已經過去的單次事項與里程碑（由近到遠）。週期事件次數太多，不列入。
export function pastEvents(doc, today, scope = 'family') {
  if (!doc.members.length) return [];
  const lo = doc.members.reduce((d, m) => (m.birth < d ? m.birth : d), today);
  const hi = addDays(today, -1);
  return itemsInRange(doc, scope === 'family' ? null : scope, lo, hi)
    .filter((r) => r.item.when.type !== 'recur' && r.end <= hi)
    .reverse();
}

// 某段日期內與成員有關的事項（格子面板用）。memberId 為 null 時看所有成員。
export function itemsInRange(doc, memberId, lo, hi) {
  const rows = new Map();
  for (const item of doc.items) {
    for (const m of membersOf(item, doc)) {
      if (memberId && m.id !== memberId) continue;
      for (const o of occurrences(item, lo, hi, m)) {
        const k = item.id + '|' + o.start;
        let r = rows.get(k);
        if (!r) {
          r = { item, start: o.start, end: o.end, key: o.key, members: [], done: item.done.includes(o.key) };
          rows.set(k, r);
        }
        r.members.push(m.id);
      }
    }
  }
  return [...rows.values()].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

export const MARK = { once: 1, recur: 2, age: 4, done: 8 };

// 個人格子標記：Map<row*52+col, 位元旗標>
export function cellMarks(doc, member) {
  const marks = new Map();
  const lo = member.birth, hi = lifeEnd(member.birth, member.lifespan);
  for (const item of doc.items) {
    if (item.who !== 'family' && !item.who.includes(member.id)) continue;
    const bit = MARK[item.when.type];
    for (const o of occurrences(item, lo, hi, member)) {
      const a = cellOf(member.birth, o.start < lo ? lo : o.start);
      const b = cellOf(member.birth, o.end > hi ? hi : o.end);
      for (let i = a.row * 52 + a.col; i <= b.row * 52 + b.col; i++) {
        marks.set(i, (marks.get(i) ?? 0) | bit);
      }
    }
  }
  return marks;
}

// 全家總覽標記（以 1/1 為起點的西元年格子）：Map<year*52+col, 位元旗標>
export function yearMarks(doc, member) {
  const marks = new Map();
  const lo = member.birth, hi = lifeEnd(member.birth, member.lifespan);
  for (const item of doc.items) {
    if (item.who !== 'family' && !item.who.includes(member.id)) continue;
    const bit = MARK[item.when.type];
    for (const o of occurrences(item, lo, hi, member)) {
      const a = yearCell(o.start < lo ? lo : o.start);
      const b = yearCell(o.end > hi ? hi : o.end);
      for (let i = a.year * 52 + a.col; i <= b.year * 52 + b.col; i++) {
        marks.set(i, (marks.get(i) ?? 0) | bit);
      }
    }
  }
  return marks;
}
