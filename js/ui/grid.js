// 個人總覽：每列一歲、每格一週（Canvas 繪製）。
import { el, fill } from './dom.js';
import { colorOf, cssVar, tint } from './colors.js';
import { lifeStats, cellOf, cellRange } from '../core/dates.js';
import { cellMarks, MARK } from '../core/expand.js';

const GUTTER = 28;
const selection = new Map(); // memberId → 鍵盤選取的格子索引

export function mountGrid(host, { doc, member, today, onPick }) {
  const stats = lifeStats(member.birth, member.lifespan, today);
  const rows = Math.max(member.lifespan, today >= member.birth ? cellOf(member.birth, today).row + 1 : 0);
  const marks = cellMarks(doc, member);
  const canvas = el('canvas', {
    class: 'grid-canvas', tabIndex: 0, role: 'img',
    ariaLabel: `${member.name}的人生週期表：共 ${rows} 列，每列 52 週。已過 ${stats.passed} 週，還有 ${stats.remaining} 週。可用方向鍵移動、按 Enter 查看該週。`,
  });
  const pulse = el('div', { class: 'grid-now', ariaHidden: 'true' });
  const live = el('p', { class: 'sr-only', ariaLive: 'polite' });
  const wrap = el('div', { class: 'grid-wrap' }, canvas, pulse, live);
  fill(host, wrap);

  let geo = null;
  const nowIdx = today >= member.birth ? (() => { const c = cellOf(member.birth, today); return c.row * 52 + c.col; })() : -1;
  if (!selection.has(member.id)) selection.set(member.id, Math.max(0, nowIdx));
  let focused = false;

  function layout() {
    const width = wrap.clientWidth;
    if (!width) return null;
    const cell = Math.max(4, Math.min(15, Math.floor((width - GUTTER) / 52)));
    const gap = cell >= 9 ? 2 : 1;
    const band = Math.max(3, Math.round(cell * 0.7));
    const y = (r) => r * cell + Math.floor(r / 10) * band;
    return { cell, gap, size: cell - gap, y, width: GUTTER + cell * 52, height: y(rows - 1) + cell };
  }

  function draw() {
    geo = layout();
    if (!geo) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = geo.width * dpr;
    canvas.height = geo.height * dpr;
    canvas.style.width = geo.width + 'px';
    canvas.style.height = geo.height + 'px';
    const g = canvas.getContext('2d');
    g.scale(dpr, dpr);
    const paper = cssVar('--paper'), ink = cssVar('--ink'), future = cssVar('--cell'), accent = cssVar('--accent'), muted = cssVar('--muted');
    const past = tint(colorOf(member), paper, 0.42);
    const { cell, size } = geo;
    g.font = `${Math.max(9, Math.min(11, cell + 4))}px system-ui, sans-serif`;
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (let r = 0; r < rows; r++) {
      const y = geo.y(r);
      if (r % 5 === 0) {
        g.fillStyle = muted;
        g.fillText(String(r), GUTTER - 6, y + size / 2 + 0.5);
      }
      for (let c = 0; c < 52; c++) {
        const i = r * 52 + c;
        const x = GUTTER + c * cell;
        const m = marks.get(i) ?? 0;
        g.fillStyle = i === nowIdx ? accent : i < stats.passed ? past : future;
        g.fillRect(x, y, size, size);
        if (m & MARK.once) {
          g.fillStyle = ink;
          g.fillRect(x, y, size, size);
        } else if (m & MARK.age) {
          g.fillStyle = ink;
          g.beginPath();
          g.moveTo(x + size / 2, y - 0.5);
          g.lineTo(x + size + 0.5, y + size / 2);
          g.lineTo(x + size / 2, y + size + 0.5);
          g.lineTo(x - 0.5, y + size / 2);
          g.fill();
        } else if (m & MARK.recur) {
          g.fillStyle = ink;
          const d = Math.max(2, Math.round(size * 0.45));
          const o = (size - d) / 2;
          g.beginPath();
          g.arc(x + size / 2, y + size / 2, d / 2, 0, Math.PI * 2);
          if (size <= 4) g.rect(x + o, y + o, d, d);
          g.fill();
        }
      }
    }
    if (focused) {
      const i = selection.get(member.id);
      const r = Math.floor(i / 52), c = i % 52;
      g.strokeStyle = ink;
      g.lineWidth = 2;
      g.strokeRect(GUTTER + c * cell - 1.5, geo.y(r) - 1.5, size + 3, size + 3);
    }
    if (nowIdx >= 0 && nowIdx < rows * 52) {
      const r = Math.floor(nowIdx / 52), c = nowIdx % 52;
      pulse.hidden = false;
      pulse.style.left = GUTTER + c * cell + size / 2 + 'px';
      pulse.style.top = geo.y(r) + size / 2 + 'px';
      pulse.style.width = pulse.style.height = Math.max(14, size * 2.6) + 'px';
    } else {
      pulse.hidden = true;
    }
  }

  function cellAt(ev) {
    const b = canvas.getBoundingClientRect();
    const x = ev.clientX - b.left - GUTTER, yy = ev.clientY - b.top;
    const col = Math.max(0, Math.min(51, Math.floor(x / geo.cell)));
    let row = 0;
    for (let r = 0; r < rows; r++) if (geo.y(r) <= yy) row = r;
    return row * 52 + col;
  }

  canvas.addEventListener('click', (ev) => {
    if (!geo) return;
    const i = cellAt(ev);
    selection.set(member.id, i);
    onPick(Math.floor(i / 52), i % 52);
  });

  canvas.addEventListener('keydown', (ev) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -52, ArrowDown: 52 }[ev.key];
    let i = selection.get(member.id);
    if (step) {
      i = Math.max(0, Math.min(rows * 52 - 1, i + step));
      selection.set(member.id, i);
      const r = cellRange(member.birth, Math.floor(i / 52), i % 52);
      live.textContent = `${Math.floor(i / 52)} 歲第 ${(i % 52) + 1} 週，${r.start} 到 ${r.end}${marks.get(i) ? '，有事項' : ''}`;
      ev.preventDefault();
      draw();
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      onPick(Math.floor(i / 52), i % 52);
    }
  });
  canvas.addEventListener('focus', () => { focused = canvas.matches(':focus-visible'); draw(); });
  canvas.addEventListener('blur', () => { focused = false; draw(); });

  new ResizeObserver(draw).observe(wrap);
  draw();
}
