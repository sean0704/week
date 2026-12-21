// 「全家」總覽——並排時間河：橫軸是共同的西元年，每位成員一條橫帶。
import { el, fill } from './dom.js';
import { colorOf, cssVar, tint } from './colors.js';
import { parse, lifeEnd, yearCell, ageOn, fmt } from '../core/dates.js';
import { yearMarks, MARK } from '../core/expand.js';

const AXIS = 22;

export function mountFamily(host, { doc, today, onPickYear }) {
  const members = doc.members;
  const y0 = Math.min(...members.map((m) => parse(m.birth).y));
  const y1 = Math.max(...members.map((m) => parse(lifeEnd(m.birth, m.lifespan)).y));
  const years = y1 - y0 + 1;
  const canvas = el('canvas', {
    class: 'fam-canvas', tabIndex: 0, role: 'img',
    ariaLabel: `全家時間河：${y0} 年到 ${y1} 年，${members.map((m) => `${m.name}現在 ${ageOn(m.birth, today)} 歲`).join('，')}。點選年份可查看該年事項。`,
  });
  const scroller = el('div', { class: 'fam-scroll' }, canvas);
  const labels = el('div', { class: 'fam-labels' });
  const wrap = el('div', { class: 'fam' }, labels, scroller);
  fill(host, wrap);

  const data = members.map((m) => ({
    m, marks: yearMarks(doc, m), birth: yearCell(m.birth), end: yearCell(lifeEnd(m.birth, m.lifespan)),
  }));
  const now = yearCell(today);
  let geo = null;
  let first = true;

  function draw() {
    const avail = scroller.clientWidth;
    if (!avail) return;
    // 寬螢幕：每欄一年、直向 52 週；窄螢幕：每格一年，可橫向捲動。
    const compact = wrap.clientWidth < 620;
    const colW = compact ? 13 : Math.max(6, Math.min(12, Math.floor(avail / years)));
    const cellH = compact ? 0 : 3;
    const bandH = compact ? 34 : 52 * cellH;
    const bandGap = compact ? 14 : 18;
    const width = colW * years;
    const height = AXIS + members.length * (bandH + bandGap);
    geo = { colW, bandH, bandGap, compact };
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    const g = canvas.getContext('2d');
    g.scale(dpr, dpr);
    const paper = cssVar('--paper'), ink = cssVar('--ink'), future = cssVar('--cell'), accent = cssVar('--accent'), muted = cssVar('--muted'), line = cssVar('--line');

    g.font = '10px system-ui, sans-serif';
    g.textBaseline = 'top';
    for (let y = Math.ceil(y0 / 10) * 10; y <= y1; y += 10) {
      const x = (y - y0) * colW;
      g.fillStyle = muted;
      g.fillText(String(y), x + 2, 2);
      g.fillStyle = line;
      g.fillRect(x, 14, 1, height - 14);
    }

    data.forEach((d, bi) => {
      const top = AXIS + bi * (bandH + bandGap);
      const past = tint(colorOf(d.m), paper, 0.42);
      for (let y = d.birth.year; y <= d.end.year; y++) {
        const x = (y - y0) * colW;
        const from = y === d.birth.year ? d.birth.col : 0;
        const to = y === d.end.year ? d.end.col : 51;
        if (compact) {
          const frac = y < now.year ? 1 : y > now.year ? 0 : (now.col + 1) / 52;
          g.fillStyle = future;
          g.fillRect(x, top, colW - 2, bandH);
          if (frac > 0) {
            g.fillStyle = past;
            g.fillRect(x, top, (colW - 2) * frac, bandH);
          }
          let flags = 0;
          for (let c = from; c <= to; c++) flags |= d.marks.get(y * 52 + c) ?? 0;
          if (flags) {
            g.fillStyle = ink;
            const cx = x + (colW - 2) / 2;
            if (flags & MARK.age) {
              g.beginPath();
              g.moveTo(cx, top + 5); g.lineTo(cx + 4, top + 9); g.lineTo(cx, top + 13); g.lineTo(cx - 4, top + 9);
              g.fill();
            }
            if (flags & (MARK.once | MARK.recur)) {
              g.beginPath();
              g.arc(cx, top + bandH - 8, flags & MARK.once ? 3 : 2, 0, Math.PI * 2);
              g.fill();
            }
          }
        } else {
          for (let c = from; c <= to; c++) {
            const i = y * 52 + c;
            const isPast = y < now.year || (y === now.year && c < now.col);
            const m = d.marks.get(i) ?? 0;
            g.fillStyle = m ? ink : y === now.year && c === now.col ? accent : isPast ? past : future;
            g.fillRect(x, top + c * cellH, colW - 1, m & MARK.recur && !(m & (MARK.once | MARK.age)) ? cellH - 1.5 : cellH - 1);
          }
        }
      }
    });

    // 貫穿所有橫帶的「現在」
    const nx = (now.year - y0) * colW + (compact ? ((colW - 2) * (now.col + 1)) / 52 : (colW - 1) / 2);
    g.fillStyle = accent;
    g.fillRect(Math.round(nx) - 1, 12, 2, height - 12 - bandGap + 4);
    g.font = 'bold 11px system-ui, sans-serif';
    g.textAlign = nx > width - 40 ? 'right' : 'left';
    g.fillText('現在', nx + (g.textAlign === 'left' ? 5 : -5), 0);
    g.textAlign = 'left';

    fill(labels, ...data.map((d, bi) => el('div', {
      class: 'fam-label',
      style: { top: AXIS + bi * (bandH + bandGap) + 'px', height: bandH + 'px' },
    },
      el('span', { class: 'dot', style: { background: colorOf(d.m) } }),
      el('span', { class: 'fam-name', text: d.m.name }),
      el('span', { class: 'fam-age', text: `${Math.max(0, ageOn(d.m.birth, today))} 歲` }),
    )));
    labels.style.height = height + 'px';

    if (first) {
      first = false;
      scroller.scrollLeft = Math.max(0, nx - avail / 2);
    }
  }

  const yearAt = (ev) => {
    const b = canvas.getBoundingClientRect();
    return Math.max(y0, Math.min(y1, y0 + Math.floor((ev.clientX - b.left) / geo.colW)));
  };
  canvas.addEventListener('click', (ev) => geo && onPickYear(yearAt(ev)));
  let kbYear = now.year;
  canvas.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      kbYear = Math.max(y0, Math.min(y1, kbYear + (ev.key === 'ArrowLeft' ? -1 : 1)));
      canvas.ariaLabel = `${kbYear} 年，按 Enter 查看`;
      ev.preventDefault();
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      onPickYear(kbYear);
    }
  });

  new ResizeObserver(draw).observe(wrap);
  draw();
}

export const yearRange = (year) => ({ start: fmt(year, 1, 1), end: fmt(year, 12, 31) });
