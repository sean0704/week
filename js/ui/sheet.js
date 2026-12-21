// 面板（手機是底部面板、電腦是置中視窗），以及週／年面板與事項表單。
import { el, icon, ICONS, fill, put } from './dom.js';
import { colorOf } from './colors.js';
import { state, subscribe, commit, setResult } from '../state/store.js';
import { cellRange, lifeStats, todayLocal, ageOn, parse, weekday, birthdayIn } from '../core/dates.js';
import { itemsInRange, cellMarks, MARK } from '../core/expand.js';
import { describeWhen, describeRange } from '../core/resolve.js';
import { newItemId } from '../core/ops.js';
import { whoLabel } from '../ai/validate.js';

const stack = [];
let host = null;

function ensureHost() {
  if (host) return;
  host = el('div', { class: 'sheet-host', hidden: true });
  document.body.append(host);
  host.addEventListener('click', (ev) => { if (ev.target === host) closeSheet(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && stack.length) closeSheet(); });
  subscribe(() => {
    const top = stack.at(-1);
    if (!top || top.static) return;
    if (state.phase !== 'app') return closeAll();
    paint();
  });
}

function paint() {
  const top = stack.at(-1);
  host.hidden = !top;
  document.body.classList.toggle('has-sheet', !!top);
  if (!top) return fill(host);
  const body = el('div', { class: 'sheet-body' });
  const keep = host.querySelector('.sheet-body')?.scrollTop ?? 0;
  top.render(body, top);
  const panel = el('section', { class: 'sheet', role: 'dialog', ariaModal: 'true', ariaLabel: top.title },
    el('header', { class: 'sheet-head' },
      stack.length > 1 ? el('button', { class: 'icon-btn', ariaLabel: '返回', onclick: closeSheet }, icon(ICONS.left)) : null,
      el('h2', { text: top.title }),
      el('button', { class: 'icon-btn', ariaLabel: '關閉', onclick: closeAll }, icon(ICONS.close)),
    ),
    body,
  );
  fill(host, panel);
  body.scrollTop = keep;
}

// spec：{ title, render(body, sheet), static? }。static 的面板（表單）不會因資料更新而重畫。
export function openSheet(spec) {
  ensureHost();
  const fresh = !stack.length;
  stack.push(spec);
  paint();
  if (fresh) host.querySelector('.sheet-head .icon-btn:last-of-type')?.focus({ preventScroll: true });
}

export function closeSheet() {
  stack.pop();
  paint();
}

export function closeAll() {
  stack.length = 0;
  if (host) paint();
}

export function retitle(sheet, title) {
  sheet.title = title;
}

// 送出變更並顯示結果卡（含復原）。
export async function act(ops, label, lines) {
  const r = await commit(ops, label);
  setResult(r.ok ? { ok: true, lines, notes: [], commitId: r.commitId, unsaved: r.unsaved } : { ok: false, message: r.message });
  return r;
}

export function whoChips(who, doc) {
  if (who === 'family') return [el('span', { class: 'who-chip fam', text: '全家' })];
  return doc.members.filter((m) => who.includes(m.id)).map((m) =>
    el('span', { class: 'who-chip' }, el('span', { class: 'dot', style: { background: colorOf(m) } }), m.name));
}

const md = (s) => { const p = parse(s); return `${p.m}/${p.d}`; };

// 某一次發生的一列（面板與近期清單共用外觀）。
export function occurrenceRow(row, { doc, onEdit, showDate = true }) {
  const it = row.item;
  const check = el('input', {
    type: 'checkbox', class: 'done-box', checked: row.done, ariaLabel: `標記「${it.title}」完成`,
    onchange: () => act([{ t: 'item.done', id: it.id, key: row.key, on: check.checked }], (check.checked ? '完成：' : '取消完成：') + it.title, [`${check.checked ? '完成' : '取消完成'}「${it.title}」`]),
  });
  return el('li', { class: 'occ' + (row.done ? ' is-done' : '') },
    check,
    el('button', { class: 'occ-main', onclick: () => onEdit(it, row) },
      el('span', { class: 'occ-title', text: it.title }),
      el('span', { class: 'occ-meta' },
        showDate ? el('span', { class: 'occ-date', text: describeRange(row.start, row.end) }) : null,
        it.when.type !== 'once' ? el('span', { class: 'occ-rule', text: describeWhen(it.when) }) : null,
        whoChips(row.members.length === doc.members.length && it.who === 'family' ? 'family' : row.members, doc),
      ),
    ),
  );
}

