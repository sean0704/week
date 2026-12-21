// 主畫面：上方成員切換、統計、總覽、近期清單與選單。
import { el, icon, ICONS, fmtInt, fill, put } from './dom.js';
import { colorOf, cssVar } from './colors.js';
import { state, setSelected, setView, setTheme, retrySave, logout } from '../state/store.js';
import { todayLocal, lifeStats, lifeEnd, diffDays, ageOn } from '../core/dates.js';
import { mountGrid } from './grid.js';
import { mountFamily } from './familyview.js';
import { mountUpcoming } from './upcoming.js';
import { mountCommand, syncCommand, loadSuggestions } from './command.js';
import { openWeek, openYear, openSheet, closeAll } from './sheet.js';
import { openMembers } from './members.js';
import { openBackup } from './backup.js';

let lastSave = null, savedUntil = 0, savedTimer = 0;

let nodes = null;
let lastKey = '';

function build(host) {
  const save = el('button', { class: 'save', role: 'status', ariaLive: 'polite', onclick: () => state.save === 'failed' && retrySave() });
  const who = el('nav', { class: 'who', ariaLabel: '切換成員' });
  const stats = el('div', { class: 'stats' });
  const visual = el('div', { class: 'visual' });
  const overview = el('section', { class: 'pane overview', ariaLabel: '人生總覽' }, stats, visual, legend());
  const upcoming = el('section', { class: 'pane upcoming', ariaLabel: '近期清單' });
  const cmd = el('div', { class: 'cmd-host' });
  const tab = (id, text) => el('button', { class: 'tab', dataset: { view: id }, onclick: () => setView(id) }, text);
  const bottom = el('nav', { class: 'tabs', ariaLabel: '切換畫面' }, tab('upcoming', '近期'), tab('overview', '總覽'));
  fill(host, el('div', { class: 'app' },
    el('header', { class: 'top' },
      el('h1', { text: '人生週期表' }),
      save,
      el('button', { class: 'icon-btn', ariaLabel: '選單', onclick: openMenu }, icon(ICONS.menu, 22)),
    ),
    who,
    el('main', { class: 'cols' }, overview, upcoming),
    el('div', { class: 'dock' }, cmd, bottom),
  ));
  mountCommand(cmd);
  loadSuggestions();
  nodes = { save, who, stats, visual, upcoming, bottom, app: host.firstChild };
}

function legend() {
  const item = (cls, text) => el('span', { class: 'lg' }, el('i', { class: 'lg-box ' + cls }), text);
  return el('p', { class: 'legend', ariaHidden: 'true' }, item('past', '已過'), item('now', '本週'), item('future', '未來'), item('once', '單次'), item('recur', '週期'), item('age', '里程碑'));
}

