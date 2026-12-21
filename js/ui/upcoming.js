// 近期清單：接下來一年內的事項。
import { el, fill } from './dom.js';
import { occurrenceRow, openItemForm } from './sheet.js';
import { upcoming } from '../core/expand.js';
import { addDays, weekday, parse, monthEnd } from '../core/dates.js';

export function mountUpcoming(host, { doc, today, selected }) {
  const rows = upcoming(doc, today, 366, selected);
  const weekEnd = addDays(today, 7 - weekday(today));
  const t = parse(today);
  const mEnd = monthEnd(t.y, t.m);
  const q = addDays(today, 92);
  const groups = [
    ['本週', (r) => r.start <= weekEnd],
    ['本月', (r) => r.start <= mEnd],
    ['三個月內', (r) => r.start <= q],
    ['一年內', () => true],
  ].map(([name, test]) => ({ name, test, list: [] }));
  for (const r of rows) groups.find((g) => g.test(r)).list.push(r);

  const names = Object.fromEntries(doc.members.map((m) => [m.id, m.name]));
  const remainText = (r) => {
    const ids = Object.keys(r.remaining);
    if (!ids.length) return null;
    const vals = [...new Set(ids.map((id) => r.remaining[id]))];
    if (vals.length === 1) return `大約還有 ${vals[0]} 次`;
    return '大約還有 ' + ids.map((id) => `${names[id]} ${r.remaining[id]} 次`).join('、');
  };

  const out = [el('h2', { class: 'pane-title', text: '近期' })];
  if (!rows.length) {
    out.push(el('p', { class: 'empty', text: '接下來一年還沒有事項。在下方輸入一句話，或點選建議就能加入。' }));
  }
  for (const g of groups) {
    if (!g.list.length) continue;
    out.push(el('h3', { class: 'group-title', text: g.name }));
    out.push(el('ul', { class: 'occ-list' }, g.list.map((r) => {
      const li = occurrenceRow(r, { doc, onEdit: (it, o) => openItemForm({ item: it, occ: o }) });
      const rt = remainText(r);
      if (rt) li.querySelector('.occ-meta').append(el('span', { class: 'occ-remain', text: rt }));
      return li;
    })));
  }
  fill(host, ...out);
}
