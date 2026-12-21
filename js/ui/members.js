// 成員面板：新增、修改、移除。
import { el, icon, ICONS, fill, put } from './dom.js';
import { PALETTE, colorOf } from './colors.js';
import { openSheet, closeSheet, act } from './sheet.js';
import { state } from '../state/store.js';
import { defaultMemberName, nextColor } from '../core/ops.js';
import { LIMITS } from '../core/schema.js';
import { todayLocal, isValidDate } from '../core/dates.js';

const parseAliases = (s) => [...new Set(s.split(/[、,，\s]+/).map((x) => x.trim().slice(0, LIMITS.alias)).filter(Boolean))].slice(0, LIMITS.aliases);

// 成員欄位表單。回傳 { node, read() }；read() 驗證失敗時回傳字串。
export function memberFields(doc, m = null) {
  const name = el('input', { type: 'text', class: 'field', maxLength: LIMITS.name, value: m?.name ?? defaultMemberName(doc), autocomplete: 'off' });
  const aliases = el('input', { type: 'text', class: 'field', value: (m?.aliases ?? []).join('、'), placeholder: '可填多個，用頓號分開', autocomplete: 'off' });
  const birth = el('input', { type: 'date', class: 'field', value: m?.birth ?? '', max: todayLocal(), min: '1900-01-01' });
  const lifespan = el('input', { type: 'number', class: 'field num', min: LIMITS.lifespanMin, max: LIMITS.lifespanMax, value: m?.lifespan ?? 80, inputMode: 'numeric' });
  let color = m?.color ?? nextColor(doc);
  const swatches = el('div', { class: 'swatches', role: 'radiogroup', ariaLabel: '代表色' });
  const drawSwatches = () => fill(swatches, ...Object.entries(PALETTE).map(([id, c]) =>
    el('button', { type: 'button', class: 'swatch' + (id === color ? ' on' : ''), role: 'radio', ariaChecked: String(id === color), onclick: () => { color = id; drawSwatches(); } },
      el('span', { class: 'dot big', style: { background: c.hex } }), c.name)));
  drawSwatches();
  const lbl = (t, c, hint) => el('label', { class: 'lbl' }, el('span', { text: t }), c, hint ? el('small', { class: 'hint', text: hint }) : null);
  const node = el('div', { class: 'form' },
    lbl('稱呼', name),
    lbl('別名', aliases, '說「老婆三月健檢」時，會用稱呼或別名找到這位成員'),
    el('div', { class: 'row2' }, lbl('生日', birth), lbl('預計活到幾歲', lifespan)),
    el('div', { class: 'lbl' }, el('span', { text: '代表色' }), swatches),
  );
  const read = () => {
    const n = name.value.trim();
    if (!n) return '請輸入稱呼';
    if (!isValidDate(birth.value) || birth.value > todayLocal()) return '請選擇正確的生日';
    const life = Number(lifespan.value);
    if (!Number.isInteger(life) || life < LIMITS.lifespanMin || life > LIMITS.lifespanMax) return '預計壽命請填 50 到 120';
    const taken = doc.members.some((x) => x.id !== m?.id && (x.name === n || x.aliases.includes(n)));
    if (taken) return '這個稱呼已經有人使用';
    return { name: n, aliases: parseAliases(aliases.value).filter((a) => a !== n), birth: birth.value, lifespan: life, color };
  };
  return { node, read, focus: () => birth.focus() };
}

function openMemberForm(m) {
  const doc = state.doc;
  const f = memberFields(doc, m);
  const error = el('p', { class: 'form-error', role: 'alert' });
  const save = async () => {
    const v = f.read();
    if (typeof v === 'string') return (error.textContent = v);
    const r = m
      ? await act([{ t: 'member.update', id: m.id, set: v }], '修改成員：' + v.name, [`修改成員「${v.name}」`])
      : await act([{ t: 'member.add', member: v }], '新增成員：' + v.name, [`新增成員「${v.name}」`]);
    if (r.ok) closeSheet(); else error.textContent = r.message;
  };
  const remove = async () => {
    const r = await act([{ t: 'member.remove', id: m.id }], '移除成員：' + m.name, [`移除成員「${m.name}」，只屬於他的事項也一併移除`]);
    if (r.ok) closeSheet(); else error.textContent = r.message;
  };
  openSheet({
    title: m ? `編輯「${m.name}」` : '新增成員',
    static: true,
    render(body) {
      put(body, el('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); save(); } },
        f.node, error,
        el('div', { class: 'form-actions' },
          el('button', { type: 'submit', class: 'btn primary' }, '儲存'),
          m && doc.members.length > 1 ? el('button', { type: 'button', class: 'btn danger', onclick: remove }, '移除這位成員') : null,
        ),
        m && doc.members.length > 1 ? el('p', { class: 'hint', text: '移除後可以按「復原」把成員和事項一起救回來。' }) : null,
      ));
    },
  });
}

export function openMembers() {
  openSheet({
    title: '成員',
    render(body) {
      const doc = state.doc;
      put(body, 
        el('ul', { class: 'member-list' }, doc.members.map((m) => el('li', {},
          el('button', { class: 'member-row', onclick: () => openMemberForm(m) },
            el('span', { class: 'dot big', style: { background: colorOf(m) } }),
            el('span', { class: 'member-name', text: m.name }),
            el('span', { class: 'member-sub', text: [m.aliases.length ? '別名：' + m.aliases.join('、') : null, `預計 ${m.lifespan} 歲`].filter(Boolean).join('・') }),
            icon(ICONS.right, 16),
          )))),
        doc.members.length < LIMITS.members
          ? el('button', { class: 'btn', onclick: () => openMemberForm(null) }, icon(ICONS.plus, 16), '新增成員')
          : el('p', { class: 'hint', text: '最多 4 位成員。' }),
      );
    },
  });
}
