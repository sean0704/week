// 合成測試資料：只使用「成員N」與虛構日期。
export function member(n, birth, lifespan = 80, extra = {}) {
  return { id: 'm' + n, name: '成員' + n, aliases: [], birth, lifespan, color: 'c' + n, ...extra };
}

export function item(id, title, who, when, extra = {}) {
  return { id: 'i_' + id, rev: 1, title, note: '', who, when, done: [], skip: [], ...extra };
}

export const once = (start, end = start, precision = 'day') => ({ type: 'once', start, end, precision });
export const yearly = (every, anchor, from, extra = {}) => ({ type: 'recur', every, unit: 'year', anchor, from, until: null, durationDays: 1, ...extra });

export function familyDoc(count = 4) {
  const births = ['1980-03-15', '1982-07-01', '2010-02-28', '2016-12-31'];
  return {
    schema: 1,
    nextMemberSeq: count + 1,
    members: births.slice(0, count).map((b, i) => member(i + 1, b)),
    items: [],
  };
}

// AI when 物件的哨兵預設值。
export const W0 = {
  type: 'none', year_ref: 'unspecified', year_value: 0, month: 0, day: 0, part: 'none', season: 'none',
  relative_unit: 'none', relative_amount: 0, weekday: 0, duration_days: 0, every: 0, unit: 'none', age: 0, tense: 'unspecified',
};
export const aiOp = (action, o = {}) => ({
  action, target_id: '', title: '', who: { scope: 'current', member_ids: [] }, ...o, when: { ...W0, ...(o.when ?? {}) },
});
