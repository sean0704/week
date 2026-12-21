// 備份（匯出／匯入 JSON）、版本紀錄與最近變更。
import { el, fill, put } from './dom.js';
import { openSheet, closeSheet } from './sheet.js';
import { state, undo, restoreVersion, importDoc, setResult } from '../state/store.js';
import { api } from '../net/api.js';
import { validateDoc } from '../core/schema.js';
import { todayLocal } from '../core/dates.js';

const when = (ts) => {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function exportJson() {
  const blob = new Blob([JSON.stringify(state.serverDoc, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: `week-backup-${todayLocal()}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function importSection() {
  const info = el('div', { class: 'import-info' });
  const input = el('input', { type: 'file', accept: 'application/json,.json', class: 'file', ariaLabel: '選擇備份檔' });
  input.addEventListener('change', async () => {
    fill(info);
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 1_200_000) return put(info, el('p', { class: 'form-error', text: '檔案太大，不是這裡匯出的備份檔。' }));
    let doc;
    try {
      doc = JSON.parse(await file.text());
    } catch {
      return put(info, el('p', { class: 'form-error', text: '這不是正確的 JSON 檔。' }));
    }
    const e = validateDoc(doc);
    if (e) return put(info, el('p', { class: 'form-error', text: '檔案內容不正確：' + e }));
    put(info, 
      el('p', { text: `檔案內含 ${doc.members.length} 位成員、${doc.items.length} 筆事項。套用後會取代目前的資料，可從下方「版本紀錄」還原。` }),
      el('button', {
        class: 'btn primary',
        onclick: async () => {
          const r = await importDoc(doc);
          setResult(r.ok ? { ok: true, lines: ['已匯入備份'], notes: ['如需回到匯入前，請到「備份與版本」還原'] } : { ok: false, message: r.message });
          if (r.ok) closeSheet();
          else put(info, el('p', { class: 'form-error', text: r.message }));
        },
      }, '套用這份備份'),
    );
  });
  return el('div', {}, input, info);
}

export function openBackup() {
  let versions = null, error = '', loadedFor = -1, preview = null;
  const load = async (repaint) => {
    loadedFor = state.version;
    try {
      versions = (await api.versions(state.token)).versions;
      error = '';
    } catch (e) {
      error = e.message;
    }
    repaint();
  };
  openSheet({
    title: '備份與版本',
    render(body, sheet) {
      const repaint = () => { if (body.isConnected) { fill(body); sheet.render(body, sheet); } };
      if (loadedFor !== state.version) load(repaint);
      const KIND = { commit: '', undo: '', restore: '還原', import: '匯入' };
      put(body, 
        el('h3', { class: 'group-title', text: '匯出備份' }),
        el('p', { class: 'warn', text: '匯出的檔案未加密，內含全家的生日與事項。請存在自己的電腦或私人雲端，不要放到公開的 GitHub 或分享連結。' }),
        el('button', { class: 'btn', onclick: exportJson }, '下載備份檔（JSON）'),
        el('h3', { class: 'group-title', text: '匯入備份' }),
        importSection(),
        el('h3', { class: 'group-title', text: '版本紀錄' }),
        el('p', { class: 'hint', text: '每次變更都會留下一版，保留最近 200 版，以及 90 天內每天的最後一版。' }),
        error ? el('p', { class: 'form-error', text: '讀取失敗：' + error }) : null,
        !versions && !error ? el('p', { class: 'empty', text: '讀取中…' }) : null,
        versions ? el('ul', { class: 'ver-list' }, versions.map((v) => el('li', { class: v.undone ? 'undone' : '' },
          el('div', { class: 'ver-main' },
            el('span', { class: 'ver-label', text: (KIND[v.kind] ? `【${KIND[v.kind]}】` : '') + v.label }),
            el('span', { class: 'ver-time', text: `第 ${v.version} 版・${when(v.ts)}${v.undone ? '・已復原' : ''}${v.version === state.version ? '・目前' : ''}` }),
            preview?.version === v.version ? el('span', { class: 'ver-preview', text: `這一版有 ${preview.members} 位成員、${preview.items} 筆事項` }) : null,
          ),
          el('div', { class: 'ver-actions' },
            v.canUndo ? el('button', { class: 'btn small', onclick: async () => {
              const r = await undo(v.commitId);
              setResult(r.ok ? { ok: true, lines: ['已復原：' + v.label], notes: [] } : { ok: false, message: r.message });
            } }, '復原') : null,
            v.version !== state.version ? el('button', { class: 'btn small', onclick: async () => {
              try {
                const d = await api.version(state.token, v.version);
                preview = { version: v.version, members: d.doc.members.length, items: d.doc.items.length };
              } catch (e) { error = e.message; }
              repaint();
            } }, '預覽') : null,
            v.version !== state.version ? el('button', { class: 'btn small', onclick: async () => {
              const r = await restoreVersion(v.version);
              setResult(r.ok ? { ok: true, lines: [`已還原到第 ${v.version} 版`], notes: ['還原本身也是一個新版本，可以再還原回來'] } : { ok: false, message: r.message });
            } }, '還原到這版') : null,
          ),
        ))) : null,
      );
    },
  });
}