// 外觀切換：只記在這台裝置，不影響其他家人。
function themePicker() {
  const opts = [['auto', '跟隨裝置'], ['light', '淺色'], ['dark', '深色']];
  const btns = opts.map(([v, text]) => el('button', {
    type: 'button', class: 'seg-btn' + (state.theme === v ? ' on' : ''), text,
    onclick: () => {
      setTheme(v);
      btns.forEach((b, i) => { const on = opts[i][0] === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    },
  }));
  btns.forEach((b, i) => b.setAttribute('aria-pressed', String(opts[i][0] === state.theme)));
  return el('div', { class: 'menu-pref' },
    el('span', {}, el('span', { class: 'menu-title', text: '外觀' }), el('span', { class: 'menu-sub', text: '　只影響這台裝置' })),
    el('div', { class: 'seg', role: 'group', ariaLabel: '外觀' }, ...btns));
}

function openMenu() {
  const go = (fn) => () => { closeAll(); fn(); };
  openSheet({
    title: '選單',
    render(body) {
      const row = (text, sub, fn) => el('button', { class: 'menu-row', onclick: fn }, el('span', { class: 'menu-title', text }), el('span', { class: 'menu-sub', text: sub }));
      put(body, el('div', { class: 'menu' },
        row('成員', '新增、修改稱呼與別名、生日、代表色，或移除', go(openMembers)),
        row('備份與版本', '匯出／匯入 JSON、還原到之前的版本', go(openBackup)),
        row('登出這台裝置', '下次需要重新輸入密碼', () => { closeAll(); logout(); }),
        row('登出所有裝置', '全家每台裝置都需要重新輸入密碼', () => { closeAll(); logout(true); }),
        themePicker(),
      ));
    },
  });
}

function paintSave() {
  const s = state.save;
  // 「已儲存」只在剛存好後顯示幾秒；平常（含剛打開網頁）不顯示。
  if (s === 'saved' && lastSave !== 'saved' && lastSave !== null) {
    savedUntil = Date.now() + 3000;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => nodes.save.classList.add('idle'), 3000);
  }
  if (s !== 'saved') clearTimeout(savedTimer);
  lastSave = s;
  nodes.save.className = 'save ' + s + (s === 'saved' && Date.now() >= savedUntil ? ' idle' : '');
  nodes.save.textContent = s === 'saved' ? '已儲存' : s === 'saving' ? '儲存中…' : '⚠ 尚未儲存・點此重試';
  nodes.save.title = s === 'failed' ? state.saveMessage : '';
  nodes.save.disabled = s !== 'failed';
  nodes.app.classList.toggle('unsaved', s === 'failed');
}

function paintWho(doc) {
  const chip = (id, label, m) => el('button', {
    class: 'who-tab' + (state.selected === id ? ' on' : ''), ariaPressed: String(state.selected === id), onclick: () => setSelected(id),
  }, m ? el('span', { class: 'dot', style: { background: colorOf(m) } }) : el('span', { class: 'dot fam-dot' }), label);
  fill(nodes.who, 
    ...doc.members.map((m) => chip(m.id, m.name, m)),
    doc.members.length > 1 ? chip('family', '全家') : null,
  );
}

function statLine(m, today) {
  const s = lifeStats(m.birth, m.lifespan, today);
  return { s, age: Math.max(0, ageOn(m.birth, today)) };
}

function paintStats(doc, today) {
  if (state.selected === 'family') {
    const firstEnd = doc.members.map((m) => lifeEnd(m.birth, m.lifespan)).sort()[0];
    const together = Math.max(0, Math.floor(diffDays(firstEnd, today) / 7));
    fill(nodes.stats, 
      el('p', { class: 'together' }, '全家還能一起度過大約 ', el('strong', { text: fmtInt(together) }), ' 週'),
      el('ul', { class: 'fam-stats' }, doc.members.map((m) => {
        const { s } = statLine(m, today);
        return el('li', {}, el('span', { class: 'dot', style: { background: colorOf(m) } }), el('span', { class: 'fs-name', text: m.name }),
          el('span', { class: 'fs-num', text: s.over ? `已超過預計 ${fmtInt(s.over)} 週` : `已過 ${fmtInt(s.passed)} 週・還有 ${fmtInt(s.remaining)} 週` }));
      })),
    );
    return;
  }
  const m = doc.members.find((x) => x.id === state.selected);
  const { s, age } = statLine(m, today);
  const big = (n, label) => el('div', { class: 'stat' }, el('strong', { text: fmtInt(n) }), el('span', { text: label }));
  fill(nodes.stats, 
    el('div', { class: 'stat-row' },
      big(s.passed, '週已過'),
      s.over ? big(s.over, '週・超過預計') : big(s.remaining, '週還在前面'),
      el('div', { class: 'stat' }, el('strong', { text: s.pct.toFixed(1) + '%' }), el('span', { text: `${age} 歲・預計 ${m.lifespan} 歲` })),
    ),
    el('div', { class: 'bar', ariaHidden: 'true' }, el('i', { style: { width: Math.min(100, s.pct) + '%', background: colorOf(m) } })),
  );
}

export function mountApp(host) {
  if (!nodes || !host.contains(nodes.app)) {
    build(host);
    lastKey = '';
  }
  const doc = state.doc, today = todayLocal();
  paintSave();
  nodes.app.dataset.view = state.view;
  for (const b of nodes.bottom.children) b.classList.toggle('on', b.dataset.view === state.view);
  syncCommand();
  // 資料或選取沒變時，不重畫格子與清單。
  // 底色也算進去：切換深淺色後格子（畫布）要重畫。
  const key = JSON.stringify([state.version, state.pending.length, state.selected, today, doc, cssVar('--paper')]);
  if (key === lastKey) return;
  lastKey = key;
  paintWho(doc);
  paintStats(doc, today);
  if (state.selected === 'family') mountFamily(nodes.visual, { doc, today, onPickYear: openYear });
  else mountGrid(nodes.visual, { doc, member: doc.members.find((m) => m.id === state.selected), today, onPick: (r, c) => openWeek(state.selected, r, c) });
  nodes.app.classList.toggle('is-family', state.selected === 'family');
  mountUpcoming(nodes.upcoming, { doc, today, selected: state.selected });
}

export function unmountApp() {
  nodes = null;
}
