// Two repos grow side by side. Day 1 of each lines up, so it is a fair race.
import { City } from './city.mjs';
const DAY = 864e5, num = n => Math.round(n).toLocaleString('en-US'), white = [245, 242, 255], dim = [170, 165, 205], gold = [255, 214, 120];

export function duel(a, b, seconds = 60, hidden = false) {
  const days = s => (s.play.at(-1).date - s.play[0].date) / DAY, max = Math.max(days(a), days(b), 0.01);
  if (hidden) { a.name = 'City A'; b.name = 'City B'; }
  [a, b].forEach((s, side) => {
    s.play.forEach((c, i) => { s.time[i] = 5.3 + (seconds - 1.3) * ((c.date - s.play[0].date) / DAY) / max; });
    s.side = side; s.chapters = [{ t: -10, title: s.name, sub: '' }]; s.endT = 5 + seconds;
  });
  return { duel: [a, b], name: `${a.name} vs ${b.name}`, chapters: [], endT: 5 + seconds, maxDays: max };
}

export class Versus extends City {
  resize(cols, rows) {
    this.W = cols; this.H = rows; this.CH = rows - 4; this.PH = this.CH * 2;
    this.px = new Float32Array(cols * this.PH * 3); this.chr = new Array(cols * rows); this.fg = new Array(cols * rows); this.bg = new Array(cols * rows);
    const w = (cols - 1) >> 1;
    if (this.two) this.two.forEach((c, i) => c.resize(i ? cols - w - 1 : w, rows));
    else this.two = this.s.duel.map((s, i) => new City(s, i ? cols - w - 1 : w, rows, this.themeName));
    this.cues = []; this.two.forEach(c => { c.cues = this.cues; });
  }
  setTheme(name) { this.themeName = name; super.setTheme(name); this.two?.forEach(c => c.setTheme(name)); }
  seek(t) { this.t = t; this.two.forEach(c => c.seek(t)); }
  step(dt) { this.t += dt; this.two.forEach(c => c.step(dt)); }
  score() {
    const [a, b] = this.two.map(c => ({ c, st: c.s.stats }));
    const rows = [['Commits', a.c.s.play.length, b.c.s.play.length], ['Lines standing', a.c.nLines, b.c.nLines], ['Files', a.c.nFiles, b.c.nFiles], ['Lines laid down', a.st.add, b.st.add], ['Builders', a.c.people.size, b.c.people.size], ['Longest streak', a.st.streak, b.st.streak], ['Best single day', a.st.busyN, b.st.busyN]];
    return { rows, a: rows.filter(r => r[1] > r[2]).length, b: rows.filter(r => r[2] > r[1]).length };
  }
  draw() {
    const { W, CH, H, two } = this; let x0 = 0;
    for (const c of two) {
      c.film = this.film; c.risk = this.risk; c.note = this.note; c.draw();
      for (let y = 0; y < this.PH; y++) this.px.set(c.px.subarray(y * c.W * 3, (y + 1) * c.W * 3), (y * W + x0) * 3);
      for (let y = 0; y < H; y++) for (let x = 0; x < c.W; x++) { const k = y * W + x0 + x, j = y * c.W + x; this.chr[k] = c.chr[j]; this.fg[k] = c.fg[j]; this.bg[k] = c.bg[j]; }
      x0 += c.W + 1;
    }
    const mid = two[0].W; for (let y = 0; y < H; y++) this.text(mid, y, '│', [90, 84, 130], [10, 9, 24]);
    if (this.t < 5) this.text(mid - 2, Math.floor(two[0].ground * 0.13) + 2, ' VS ', gold, [30, 14, 40]);
    else {
      const [a, b] = two, lead = a.nLines === b.nLines ? null : a.nLines > b.nLines ? a : b;
      two.forEach((c, i) => { const s = `${c === lead ? '● ' : ''}${c.s.name}`, l = `${num(c.nLines)} lines   ${num(c.next)} commits`, x = i ? mid + 3 : 2; this.text(x, 1, s.slice(0, c.W - 4), c === lead ? gold : white); this.text(x, 2, l.slice(0, c.W - 4), dim); });
      const day = ` day ${num(Math.min(1, (this.t - 5.3) / (this.s.endT - 6.3)) * this.s.maxDays + 1)} `; this.text(mid - (day.length >> 1), 0, day, white, [30, 14, 40]);
    }
    const age = this.t - this.s.endT; if (age < 2) return;
    const { rows, a, b } = this.score(), bw = Math.min(W - 2, 74), P = [13, 11, 30], x = (W - bw) >> 1, bh = rows.length + 7, y = Math.max(0, (two[0].ground / 2 - bh) >> 1), names = two.map(c => c.s.name.slice(0, 22));
    for (let r = 0; r < Math.min(bh, CH); r++) this.text(x, y + r, ' '.repeat(bw), white, P);
    for (let i = 0; i < bw; i++) this.text(x + i, y, '▀', [255 - 165 * i / bw, 120 + 100 * i / bw, 180 + 75 * i / bw], P);
    const col = [x + 24, x + 49], put = (px, py, s, c) => this.text(px, py, s, c, P);
    names.forEach((s, i) => put(col[i], y + 2, s, white));
    rows.forEach(([k, p, q], i) => { if (age < 2.4 + i * 0.35) return; put(x + 3, y + 4 + i, k, dim); put(col[0], y + 4 + i, num(p) + (p > q ? ' ●' : ''), p > q ? gold : white); put(col[1], y + 4 + i, num(q) + (q > p ? ' ●' : ''), q > p ? gold : white); });
    if (age > 2.6 + rows.length * 0.35) put(x + 3, y + bh - 2, a === b ? `A tie, ${a} each` : `${two[a > b ? 0 : 1].s.name.slice(0, 30)} leads ${Math.max(a, b)} of ${rows.length}`, gold);
  }
}
