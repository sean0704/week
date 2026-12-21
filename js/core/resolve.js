// 把 AI 回傳的「時間描述」換成實際日期／規則。所有日期計算都在這裡，AI 不做加減。
import {
  parse, fmt, addDays, clampDate, monthEnd, weekday, daysInMonth, dn, ds,
  seasonWindow, partRange, SEASONS, PARTS,
} from './dates.js';

export class ResolveError extends Error {}

const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const WD = ['', '一', '二', '三', '四', '五', '六', '日'];

// spec：AI schema 的 when 物件。回傳 { when, notes }，notes 是程式採用的預設說明。
export function resolveWhen(spec, today) {
  if (!spec || typeof spec !== 'object') throw new ResolveError('缺少時間');
  const t = parse(today);
  const notes = [];
  const dur = int(spec.duration_days, 1, 366);

  if (spec.type === 'age') {
    const age = int(spec.age, 0, 120);
    if (age == null) throw new ResolveError('年齡不正確');
    return { when: { type: 'age', age }, notes };
  }

  let year = int(spec.year, 1900, 2300);
  const yo = int(spec.year_offset, -120, 120);
  if (year == null && yo != null) year = t.y + yo;
  let month = int(spec.month, 1, 12);
  const day = int(spec.day, 1, 31);
  const part = Object.hasOwn(PARTS, spec.part ?? '') ? spec.part : null;
  const season = Object.hasOwn(SEASONS, spec.season ?? '') ? spec.season : null;
  const rel = spec.relative ?? {};
  const relAmt = int(rel.amount, -5000, 5000);
  const relWd = int(rel.weekday, 1, 7);

  if (spec.type === 'recurring') {
    const every = int(spec.every, 1, 100) ?? 1;
    const unit = ['year', 'month', 'week'].includes(spec.unit) ? spec.unit : 'year';
    let anchor;
    if (unit === 'year') {
      if (season) anchor = { kind: 'season', season };
      else if (month && day) anchor = { kind: 'date', month, day };
      else if (month && part) anchor = { kind: 'part', month, part };
      else if (month) anchor = { kind: 'month', month };
      else {
        anchor = { kind: 'month', month: t.m };
        notes.push(`沒說幾月，先以 ${t.m} 月計`);
      }
    } else if (unit === 'month') {
      if (day) anchor = { kind: 'day', day };
      else if (part) anchor = { kind: 'part', part };
      else {
        anchor = { kind: 'day', day: t.d };
        notes.push(`沒說幾號，先以每月 ${t.d} 日計`);
      }
    } else {
      anchor = { kind: 'weekday', weekday: relWd ?? weekday(today) };
      if (!relWd) notes.push(`沒說星期幾，先以週${WD[weekday(today)]}計`);
    }
    const from = year != null && fmt(year, 1, 1) > today ? fmt(year, 1, 1) : today;
    return { when: { type: 'recur', every, unit, anchor, from, until: null, durationDays: dur ?? 1 }, notes };
  }

  if (spec.type !== 'once') throw new ResolveError('時間類型不正確');

  // 相對時間：N 天後、下週三、下個月。
  if (rel.unit === 'day' && relAmt != null) {
    const start = addDays(today, relAmt);
    return { when: { type: 'once', start, end: addDays(start, (dur ?? 1) - 1), precision: 'day' }, notes };
  }
  if (rel.unit === 'week' && relAmt != null) {
    const monday = dn(today) - (weekday(today) - 1) + relAmt * 7;
    if (relWd) {
      const start = ds(monday + relWd - 1);
      return { when: { type: 'once', start, end: addDays(start, (dur ?? 1) - 1), precision: 'day' }, notes };
    }
    const start = ds(monday);
    return { when: { type: 'once', start, end: addDays(start, (dur ?? 7) - 1), precision: 'part' }, notes };
  }
  if (rel.unit === 'month' && relAmt != null && month == null) {
    const idx = t.y * 12 + (t.m - 1) + relAmt;
    year = Math.floor(idx / 12);
    month = (idx % 12) + 1;
  }
  if (rel.unit === 'year' && relAmt != null && year == null) year = t.y + relAmt;

  // 沒說年份時：未來的事取下一個尚未過去的時間；已經發生的事（past）取最近一次已開始的時間。
  const past = spec.past === true;
  const pickYear = (endOf, startOf) => {
    if (year != null) return year;
    if (past) {
      const y = startOf(t.y) <= today ? t.y : t.y - 1;
      notes.push(y === t.y ? `沒說年份，當作今年（${y}）` : `沒說年份，當作去年（${y}）`);
      return y;
    }
    const y = endOf(t.y) >= today ? t.y : t.y + 1;
    if (y !== t.y) notes.push(`沒說年份，當作明年（${y}）`);
    return y;
  };

  if (season) {
    const y = pickYear((yy) => seasonWindow(season, yy).end, (yy) => seasonWindow(season, yy).start);
    const w = seasonWindow(season, y);
    return { when: { type: 'once', start: w.start, end: w.end, precision: 'season' }, notes };
  }
  if (month && day) {
    const y = pickYear((yy) => clampDate(yy, month, day), (yy) => clampDate(yy, month, day));
    const start = clampDate(y, month, day);
    return { when: { type: 'once', start, end: addDays(start, (dur ?? 1) - 1), precision: 'day' }, notes };
  }
  if (month && part) {
    const y = pickYear((yy) => partRange(yy, month, part, 0).end, (yy) => partRange(yy, month, part, 0).start);
    const r = partRange(y, month, part, dur ?? 0);
    return { when: { type: 'once', start: r.start, end: r.end, precision: 'part' }, notes };
  }
  if (month) {
    const y = pickYear((yy) => monthEnd(yy, month), (yy) => fmt(yy, month, 1));
    return { when: { type: 'once', start: fmt(y, month, 1), end: monthEnd(y, month), precision: 'month' }, notes };
  }
  if (day || part) {
    // 只說幾號或上中下旬：本月還沒過就本月，否則下個月。
    let idx = (year ?? t.y) * 12 + (t.m - 1);
    const at = (i) => {
      const y = Math.floor(i / 12), m = (i % 12) + 1;
      if (day) {
        const s = fmt(y, m, Math.min(day, daysInMonth(y, m)));
        return { start: s, end: addDays(s, (dur ?? 1) - 1) };
      }
      return partRange(y, m, part, dur ?? 0);
    };
    if (year == null && past) {
      if (at(idx).start > today) idx -= 1;
    } else if (year == null && at(idx).end < today) idx += 1;
    const r = at(idx);
    return { when: { type: 'once', start: r.start, end: r.end, precision: day ? 'day' : 'part' }, notes };
  }
  if (year != null) {
    return { when: { type: 'once', start: fmt(year, 1, 1), end: fmt(year, 12, 31), precision: 'year' }, notes };
  }
  notes.push('沒說時間，先記在今天');
  return { when: { type: 'once', start: today, end: addDays(today, (dur ?? 1) - 1), precision: 'day' }, notes };
}