// ---- 週面板（個人總覽）----

export function openWeek(memberId, row, col) {
  let pos = { row, col };
  openSheet({
    title: '',
    render(body, sheet) {
      const doc = state.doc;
      const m = doc.members.find((x) => x.id === memberId);
      if (!m) return closeAll();
      const today = todayLocal();
      const rows = Math.max(m.lifespan, pos.row + 1);
      const r = cellRange(m.birth, pos.row, pos.col);
      const stats = lifeStats(m.birth, m.lifespan, today);
      const idx = pos.row * 52 + pos.col;
      sheet.title = `${m.name}・${pos.row} 歲・第 ${pos.col + 1} 週`;
      const move = (d) => {
        const n = Math.max(0, Math.min(rows * 52 - 1, idx + d));
        pos = { row: Math.floor(n / 52), col: n % 52 };
        paint();
      };
      const marks = cellMarks(doc, m);
      const strip = el('div', { class: 'year-strip', role: 'group', ariaLabel: `${pos.row} 歲這一年的 52 週` });
      for (let c = 0; c < 52; c++) {
        const i = pos.row * 52 + c;
        const cr = cellRange(m.birth, pos.row, c);
        const mk = marks.get(i) ?? 0;
        put(strip, el('button', {
          class: 'wk' + (i < stats.passed ? ' past' : '') + (stats.current && i === stats.passed ? ' now' : '') + (c === pos.col ? ' sel' : '') + (mk ? ' has' : ''),
          style: i < stats.passed ? { '--tone': colorOf(m) } : null,
          ariaLabel: `第 ${c + 1} 週，${md(cr.start)} 到 ${md(cr.end)}${mk ? '，有事項' : ''}`,
          ariaPressed: String(c === pos.col),
          onclick: () => { pos = { row: pos.row, col: c }; paint(); },
        }, mk & MARK.age ? '◆' : mk ? '●' : ''));
      }
      const list = itemsInRange(doc, m.id, r.start, r.end);
      const state2 = idx < stats.passed ? '已經過去' : stats.current && idx === stats.passed ? '就是本週' : '還沒到來';
      put(body, 
        el('div', { class: 'week-nav' },
          el('button', { class: 'icon-btn', ariaLabel: '上一週', onclick: () => move(-1) }, icon(ICONS.left)),
          el('div', { class: 'week-range' },
            el('strong', { text: describeRange(r.start, r.end) }),
            el('span', { text: state2 }),
          ),
          el('button', { class: 'icon-btn', ariaLabel: '下一週', onclick: () => move(1) }, icon(ICONS.right)),
        ),
        strip,
        list.length
          ? el('ul', { class: 'occ-list' }, list.map((x) => occurrenceRow(x, { doc, onEdit: (it, o) => openItemForm({ item: it, occ: o }) })))
          : el('p', { class: 'empty', text: '這一週還沒有事項。' }),
        el('button', { class: 'btn', onclick: () => openItemForm({ who: [m.id], start: r.start < today && r.end >= today ? today : r.start }) }, icon(ICONS.plus, 16), '新增事項'),
      );
    },
  });
}

// ---- 年面板（全家總覽）----

export function openYear(year) {
  openSheet({
    title: `${year} 年`,
    render(body) {
      const doc = state.doc;
      const lo = `${year}-01-01`, hi = `${year}-12-31`;
      const list = itemsInRange(doc, null, lo, hi);
      put(body, 
        el('ul', { class: 'age-list' }, doc.members.map((m) => {
          const a = ageOn(m.birth, hi);
          const text = a < 0 ? '尚未出生' : a >= m.lifespan ? `${a} 歲（超過預計）` : birthdayIn(m.birth, a) >= lo && a > 0 ? `滿 ${a} 歲` : `${a} 歲`;
          return el('li', {}, el('span', { class: 'dot', style: { background: colorOf(m) } }), el('span', { class: 'age-name', text: m.name }), el('span', { class: 'age-val', text }));
        })),
        list.length
          ? el('ul', { class: 'occ-list' }, list.map((x) => occurrenceRow(x, { doc, onEdit: (it, o) => openItemForm({ item: it, occ: o }) })))
          : el('p', { class: 'empty', text: '這一年還沒有事項。' }),
        el('button', { class: 'btn', onclick: () => openItemForm({ who: 'family', start: year === parse(todayLocal()).y ? todayLocal() : lo }) }, icon(ICONS.plus, 16), '新增事項'),
      );
    },
  });
}

