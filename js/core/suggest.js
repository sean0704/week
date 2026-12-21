// 內建建議（AI 無法使用時的備援）與去重。建議的 op 與 AI 回傳格式相同，點選時走同一條驗證路徑。
import { ageOn } from './dates.js';

const W0 = {
  type: 'none', year_ref: 'unspecified', year_value: 0, month: 0, day: 0, part: 'none', season: 'none',
  relative_unit: 'none', relative_amount: 0, weekday: 0, duration_days: 0, every: 0, unit: 'none', age: 0, tense: 'unspecified',
};
const recur = (every, unit, extra = {}) => ({ ...W0, type: 'recurring', every, unit, ...extra });
const atAge = (age) => ({ ...W0, type: 'age', age });

function op(title, who, when) {
  return { action: 'add', target_id: '', title, who, when };
}
const one = (id) => ({ scope: 'members', member_ids: [id] });
const FAMILY = { scope: 'family', member_ids: [] };

export function normTitle(s) {
  return String(s).replace(/[\s　・，,。.!！?？「」『』()（）]/g, '').toLowerCase();
}

export function isDuplicateTitle(title, items) {
  const t = normTitle(title);
  if (!t) return true;
  return items.some((it) => {
    const x = normTitle(it.title);
    return x === t || (x.length >= 2 && t.includes(x)) || (t.length >= 2 && x.includes(t));
  });
}

// 依年齡層產生內建建議。
export function builtinSuggestions(doc, today) {
  const out = [];
  const add = (key, label, o) => out.push({ id: 'b_' + key, label, op: o });
  if (doc.members.length > 1) {
    add('trip', '每年全家旅行', op('全家旅行', FAMILY, recur(1, 'year')));
    add('photo', '每年拍全家福', op('拍全家福', FAMILY, recur(1, 'year')));
  }
  for (const m of doc.members) {
    const age = ageOn(m.birth, today);
    const w = one(m.id);
    const tag = doc.members.length > 1 ? `（${m.name}）` : '';
    if (age >= 30) add('health_' + m.id, `每年健康檢查${tag}`, op('健康檢查', w, recur(1, 'year')));
    else if (age >= 18) add('health_' + m.id, `每 3 年健康檢查${tag}`, op('健康檢查', w, recur(3, 'year')));
    if (age >= 6) add('dental_' + m.id, `每半年洗牙${tag}`, op('洗牙', w, recur(6, 'month')));
    if (age >= 25 && age < 65) add('retire_' + m.id, `65 歲退休${tag}`, op('退休', w, atAge(65)));
    if (age >= 18) add('passport_' + m.id, `每 10 年換護照${tag}`, op('換護照', w, recur(10, 'year')));
    if (age < 18) add('adult_' + m.id, `18 歲成年${tag}`, op('成年', w, atAge(18)));
  }
  return out;
}

// 過濾：已略過／已採用、對象不存在、與同一對象既有事項重複的不再出現。
export function filterSuggestions(list, doc, dismissed = []) {
  const ids = new Set(doc.members.map((m) => m.id));
  const seen = new Set();
  return list.filter((s) => {
    if (!s || !s.op || typeof s.label !== 'string' || dismissed.includes(s.id)) return false;
    const who = s.op.who;
    const targets = who?.scope === 'members' ? who.member_ids ?? [] : null;
    if (targets && (!targets.length || !targets.every((id) => ids.has(id)))) return false;
    const related = doc.items.filter((it) => (targets ? it.who === 'family' || targets.some((id) => it.who.includes(id)) : it.who === 'family'));
    if (isDuplicateTitle(s.op.title, related)) return false;
    const k = normTitle(s.op.title) + '|' + JSON.stringify(targets);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