const md = (s) => {
  const p = parse(s);
  return `${p.m}/${p.d}`;
};
const ymd = (s) => {
  const p = parse(s);
  return `${p.y}/${p.m}/${p.d}`;
};

export function describeRange(start, end) {
  if (start === end) return ymd(start);
  return parse(start).y === parse(end).y ? `${ymd(start)}–${md(end)}` : `${ymd(start)}–${ymd(end)}`;
}

// 給人看的時間說明。
export function describeWhen(w) {
  if (w.type === 'age') return `${w.age} 歲`;
  if (w.type === 'once') {
    const s = parse(w.start);
    if (w.precision === 'year') return `${s.y} 年`;
    if (w.precision === 'month') return `${s.y} 年 ${s.m} 月`;
    return describeRange(w.start, w.end);
  }
  const a = w.anchor;
  const n = w.every === 1 ? '' : ` ${w.every} `;
  let at = '';
  if (w.unit === 'year') {
    if (a.kind === 'date') at = `${a.month}/${a.day}`;
    else if (a.kind === 'part') at = `${a.month} 月${PARTS[a.part]}`;
    else if (a.kind === 'month') at = `${a.month} 月`;
    else at = SEASONS[a.season].label;
    return `每${n}年・${at}`;
  }
  if (w.unit === 'month') {
    at = a.kind === 'day' ? `${a.day} 日` : PARTS[a.part];
    return w.every === 1 ? `每月・${at}` : `每 ${w.every} 個月・${at}`;
  }
  return `每${n}週・週${WD[a.weekday]}`;
}
