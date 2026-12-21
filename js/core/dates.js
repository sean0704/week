// 民用日期運算：一律使用 'YYYY-MM-DD' 字串與整數日序數，不經過含時區的時間戳。

const RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLeap(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y, m) {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

export function isValidDate(s) {
  if (typeof s !== 'string') return false;
  const r = RE.exec(s);
  if (!r) return false;
  const y = +r[1], m = +r[2], d = +r[3];
  return y >= 1900 && y <= 2300 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export function parse(s) {
  const r = RE.exec(s);
  if (!r) throw new Error('bad date: ' + s);
  return { y: +r[1], m: +r[2], d: +r[3] };
}

export function fmt(y, m, d) {
  return String(y).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

// 年月日 → 日序數（1970-01-01 為 0）。
export function toDays(y, m, d) {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function fromDays(z) {
  z += 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return { y: yoe + era * 400 + (m <= 2 ? 1 : 0), m, d };
}

export function dn(s) {
  const p = parse(s);
  return toDays(p.y, p.m, p.d);
}

export function ds(n) {
  const p = fromDays(n);
  return fmt(p.y, p.m, p.d);
}

export function addDays(s, n) {
  return ds(dn(s) + n);
}

export function diffDays(a, b) {
  return dn(a) - dn(b);
}

// 日期超過當月天數時取月底（2/29 → 2/28、31 日 → 30 日）。
export function clampDate(y, m, d) {
  return fmt(y, m, Math.min(d, daysInMonth(y, m)));
}

export function monthEnd(y, m) {
  return fmt(y, m, daysInMonth(y, m));
}

// 1 = 週一 … 7 = 週日
export function weekday(s) {
  return ((dn(s) + 3) % 7 + 7) % 7 + 1;
}

// 裝置當地的今天。
export function todayLocal(now = new Date()) {
  return fmt(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

// ---- 人生格子：每列一歲、每列 52 格，第 52 格吸收剩餘天數 ----

export function birthdayIn(birth, age) {
  const b = parse(birth);
  return clampDate(b.y + age, b.m, b.d);
}

// 該日的足歲；出生前為負數。
export function ageOn(birth, date) {
  const b = parse(birth), t = parse(date);
  let age = t.y - b.y;
  if (date < birthdayIn(birth, age)) age -= 1;
  return age;
}

export function cellOf(birth, date) {
  const row = ageOn(birth, date);
  const col = Math.min(51, Math.floor((dn(date) - dn(birthdayIn(birth, row))) / 7));
  return { row, col };
}

export function cellRange(birth, row, col) {
  const start = dn(birthdayIn(birth, row)) + col * 7;
  const end = col === 51 ? dn(birthdayIn(birth, row + 1)) - 1 : start + 6;
  return { start: ds(start), end: ds(end) };
}

// 預計壽命的最後一天（該歲數生日的前一天）。
export function lifeEnd(birth, lifespan) {
  return addDays(birthdayIn(birth, lifespan), -1);
}

export function lifeStats(birth, lifespan, today) {
  const total = lifespan * 52;
  if (today < birth) return { total, passed: 0, remaining: total, pct: 0, over: 0, current: null };
  const c = cellOf(birth, today);
  if (c.row >= lifespan) {
    return { total, passed: total, remaining: 0, pct: 100, over: (c.row - lifespan) * 52 + c.col + 1, current: null };
  }
  const passed = c.row * 52 + c.col;
  return { total, passed, remaining: total - passed - 1, pct: (passed / total) * 100, over: 0, current: c };
}

// ---- 西元年格子（全家總覽用）：同一個 52 格公式，以 1/1 為起點 ----

export function yearCell(date) {
  const p = parse(date);
  return { year: p.y, col: Math.min(51, Math.floor((dn(date) - toDays(p.y, 1, 1)) / 7)) };
}

export function yearCellRange(year, col) {
  const start = toDays(year, 1, 1) + col * 7;
  const end = col === 51 ? toDays(year, 12, 31) : start + 6;
  return { start: ds(start), end: ds(end) };
}

// ---- 模糊時間換算 ----

export const SEASONS = {
  winter_break: { label: '寒假', from: [1, 21], to: [2, 10] },
  summer_break: { label: '暑假', from: [7, 1], to: [8, 31] },
  spring: { label: '春天', from: [3, 1], to: [5, 31] },
  summer: { label: '夏天', from: [6, 1], to: [8, 31] },
  autumn: { label: '秋天', from: [9, 1], to: [11, 30] },
  winter: { label: '冬天', from: [12, 1], to: [2, 31], nextYearEnd: true },
};

export function seasonWindow(season, year) {
  const s = SEASONS[season];
  if (!s) throw new Error('bad season');
  return {
    start: clampDate(year, s.from[0], s.from[1]),
    end: clampDate(year + (s.nextYearEnd ? 1 : 0), s.to[0], s.to[1]),
  };
}

export const PARTS = { early: '上旬', mid: '中旬', late: '下旬' };

// 上旬 1–10、中旬 11–20、下旬＝當月最後 7 天；有天數時從區間起點起算，下旬則往前推到能放滿。
export function partRange(y, m, part, dur) {
  const last = daysInMonth(y, m);
  let s, e;
  if (part === 'early') { s = 1; e = 10; }
  else if (part === 'mid') { s = 11; e = 20; }
  else if (part === 'late') { s = last - 6; e = last; }
  else throw new Error('bad part');
  if (dur && dur > 0) {
    if (part === 'late') s = Math.max(1, Math.min(s, last - dur + 1));
    const start = fmt(y, m, s);
    return { start, end: addDays(start, dur - 1) };
  }
  return { start: fmt(y, m, s), end: fmt(y, m, e) };
}
