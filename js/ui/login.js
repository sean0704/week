// 登入畫面與首次設定。
import { el, fill } from './dom.js';
import { isValidPasscode, PASSCODE_RULE } from '../core/schema.js';
import { state, login, commit, logout } from '../state/store.js';
import { ApiError } from '../net/api.js';
import { memberFields } from './members.js';

let lockTimer = null;

export function mountLogin(host) {
  clearInterval(lockTimer);
  const pin = el('input', {
    type: 'password', class: 'pin', maxLength: 64, autocomplete: 'off', autocapitalize: 'off', spellcheck: false,
    ariaLabel: '全家共用的密碼', placeholder: '輸入密碼', // 提示文字不可透露密碼長度
  });
  // 較長的密碼在手機上容易打錯，可以切換成看得到的文字。
  const show = el('input', { type: 'checkbox', id: 'showpass', onchange: () => { pin.type = show.checked ? 'text' : 'password'; pin.focus(); } });
  const remember = el('input', { type: 'checkbox', id: 'remember' });
  const msg = el('p', { class: 'form-error', role: 'alert', text: state.bootError });
  const btn = el('button', { type: 'submit', class: 'btn primary wide' }, '進入');

  function lock(seconds) {
    clearInterval(lockTimer);
    const until = Date.now() + seconds * 1000;
    const tick = () => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) {
        clearInterval(lockTimer);
        btn.disabled = false;
        msg.textContent = '可以再試一次了。';
        return;
      }
      btn.disabled = true;
      const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
      msg.textContent = `輸入錯誤次數過多，已暫時鎖定。請在 ${h ? h + ' 小時 ' : ''}${m ? m + ' 分 ' : ''}${s} 秒後再試。已登入的裝置不受影響。`;
    };
    tick();
    lockTimer = setInterval(tick, 1000);
  }

  async function submit(ev) {
    ev.preventDefault();
    if (!isValidPasscode(pin.value)) return (msg.textContent = PASSCODE_RULE);
    btn.disabled = true;
    msg.textContent = '';
    try {
      await login(pin.value, remember.checked);
    } catch (e) {
      btn.disabled = false;
      pin.value = '';
      if (!(e instanceof ApiError)) throw e;
      if (e.code === 'locked') lock(e.data?.retryAfterSec ?? 900);
      else if (e.code === 'bad_pin') msg.textContent = `密碼不正確，還可以再試 ${e.data?.remaining ?? 0} 次。`;
      else msg.textContent = e.message;
      pin.focus();
    }
  }

  pin.addEventListener('input', () => {
    const v = pin.value.replace(/\s/g, '');
    if (v !== pin.value) pin.value = v;
    pin.classList.toggle('long', v.length > 8);
  });
  fill(host, el('main', { class: 'gate' },
    el('div', { class: 'gate-card' },
      el('div', { class: 'gate-mark', ariaHidden: 'true' }, Array.from({ length: 28 }, (_, i) => el('i', { class: i < 13 ? 'p' : i === 13 ? 'n' : '' }))),
      el('h1', { text: '人生週期表' }),
      el('p', { class: 'gate-sub', text: '一格一週，看見全家的時間。' }),
      el('form', { class: 'form', onsubmit: submit },
        pin,
        el('label', { class: 'check', for: 'showpass' }, show, '顯示密碼'),
        el('label', { class: 'check', for: 'remember' }, remember, '在這台裝置記住我（90 天）'),
        btn,
        msg,
      ),
    ),
  ));
  setTimeout(() => pin.focus(), 50);
}

export function mountSetup(host) {
  const f = memberFields(state.doc, null);
  const error = el('p', { class: 'form-error', role: 'alert' });
  const submit = async (ev) => {
    ev.preventDefault();
    const v = f.read();
    if (typeof v === 'string') return (error.textContent = v);
    const r = await commit([{ t: 'member.add', member: v }], '建立第一位成員');
    if (!r.ok) error.textContent = r.message;
  };
  fill(host, el('main', { class: 'gate' },
    el('div', { class: 'gate-card wide' },
      el('h1', { text: '先建立第一位成員' }),
      el('p', { class: 'gate-sub', text: '其他家人之後再加也可以，最多 4 位。稱呼可以改成你們習慣的叫法。' }),
      el('form', { class: 'form', onsubmit: submit },
        f.node, error,
        el('button', { type: 'submit', class: 'btn primary wide' }, '開始'),
      ),
      el('button', { class: 'link', onclick: () => logout() }, '登出'),
    ),
  ));
  setTimeout(f.focus, 50);
}
