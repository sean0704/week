// 啟動流程：登入 → 首次設定 → 主畫面。
import { state, subscribe, boot, startSync } from './state/store.js';
import { mountLogin, mountSetup } from './ui/login.js';
import { mountApp, unmountApp } from './ui/app.js';
import { resetCommand } from './ui/command.js';

const root = document.getElementById('root');
let screen = '';

function render() {
  const next = state.phase === 'app' ? (state.doc.members.length ? 'app' : 'setup') : state.phase;
  if (next === 'app') {
    screen = next;
    return mountApp(root);
  }
  if (next === screen) return;
  screen = next;
  unmountApp();
  resetCommand();
  if (next === 'login') mountLogin(root);
  else if (next === 'setup') mountSetup(root);
}

subscribe(render);
startSync();
boot();
