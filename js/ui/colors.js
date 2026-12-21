// 成員代表色。顏色不是唯一的辨識方式：畫面上一律同時顯示稱呼。
export const PALETTE = {
  c1: { name: '陶紅', hex: '#c2553f' },
  c2: { name: '湖綠', hex: '#23808a' },
  c3: { name: '赭黃', hex: '#b9820f' },
  c4: { name: '靛藍', hex: '#5466b5' },
  c5: { name: '橄欖', hex: '#6b8a2c' },
  c6: { name: '梅紫', hex: '#a9528b' },
  c7: { name: '天藍', hex: '#2f86bd' },
  c8: { name: '棕褐', hex: '#8a6a4f' },
};

export const colorOf = (member) => PALETTE[member.color]?.hex ?? PALETTE.c1.hex;

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// 把代表色與底色混合成「已過的週」的柔和色調。
export function tint(hex, bg, ratio) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = p(hex), b = p(bg.length === 7 ? bg : '#f7f2e8');
  const c = a.map((v, i) => Math.round(v * ratio + b[i] * (1 - ratio)));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}