// ---- 事項表單（手動新增／編輯）----

const WD = ['一', '二', '三', '四', '五', '六', '日'];

export function openItemForm({ item = null, occ = null, who = null, start = null } = {}) {
  const doc = state.doc;
  const today = todayLocal();
  const w0 = item?.when;
  let whoSel = item ? item.who : who ?? (state.selected === 'family' ? 'family' : [state.selected]);
  let type = w0?.type ?? 'once';
  let timeDirty = !item;
  const dirty = () => { timeDirty = true; };

  const title = el('input', { type: 'text', class: 'field', maxLength: 60, value: item?.title ?? '', placeholder: '例如：出國、健康檢查', autocomplete: 'off' });
  const sDate = el('input', { type: 'date', class: 'field', value: w0?.type === 'once' ? w0.start : start ?? today, oninput: () => { dirty(); if (eDate.value < sDate.value) eDate.value = sDate.value; } });
  const eDate = el('input', { type: 'date', class: 'field', value: w0?.type === 'once' ? w0.end : start ?? today, oninput: dirty });
  const every = el('input', { type: 'number', class: 'field num', min: 1, max: 100, value: w0?.type === 'recur' ? w0.every : 1, inputMode: 'numeric', oninput: dirty });
  const opt = (v, t) => el('option', { value: String(v), text: t });
  const unit = el('select', { class: 'field', onchange: () => { dirty(); syncFields(); } }, opt('year', '年'), opt('month', '個月'), opt('week', '週'));
  unit.value = w0?.type === 'recur' ? w0.unit : 'year';
  const t = parse(start ?? today);
  const month = el('select', { class: 'field', onchange: dirty }, Array.from({ length: 12 }, (_, i) => opt(i + 1, `${i + 1} 月`)));
  month.value = String(w0?.anchor?.month ?? t.m);
  const day = el('select', { class: 'field', onchange: dirty }, opt(0, '整個月'), Array.from({ length: 31 }, (_, i) => opt(i + 1, `${i + 1} 日`)));
  day.value = String(w0?.anchor?.kind === 'date' ? w0.anchor.day : 0);
  const mday = el('select', { class: 'field', onchange: dirty }, Array.from({ length: 31 }, (_, i) => opt(i + 1, `${i + 1} 日`)));
  mday.value = String(w0?.anchor?.kind === 'day' ? w0.anchor.day : t.d);
  const wday = el('select', { class: 'field', onchange: dirty }, WD.map((n, i) => opt(i + 1, '週' + n)));
  wday.value = String(w0?.anchor?.weekday ?? weekday(start ?? today));
  const age = el('input', { type: 'number', class: 'field num', min: 0, max: 120, value: w0?.type === 'age' ? w0.age : 60, inputMode: 'numeric', oninput: dirty });
  const error = el('p', { class: 'form-error', role: 'alert' });

  const whoBox = el('div', { class: 'chips' });
  function drawWho() {
    const btn = (label, on, click, m) => el('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), ariaPressed: String(on), onclick: click },
      m ? el('span', { class: 'dot', style: { background: colorOf(m) } }) : null, label);
    fill(whoBox, 
      // 只有一位成員時也能選「全家」：之後加入的家人會自動包含在內。
      btn('全家', whoSel === 'family', () => { whoSel = 'family'; drawWho(); }),
      ...doc.members.map((m) => btn(m.name, whoSel !== 'family' && whoSel.includes(m.id), () => {
        const cur = whoSel === 'family' ? [] : whoSel;
        whoSel = cur.includes(m.id) ? cur.filter((x) => x !== m.id) : [...cur, m.id];
        drawWho();
      }, m)),
    );
  }
  drawWho();

  const typeBox = el('div', { class: 'seg', role: 'radiogroup', ariaLabel: '類型' });
  const fOnce = el('div', { class: 'row2' }, label('開始', sDate), label('結束', eDate));
  const fRecur = el('div', {});
  const fAge = el('div', {}, label('幾歲的時候', age));
  const keepNote = item && w0.type === 'recur' ? el('p', { class: 'hint', text: `目前：${describeWhen(w0)}（不改下面的設定就維持原樣）` }) : null;

  function syncFields() {
    fill(typeBox, ...[['once', '單次'], ['recur', '週期'], ['age', '里程碑']].map(([v, tx]) =>
      el('button', { type: 'button', class: 'seg-btn' + (type === v ? ' on' : ''), role: 'radio', ariaChecked: String(type === v), onclick: () => { type = v; dirty(); syncFields(); } }, tx)));
    fOnce.hidden = type !== 'once';
    fRecur.hidden = type !== 'recur';
    fAge.hidden = type !== 'age';
    fill(fRecur, 
      el('div', { class: 'row2' }, label('每隔', every), label('單位', unit)),
      unit.value === 'year' ? el('div', { class: 'row2' }, label('月份', month), label('日期', day))
        : unit.value === 'month' ? label('每月幾號', mday) : label('星期幾', wday),
      keepNote,
    );
  }
  syncFields();

  function buildWhen() {
    if (!timeDirty && item) return item.when;
    if (type === 'once') return { type: 'once', start: sDate.value, end: eDate.value < sDate.value ? sDate.value : eDate.value, precision: 'day' };
    if (type === 'age') return { type: 'age', age: Number(age.value) };
    const anchor = unit.value === 'year'
      ? (+day.value ? { kind: 'date', month: +month.value, day: +day.value } : { kind: 'month', month: +month.value })
      : unit.value === 'month' ? { kind: 'day', day: +mday.value } : { kind: 'weekday', weekday: +wday.value };
    return { type: 'recur', every: Number(every.value), unit: unit.value, anchor, from: w0?.type === 'recur' ? w0.from : today, until: w0?.type === 'recur' ? w0.until : null, durationDays: 1 };
  }

  async function save() {
    const name = title.value.trim();
    if (!name) return fail('請輸入事項名稱');
    if (whoSel !== 'family' && !whoSel.length) return fail('請選擇對象');
    const when = buildWhen();
    if (when.type === 'age' && whoSel === 'family') return fail('里程碑請選擇成員（不能選全家）');
    const wl = whoLabel(whoSel, doc);
    let r;
    if (item) {
      const set = {};
      if (name !== item.title) set.title = name;
      if (JSON.stringify(whoSel) !== JSON.stringify(item.who)) set.who = whoSel;
      if (JSON.stringify(when) !== JSON.stringify(item.when)) set.when = when;
      if (!Object.keys(set).length) return closeSheet();
      r = await act([{ t: 'item.update', id: item.id, rev: item.rev, set }], '修改：' + name, [`修改「${name}」・${wl}・${describeWhen(when)}`]);
    } else {
      r = await act([{ t: 'item.add', item: { id: newItemId(), title: name, note: '', who: whoSel, when } }], '新增：' + name, [`新增「${name}」・${wl}・${describeWhen(when)}`]);
    }
    if (r.ok) closeSheet(); else fail(r.message);
  }
  function fail(msg) { error.textContent = msg; }

  const remove = (ops, text) => act(ops, text + '：' + item.title, [`${text}「${item.title}」`]).then((r) => (r.ok ? closeSheet() : fail(r.message)));

  openSheet({
    title: item ? '編輯事項' : '新增事項',
    static: true,
    render(body) {
      put(body, el('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); save(); } },
        label('事項', title),
        el('div', { class: 'lbl' }, el('span', { text: '對象' }), whoBox),
        el('div', { class: 'lbl' }, el('span', { text: '類型' }), typeBox),
        fOnce, fRecur, fAge,
        error,
        el('div', { class: 'form-actions' },
          el('button', { type: 'submit', class: 'btn primary' }, '儲存'),
          item && item.when.type === 'recur' && occ ? el('button', { type: 'button', class: 'btn danger', onclick: () => remove([{ t: 'item.skip', id: item.id, key: occ.key, on: true }], '刪除這一次') }, '只刪這一次') : null,
          item ? el('button', { type: 'button', class: 'btn danger', onclick: () => remove([{ t: 'item.remove', id: item.id, rev: item.rev }], '刪除') }, item.when.type === 'recur' ? '刪除整個系列' : '刪除') : null,
        ),
      ));
      if (!item) setTimeout(() => title.focus(), 30);
    },
  });
}

function label(text, control) {
  return el('label', { class: 'lbl' }, el('span', { text }), control);
}
