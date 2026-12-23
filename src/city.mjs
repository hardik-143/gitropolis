// The city: simulation and pixel drawing. Pure JavaScript, so it runs in Node and in the browser.
import { planCity } from './story.mjs';
import { THEMES } from './themes.mjs';
import { clamp, cut, fmtDate, fmtDay, hash, kilo, lerp, mix3, monthYear, num, plural, smooth } from './util.mjs';

// ---------- pixel font (5x7, one byte per column) ----------
const FONT = Object.fromEntries('A7E1111117E B7F49494936 C3E41414122 D7F4141221C E7F49494941 F7F09090901 G3E4149497A H7F0808087F I00417F4100 J2040413F01 K7F08142241 L7F40404040 M7F020C027F N7F0408107F O3E4141413E P7F09090906 Q3E4151215E R7F09192946 S4649494931 T01017F0101 U3F4040403F V1F2040201F W3F4038403F X6314081463 Y0708700807 Z6151494543 03E5149453E 100427F4000 24261514946 32141454B31 41814127F10 52745454539 63C4A494930 70171090503 83649494936 9064949291E -0808080808 _4040404040 .0060600000'
  .split(' ').map(s => [s[0], s.slice(1).match(/../g).map(h => parseInt(h, 16))]));

// ---------- city: simulation + drawing ----------
export class City {
  constructor(story, cols, rows, theme = 'neon') { this.s = story; this.t = 0; this.pulse = 0; this.pick = null; this.risk = false; this.cues = []; this.setTheme(theme); this.resize(cols, rows); }

  hue(i) { const n = this.theme.neon; return n[i % n.length]; }
  setTheme(name) { this.themeName = name; this.theme = THEMES[name]; this.districts?.forEach(d => { d.color = this.hue(d.hue); d.towers.forEach(t => { t.color = d.color; }); }); }

  resize(cols, rows) {
    this.W = cols; this.H = rows; this.CH = rows - (this.s.poster ? 0 : 4); this.PH = this.CH * 2;
    const n = cols * this.PH;
    this.px = new Float32Array(n * 3);
    this.chr = new Array(cols * rows); this.fg = new Array(cols * rows); this.bg = new Array(cols * rows);
    this.ground = Math.floor(this.CH * 0.8) * 2;
    this.layout(); this.seek(this.t);
  }

  layout() {
    const { s, W } = this;
    this.districts = planCity(s.files, W, s.many); this.setTheme(this.themeName); this.pick = null; this.dossierKey = null;
    this.towers = this.districts.flatMap(d => d.towers.map(t => Object.assign(t, { color: d.color, who: new Map() })));
    this.home = new Int32Array(s.files.length);
    this.towers.forEach((t, i) => { t.id = i; t.lines = 0; t.max = 1; for (const f of t.files) this.home[f] = i; });
    // Peak size of each tower sets both the height scale and the width.
    const cur = new Float64Array(s.files.length), sum = new Float64Array(this.towers.length);
    for (const c of s.commits) for (const o of c.ops) { const b = this.home[o.f]; sum[b] += o.n - cur[o.f]; cur[o.f] = o.n; if (sum[b] > this.towers[b].max) this.towers[b].max = sum[b]; }
    this.maxLines = Math.max(...this.towers.map(t => t.max));
    const gaps = this.towers.length + this.districts.length * 2, room = Math.max(this.towers.length * 3, W - 6 - gaps);
    const ws = this.towers.map(t => 0.55 + Math.pow(t.max / this.maxLines, 0.35)), tot = ws.reduce((a, b) => a + b, 0);
    this.towers.forEach((t, i) => { t.wide = clamp(Math.floor(room * ws[i] / tot), 3, Math.max(17, Math.floor(W / 14))); });
    const used = this.towers.reduce((a, t) => a + t.wide, 0) + gaps;
    let x = Math.floor((W - used) / 2) + 1;
    for (const d of this.districts) { d.x0 = x; for (const t of d.towers) { t.x = x; x += t.wide + 1; } d.x1 = x - 1; x += 2; }
  }

  heightOf(lines) { return lines <= 0 ? 0 : 2 + this.ground * 0.68 * Math.pow(lines / this.maxLines, 0.45); }

  seek(t) {
    const { s } = this;
    this.t = t; this.next = 0;
    this.cur = new Float64Array(s.files.length); this.alive = new Uint8Array(s.files.length); this.touch = new Float32Array(s.files.length).fill(-99);
    this.towers.forEach(b => { b.lines = 0; b.hot = -99; b.at = 0; b.who.clear(); });
    this.nFiles = 0; this.nLines = 0; this.people = new Set(); this.parts = []; this.drones = new Map();
    this.event = null; this.last = null; this.flash = 0; this.lastFlash = -9; this.bolt = null; this.shown = null; this.shownAt = -9; this.nextFw = 0;
    for (let i = 0; i < s.start; i++) this.apply(s.commits[i]);
    while (this.next < s.play.length && s.time[this.next] <= t) { const c = s.play[this.next++]; this.advance(c); this.people.add(c.author.id); this.last = c; }
    this.shown = this.last; this.wx = this.outlook();
    this.towers.forEach(b => { b.h = this.heightOf(b.lines); });
  }

  // Weather to aim for right now.
  outlook() { const w = this.s.live && new Date().getMonth() === 11 ? 'snow' : this.next ? this.s.weather[this.next - 1] : 'clear'; return { rain: Math.max(w === 'rain' ? 1 : 0, this.theme.drizzle || 0), fog: +(w === 'fog'), snow: +(w === 'snow') }; }

  advance(c) { for (const q of c.before) this.apply(q); this.apply(c); if (c.after) for (const q of c.after) this.apply(q); }

  apply(c) {
    for (const o of c.ops) {
      const b = this.towers[this.home[o.f]]; b.at = c.date; b.who.set(c.author.id, (b.who.get(c.author.id) || 0) + 1);
      const d = o.n - this.cur[o.f]; this.cur[o.f] = o.n; this.towers[this.home[o.f]].lines += d; this.nLines += d;
      if (o.alive !== !!this.alive[o.f]) { this.nFiles += o.alive ? 1 : -1; this.alive[o.f] = +o.alive; }
    }
  }

  spark(x, y, n, speed, col, life = 1, grav = 14) {
    for (let i = 0; i < n && this.parts.length < 1600; i++) {
      const a = Math.random() * 6.283, v = speed * (0.35 + Math.random() * 0.65);
      this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.8, age: 0, life: life * (0.6 + Math.random() * 0.6), col, grav });
    }
  }

  cue(kind, x = this.W / 2) { this.cues.push({ t: this.t, kind, x: x / this.W * 2 - 1 }); if (this.cues.length > 50000) this.cues.length = 0; }

  firework() {
    const col = this.hue(Math.floor(Math.random() * 99)), x = this.W * (0.08 + Math.random() * 0.84), y = this.ground * (0.08 + Math.random() * 0.34);
    this.cue('firework', x); this.spark(x, y, 60, 17, col, 1.5, 7); this.spark(x, y, 14, 7, [255, 250, 230], 0.8, 5);
  }

  step(dt) {
    const { s } = this; this.t += dt; const t = this.t;
    while (this.next < s.play.length && s.time[this.next] <= t) {
      const i = this.next++, c = s.play[i];
      this.advance(c); this.people.add(c.author.id); this.last = c; this.cue('tick');
      if (t - this.shownAt > 0.8) { this.shown = c; this.shownAt = t; }
      let main = null; const col = this.hue(c.author.id);
      for (const o of c.ops) { this.touch[o.f] = t; const b = this.towers[this.home[o.f]]; b.hot = t; b.glow = col; if (!main || o.churn > main.churn) main = o; }
      if (main) this.fly(c.author, this.towers[this.home[main.f]], col);
      const e = s.events.get(i);
      if (e) this.beat(e, c, main && this.towers[this.home[main.f]]);
    }
    const want = this.outlook(), wk = 1 - Math.exp(-dt * 0.9); for (const q in want) this.wx[q] += (want[q] - this.wx[q]) * wk;
    const k = 1 - Math.exp(-dt * 3.2);
    for (const b of this.towers) {
      const target = this.heightOf(b.lines), gap = target - b.h;
      if (gap < -3 && Math.random() < 0.8) this.spark(b.x + Math.random() * b.wide, this.ground - b.h, 3, 9, [190, 170, 160], 1.1, 16);
      b.rising = gap > 1.2; b.h += gap * k;
    }
    for (const d of this.drones.values()) {
      const e = 1 - Math.exp(-dt * 4.5); d.x += (d.tx - d.x) * e; d.y += (d.ty - d.y) * e;
      if (t - d.last > 2.5) d.ty -= dt * 7;
      d.trail.unshift([d.x, d.y]); if (d.trail.length > 16) d.trail.pop();
      if (t - d.last > 6) this.drones.delete(d.id);
    }
    for (const p of this.parts) { p.age += dt; p.vy += p.grav * dt; p.vx *= 1 - dt * 0.9; p.x += p.vx * dt; p.y += p.vy * dt; }
    this.parts = this.parts.filter(p => p.age < p.life && p.y < this.ground);
    this.flash = Math.max(0, this.flash - dt * 2.2);
    if (this.theme.festive && t > 5 && t < s.endT && t > this.nextFw) { this.firework(); this.nextFw = t + 1.5 + Math.random() * 2; }
    if (t > s.endT && t < s.endT + 14 && t > this.nextFw) { this.firework(); this.nextFw = t + 0.35 + Math.random() * 0.5; }
  }

  fly(a, b, col) {
    let d = this.drones.get(a.id);
    const side = hash(a.id * 7) < 0.5 ? -4 : this.W + 4;
    if (!d) { d = { id: a.id, name: cut(a.name, 18), x: side, y: this.ground * 0.3, trail: [], col }; this.drones.set(a.id, d); }
    d.tx = b.x + b.wide / 2; d.ty = Math.max(9, this.ground - this.heightOf(b.lines) - 7 - hash(a.id) * 9); d.last = this.t; d.b = b;
  }

  beat(e, c, b) {
    const ch = this.s.chapters.findLast(q => q.t <= this.t);
    this.event = { ...e, at: Math.max(this.t, ch.t + 3.4) }; // wait for the chapter card to clear
    const x = b ? b.x + b.wide / 2 : this.W / 2, y = this.ground - (b ? b.h : 20);
    if (e.kind !== 'party') this.cue(e.kind, x);
    if (e.kind === 'boom') this.spark(x, y, 110, 24, [255, 150, 80], 1.5);
    if (e.kind === 'rise') this.spark(x, y, 50, 16, [130, 240, 255], 1.2, -4);
    if (e.kind === 'join') this.spark(x, y - 6, 45, 13, this.hue(c.author.id), 1.2, 2);
    if (e.kind === 'party') for (let i = 0; i < 4; i++) this.firework();
    if (e.kind === 'revert') {
      // One soft flash, never more than one every 2 seconds.
      if (this.t - this.lastFlash > 2) { this.flash = 0.45; this.lastFlash = this.t; }
      this.bolt = { at: this.t, x, y, seed: Math.floor(Math.random() * 1e6) };
    }
  }

  // --- drawing primitives ---
  set(x, y, c, a = 1) { x |= 0; y |= 0; if (x < 0 || y < 0 || x >= this.W || y >= this.PH) return; const i = (y * this.W + x) * 3, p = this.px; p[i] = lerp(p[i], c[0], a); p[i + 1] = lerp(p[i + 1], c[1], a); p[i + 2] = lerp(p[i + 2], c[2], a); }
  addp(x, y, c, a = 1) { x = Math.floor(x); y = Math.floor(y); if (x < 0 || y < 0 || x >= this.W || y >= this.PH) return; const i = (y * this.W + x) * 3, p = this.px; p[i] += c[0] * a; p[i + 1] += c[1] * a; p[i + 2] += c[2] * a; }
  text(x, y, str, fg, bg = null, a = 1) {
    x = Math.round(x);
    for (let i = 0; i < str.length; i++) { const cx = x + i; if (cx < 0 || cx >= this.W || y < 0 || y >= this.H) continue; const k = y * this.W + cx; if (a < 0.08) continue; this.chr[k] = str[i]; this.fg[k] = a < 1 ? [fg, a] : fg; this.bg[k] = bg; }
  }
  // Big pixel letters. Returns false when they do not fit.
  banner(str, y, c1, c2, a, z = 1) {
    str = str.toUpperCase(); const w = (str.length * 6 - 1) * z; if (w > this.W - 4) return false;
    const x0 = Math.floor((this.W - w) / 2);
    for (let i = 0; i < str.length; i++) (FONT[str[i]] || []).forEach((bits, cx) => {
      for (let r = 0; r < 7; r++) if (bits >> r & 1) { for (let q = 0; q < z * z; q++) { const x = x0 + (i * 6 + cx) * z + q % z, yy = y + r * z + Math.floor(q / z); this.set(x + z, yy + z, [0, 0, 0], a * 0.6); this.set(x, yy, mix3(c1, c2, (x - x0) / w), a); } }
    });
    return true;
  }

  sky() {
    const chs = this.s.chapters, t = this.t; let k = chs.findLastIndex(c => c.t <= t); if (k < 0) k = 0;
    const S = this.theme.skies, k2 = k + (this.s.side || 0), a = S[k2 % S.length], b = S[(k2 + S.length - 1) % S.length], f = k ? smooth((t - chs[k].t) / 3) : 1;
    return a.map((c, i) => mix3(b[i], c, f));
  }

  draw() {
    const { W, PH, ground: G, t, px, s, theme: th } = this;
    this.chr.fill(null); this.pulse += 0.033;
    const [top, mid, hor] = this.sky(), done = s.live ? 0.5 : clamp((t - 5) / (s.endT - 5));
    // sky
    for (let y = 0; y < G; y++) {
      const v = y / G, c = v < 0.55 ? mix3(top, mid, v / 0.55) : mix3(mid, hor, Math.pow((v - 0.55) / 0.45, 1.6));
      for (let x = 0; x < W; x++) { const i = (y * W + x) * 3, n = (hash(y * W + x) - 0.5) * 3; px[i] = c[0] + n; px[i + 1] = c[1] + n; px[i + 2] = c[2] + n; }
    }
    // clouds by day, aurora by night
    if (th.clouds) for (let i = 0; i < 9; i++) { const cx = (hash(i * 5) * (W + 60) + t * (0.6 + hash(i))) % (W + 60) - 30, cy = G * (0.08 + 0.4 * hash(i * 9)), rw = 9 + hash(i) * 13; for (let y = -4; y <= 2; y++) for (let x = -rw; x <= rw; x++) { const e = 1 - (x / rw) ** 2 - (y < 0 ? y / 4.5 : y / 2.5) ** 2 + (hash(Math.floor(x / 3) + i * 40) - 0.5) * 0.35; if (e > 0) this.set(cx + x, cy + y, [255, 255, 255], Math.min(0.8, e)); } }
    else if (!th.plain) for (let x = 0; x < W; x++) for (let r = 0; r < 2; r++) {
      const yc = G * (0.2 + r * 0.13) + Math.sin(x * 0.045 + t * 0.25 + r * 2) * 5 + Math.sin(x * 0.11 - t * 0.17) * 2, st = 0.5 + 0.5 * Math.sin(x * 0.07 + t * 0.4 + r * 3);
      for (let d = -2; d < 9; d++) this.addp(x, yc - d, mix3(hor, [90, 255, 200], 0.35), 0.13 * st * (1 - Math.abs(d - 1) / 9));
    }
    // stars
    for (let i = 0; i < W * 0.6 * th.stars; i++) { const x = hash(i * 3 + 1) * W, y = Math.pow(hash(i * 3 + 2), 1.5) * G * 0.7; this.addp(x, y, [210, 220, 255], (0.12 + 0.75 * hash(i) ** 3) * (0.65 + 0.35 * Math.sin(t * (1 + hash(i + 9) * 2) + i))); }
    // moon crosses the sky over the whole story
    const [from, way] = this.arc || [0.1, 0.8], mx = W * (from + way * done), my = G * (0.42 - 0.28 * Math.sin(done * Math.PI)), R = Math.max(4, G * 0.075);
    for (let y = -R * 4; y <= R * 4; y++) for (let x = -R * 4; x <= R * 4; x++) {
      const d = Math.hypot(x, y) / R;
      if (d <= 1) this.set(mx + x, my + y, mix3(th.orb, th.crater, clamp(hash(Math.floor((x + 40) / 2) * 31 + Math.floor((y + 40) / 2)) * 0.7 + x / R * 0.3)), clamp((1 - d) * R));
      else if (d < 4) this.addp(mx + x, my + y, th.halo, 0.16 * Math.pow(1 - (d - 1) / 3, 2));
    }
    // far skyline in haze
    for (let L = 0; L < 2; L++) for (let x = 0; x < W; x++) {
      const cell = Math.floor((x + L * 50) / (6 - L)), h = G * (0.1 + 0.2 * hash(cell * 17 + L * 91)) * (0.35 + 0.65 * done) * (1 - L * 0.25), c = mix3(hor, top, 0.45 + L * 0.25);
      for (let y = G - h; y < G; y++) this.set(x, y, c, 0.75);
      if (hash(cell * 5 + x * 3 + L) < 0.25) this.addp(x, G - h * hash(x * 11 + L), [255, 210, 150], 0.25);
    }
    for (const b of this.towers) this.tower(b);
    this.bolts(); this.fliers();
    for (const p of this.parts) this.addp(p.x, p.y, p.col, Math.pow(1 - p.age / p.life, 1.3));
    if (th.festive) for (let x = 3; x < W; x += 6) { const f = 0.7 + 0.3 * Math.sin(t * 9 + x * 1.3) * hash(x + Math.floor(t * 8)); this.set(x, G - 1, [150, 70, 30]); this.addp(x, G - 2, [255, 170, 60], f); this.addp(x, G - 3, [255, 120, 30], f * 0.5); }
    this.bloom(); this.weather();
    // quay + water reflection
    for (let x = 0; x < W; x++) { this.set(x, G, [16, 14, 30]); this.set(x, G + 1, [10, 9, 22]); }
    for (const d of this.districts) for (let x = d.x0; x < d.x1; x++) this.set(x, G, d.color, 0.55);
    for (let y = G + 2; y < PH; y++) {
      const dep = y - G - 1, f = dep / (PH - G);
      for (let x = 0; x < W; x++) {
        const sx = clamp(Math.round(x + Math.sin(y * 1.3 + t * 2.2 + x * 0.05) * (0.5 + dep * 0.13)), 0, W - 1), sy = Math.max(0, Math.floor(G - dep * 2.6)), j = (sy * W + sx) * 3, i = (y * W + x) * 3, r = 0.62 - f * 0.3;
        px[i] = px[j] * r + top[0] * 0.4; px[i + 1] = px[j + 1] * r + top[1] * 0.4 + 2; px[i + 2] = px[j + 2] * r + top[2] * 0.5 + 6;
        if (hash(x * 7 + y * 131 + Math.floor(t * 3 + hash(x) * 5) * 977) > 0.993) this.addp(x, y, [200, 220, 255], 0.35);
      }
    }
    // step back behind title cards
    const ch = s.chapters.findLast(c => c.t <= t), age = ch && t < s.endT ? t - ch.t : 9, dim = s.live || s.poster || s.side !== undefined && t > 5 ? 1 : t < 5 ? (s.start ? 1 - 0.55 * smooth((5 - t) / 0.8) : 1) : 1 - 0.5 * smooth(age / 0.4) * smooth((3.4 - age) / 0.6);
    if (dim < 1) for (let i = 0; i < px.length; i++) px[i] *= dim;
    if (this.flash) for (let i = 0; i < px.length; i++) px[i] += 60 * this.flash;
    if (th.scan) for (let y = 1; y < PH; y += 2) for (let i = y * W * 3; i < (y + 1) * W * 3; i++) px[i] *= 0.86;
    if (th.tone) for (let y = 0; y < PH; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3, c = th.tone([px[i], px[i + 1], px[i + 2]], x, y); px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; }
    this.words(); if (!s.poster) this.hud();
    if (this.pick !== null) this.explorer();
  }

  tower(b) {
    const { ground: G, t, theme: th } = this, h = Math.round(b.h); if (h < 1) return;
    const danger = this.risk ? this.danger(b) : 0, lone = danger > 0, { x, wide: w } = b, y0 = G - h, hot = clamp(1 - (t - b.hot) / 1.6), style = Math.floor(hash(b.id * 13 + 5) * 5);
    const c = danger === 2 ? [255, 40 + 25 * Math.sin(t * 3), 50] : danger ? [255, 170, 50] : this.risk ? [70, 80, 120] : b.color;
    const years = this.idle(b), old = clamp((years - 1) / 0.6), dark = 1 - old * 0.6; // a year without a change: lights out
    const inset = r => style === 1 && h > 14 ? (r < h * 0.14 ? Math.floor(w * 0.28) : r < h * 0.34 ? Math.floor(w * 0.14) : 0) : 0; // stepped tower
    const B = th.body, snow = this.wx.snow;
    for (let r = 0; r < h; r++) {
      const ins = inset(r), y = y0 + r, v = r / h, ledge = r === 0 || inset(r - 1) !== ins;
      for (let k = ins; k < w - ins; k++) {
        const edge = k === ins ? 0.5 : k === w - 1 - ins ? -0.35 : 0, lit = ((0.17 + 0.13 * (1 - v) + edge * 0.17) * th.gain + hot * 0.1) * dark * (lone ? 1.7 : 1);
        this.set(x + k, y, [B[0] * dark + c[0] * lit, B[1] * dark + c[1] * lit, B[2] * dark + c[2] * lit]);
      }
      if (ledge) for (let k = ins; k < w - ins; k++) { this.set(x + k, y, c, (0.75 + hot * 0.25) * dark); if (snow > 0.05) this.set(x + k, y, [236, 242, 255], snow * 0.9); if (snow > 0.6 && hash(k + b.id * 7) < 0.4) this.set(x + k, y + 1, [236, 242, 255], 0.6); }
    }
    // windows: every one belongs to a real file
    const cols = Math.max(1, Math.floor((w - 1) / 2)), off = w % 2 ? 1 : (w > 4 ? 1 : 0);
    for (let r = 2; r < h - 1; r += 2) for (let k = 0; k < cols; k++) {
      const wx = off + k * 2, ins = inset(r); if (wx <= ins - 1 || wx >= w - ins) continue;
      const id = r * 37 + k + b.id * 1009, f = b.files[((h - r) * cols + k) % b.files.length], age = t - this.touch[f];
      if (age < 3) this.set(x + wx, y0 + r, mix3([255, 236, 190], b.glow || c, clamp(age / 2)), 1 - clamp(age / 3) * 0.6);
      else if (this.alive[f] && hash(id) < 0.5 && hash(id + 5) > old) this.set(x + wx, y0 + r, hash(id + 1) < 0.75 ? th.lamp : mix3(c, [255, 255, 255], 0.3), 0.32 + 0.4 * hash(id + 2) + 0.05 * Math.sin(t + id));
    }
    // vines climb what nobody touches
    if (years > 1) for (let k = 0; k < w; k++) { const top = h * clamp(0.2 + (years - 1) * 0.35, 0, 0.85) * (0.4 + 0.6 * hash(k * 5 + b.id)); for (let r = 0; r < top; r++) if (hash(k * 31 + r * 17 + b.id) < 0.62) this.set(x + k, G - 1 - r, hash(r + k) < 0.5 ? [38, 110, 58] : [64, 150, 74], 0.85); }
    const mxp = x + Math.floor(w / 2), roof = mix3(B, c, 0.45 * dark);
    if (h > 10 && style === 0) { for (let i = 1; i < 6; i++) this.set(mxp, y0 - i, mix3(c, [30, 28, 50], 0.5)); if (old < 1) this.addp(mxp, y0 - 6, [255, 60, 70], 0.35 + 0.65 * Math.max(0, Math.sin(t * 2.4 + b.id))); }
    if (h > 10 && style === 2) for (let i = 1; i <= Math.ceil(w / 2); i++) for (let k = i; k < w - i; k++) this.set(x + k, y0 - i, mix3(roof, [236, 242, 255], snow * 0.7));
    if (h > 10 && style === 3) for (let k = 1; k < Math.min(4, w - 1); k++) this.set(x + k, y0 - 1, roof);
    if (th.festive && old < 1) for (let k = 0; k < w; k += 2) this.addp(x + k, y0 + 1 + (k / 2 % 2), [[255, 90, 60], [255, 210, 80], [90, 230, 140], [255, 90, 190]][(k / 2 + b.id) % 4], 0.35 + 0.5 * Math.max(0, Math.sin(t * 4 + k * 1.7 + b.id)));
    if (b.rising && w > 4) { // crane
      const y = y0 - 1, m = x + w - 2, yel = [255, 200, 70];
      for (let i = 0; i < 6; i++) this.set(m, y - i, yel, 0.9);
      for (let i = -5; i < 3; i++) this.set(m + i, y - 6, yel, 0.9);
      const ln = 2 + Math.floor(2 + 2 * Math.sin(t * 5)); for (let i = 1; i < ln; i++) this.set(m - 4, y - 6 + i, [220, 220, 230], 0.6);
    }
    if (this.pick === b.id) { // explorer outline
      const p = 0.65 + 0.35 * Math.sin(this.pulse * 5), W1 = [255, 255, 255];
      for (let r = -2; r < h; r++) { this.set(x - 1, y0 + r, W1, p); this.set(x + w, y0 + r, W1, p); } for (let k = -1; k <= w; k++) this.set(x + k, y0 - 2, W1, p);
    }
  }

  // 2 = only one person ever changed it, 1 = one person made 80% or more of the changes, 0 = shared.
  danger(b) { let sum = 0, top = 0; for (const n of b.who.values()) { sum += n; top = Math.max(top, n); } return b.who.size === 1 ? 2 : sum >= 5 && top / sum >= 0.8 ? 1 : 0; }

  // Years since anyone changed this tower, as of the date on screen.
  idle(b) { return b.at ? (this.now() - b.at) / 31557600e3 : 0; }
  now() { return this.s.live ? Date.now() : this.last ? this.last.date : this.s.play[0].date; }

  weather() {
    const { W, ground: G, t, wx } = this;
    if (wx.fog > 0.02) for (let y = Math.floor(G * 0.35); y < G; y++) for (let x = 0; x < W; x++) {
      const v = (y / G - 0.35) / 0.65, d = 0.5 + 0.3 * Math.sin(x * 0.05 + t * 0.35 + y * 0.12) + 0.2 * Math.sin(x * 0.021 - t * 0.2 + y * 0.31); this.set(x, y, [150, 156, 186], wx.fog * v * d * 0.62);
    }
    if (wx.rain > 0.02) for (let i = 0; i < W * 1.1 * wx.rain; i++) {
      const sp = 70 + hash(i) * 45, y = (hash(i * 3) * G + t * sp) % G, x = (hash(i * 7) * (W + 30) - y * 0.22 + 30 * hash(i + 4)) % W; for (let k = 0; k < 4; k++) this.addp(x - k * 0.22, y + k, [120, 150, 210], 0.2 + 0.07 * k);
    }
    if (wx.snow > 0.02) for (let i = 0; i < W * 1.3 * wx.snow; i++) {
      const y = (hash(i * 3) * G + t * (5 + hash(i) * 7)) % G, x = (hash(i * 7) * W + Math.sin(t * 0.8 + i) * 3 + t * 1.5) % W; this.set(x, y, [240, 245, 255], 0.35 + 0.6 * hash(i + 2));
    }
  }

  // Everything known about one tower at this moment.
  dossier(b) {
    const { s } = this, key = b.id + ':' + this.next; if (this.dossierKey === key) return this.facts;
    const by = new Map(); let commits = 0, last = null;
    const read = c => { if (!c.ops.some(o => this.home[o.f] === b.id)) return; commits++; by.set(c.author, (by.get(c.author) || 0) + 1); last = c; };
    for (let i = 0; i < s.start; i++) read(s.commits[i]);
    for (let i = 0; i < this.next; i++) { s.play[i].before.forEach(read); read(s.play[i]); }
    const live = b.files.filter(f => this.alive[f]);
    this.dossierKey = key;
    return this.facts = { commits, last, count: live.length, people: [...by].sort((p, q) => q[1] - p[1]), top: live.sort((p, q) => this.cur[q] - this.cur[p]).slice(0, 5).map(f => [s.files[f].path, this.cur[f]]) };
  }

  explorer() {
    const b = this.towers[this.pick], { W, CH, s } = this, f = this.dossier(b), hide = s.private, white = [245, 242, 255], dimc = [170, 165, 205], gold = [255, 214, 140];
    const bw = Math.min(50, W - 2), P = [13, 11, 30], months = Math.floor(this.idle(b) * 12), lines = [];
    const name = hide ? `Folder ${b.id + 1}` : b.path, short = p => p.startsWith(b.path + '/') ? p.slice(b.path.length + 1) : p, tail = (p, n) => p.length > n ? '…' + p.slice(1 - n) : p;
    lines.push([tail(name, bw - 4), white], [`${num(b.lines)} lines in ${plural(f.count, 'file')}, ${plural(f.commits, 'commit')}`, dimc], ['', white]);
    if (f.last) lines.push([`Last change ${fmtDate(f.last.date)}`, white], [cut(`by ${f.last.author.name}`, bw - 4), dimc]);
    if (months >= 12) lines.push([`Abandoned: untouched for ${months} months`, [110, 200, 120]]);
    const risk = this.danger(b); if (risk) lines.push([risk === 2 ? 'Risk: only one person has ever changed this' : 'Risk: one person made 80%+ of the changes', risk === 2 ? [255, 110, 110] : [255, 190, 90]]);
    lines.push(['', white], ['Who built it', gold], ...f.people.slice(0, 4).map(([a, n]) => [`${cut(a.name, bw - 12).padEnd(bw - 11)}${num(n)}`, this.hue(a.id)]));
    if (!hide) lines.push(['', white], ['Biggest files', gold], ...f.top.map(([p, n]) => [`${tail(short(p), bw - 12).padEnd(bw - 11)}${num(n)}`, white]));
    const left = b.x + b.wide / 2 > W / 2, x = left ? 1 : W - bw - 1, show = lines.slice(0, CH - 3);
    for (let r = 0; r < show.length + 2; r++) this.text(x, r, ' '.repeat(bw), white, P);
    for (let i = 0; i < bw; i++) this.text(x + i, 0, '▀', b.color, P);
    show.forEach(([str, col], r) => this.text(x + 2, r + 1, str, col, P));
  }

  bolts() {
    const b = this.bolt; if (!b) return; const age = this.t - b.at; if (age > 0.7) { this.bolt = null; return; }
    let x = b.x + (hash(b.seed) - 0.5) * 30; const a = 1 - age / 0.7;
    for (let y = 0; y < b.y; y++) { x += (b.x - x) / Math.max(1, b.y - y) + (hash(b.seed + y) - 0.5) * 3; for (let k = -1; k < 2; k++) this.addp(x + k, y, [190, 200, 255], a * (k ? 0.35 : 1)); }
  }

  fliers() {
    for (const d of this.drones.values()) {
      const a = clamp(1 - (this.t - d.last - 2.5) / 2.5), y = d.y + Math.sin(this.t * 3 + d.id) * 0.8;
      d.trail.forEach(([tx, ty], i) => this.addp(tx, ty, d.col, 0.55 * a * (1 - i / 16)));
      if (this.t - d.last < 0.9 && Math.abs(d.x - d.tx) < 4) for (let r = y + 2; r < this.ground - d.b.h; r++) { this.addp(d.tx, r, d.col, 0.5); this.addp(d.tx - 1, r, d.col, 0.14); this.addp(d.tx + 1, r, d.col, 0.14); }
      for (let k = -1; k < 2; k++) this.addp(d.x + k, y, k ? d.col : [255, 255, 255], a); this.addp(d.x, y - 1, d.col, 0.5 * a); this.addp(d.x, y + 1, d.col, 0.5 * a);
    }
  }

  // Bright pixels bleed light into their surroundings.
  bloom() {
    const { W, px } = this, w = W >> 1, h = this.ground >> 1; let a = new Float32Array(w * h * 3), b = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { const i = (y * 2 * W + x * 2) * 3 + c, q = W * 3; a[(y * w + x) * 3 + c] = Math.max(0, (px[i] + px[i + 3] + px[i + q] + px[i + q + 3]) / 4 - 105); }
    const R = 2, g = this.theme.bloom;
    for (let pass = 0; pass < 4; pass++) {
      const dx = pass % 2 === 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let v = 0; for (let k = -R; k <= R; k++) { const xx = dx ? clamp(x + k, 0, w - 1) : x, yy = dx ? y : clamp(y + k, 0, h - 1); v += a[(yy * w + xx) * 3 + c]; } b[(y * w + x) * 3 + c] = v / (2 * R + 1); }
      [a, b] = [b, a];
    }
    for (let y = 0; y < h * 2; y++) for (let x = 0; x < w * 2; x++) { const i = (y * W + x) * 3, j = ((y >> 1) * w + (x >> 1)) * 3; px[i] += a[j] * g; px[i + 1] += a[j + 1] * g; px[i + 2] += a[j + 2] * g; }
  }

  words() {
    const { W, t, s, ground: G } = this, mid = (str, y, fg, a, bg) => this.text((W - str.length) / 2, y, str, fg, bg, a), white = [245, 242, 255];
    const row = Math.floor(G * 0.13);
    if (s.poster) return this.caption();
    if (t < 5) {
      const a = smooth(t / 1.2) * smooth((5 - t) / 0.8);
      if (!this.banner(s.name, row * 2, [255, 120, 180], [90, 220, 255], a)) mid(s.name.toUpperCase(), row + 1, white, a);
      const n = new Set(s.play.map(c => c.author.id)).size;
      mid(s.me ? `${plural(s.play.length, 'commit')} by ${s.me}` : `a city built by ${n === 1 ? 'one person' : n + ' people'} in ${plural(s.play.length, 'commit')}`, row + 5, white, a * smooth((t - 0.8) / 1));
      mid(`${monthYear(s.play[0].date)} to ${monthYear(s.play.at(-1).date)}`, row + 7, [190, 185, 225], a * smooth((t - 1.4) / 1));
      mid(s.scope, row + 9, [150, 220, 255], a * smooth((t - 1.8) / 1));
    }
    // district names on the quay
    const taken = [];
    if (s.many && !s.private) this.districts.forEach((d, i, all) => { // many repos: two staggered rows of names
      if (!d.towers.some(b => b.h > 1)) return;
      const from = i > 1 ? (all[i - 2].x1 + d.x0) / 2 : 0, to = i < all.length - 2 ? (d.x1 + all[i + 2].x0) / 2 : W, mx = (d.x0 + d.x1) / 2, label = cut(d.name, Math.floor(Math.min(mx - from, to - mx) * 2) - 1);
      if (label.length > 3) this.text(mx - label.length / 2, G / 2 + i % 2, label, mix3(d.color, white, 0.35), i % 2 ? null : [12, 11, 26]);
    });
    else for (const d of this.districts) {
      if (s.private) break;
      const lines = d.towers.reduce((q, b) => q + b.h, 0), room = d.x1 - d.x0; if (lines < 3) continue;
      const short = d.name.split('/').slice(-1)[0], label = cut(d.name.length <= room ? d.name : short, room); if (label.length < 3 || (label.endsWith('…') && label.length < 6)) continue;
      this.text(d.x0 + (room - label.length) / 2, G / 2, label, mix3(d.color, white, 0.35), [12, 11, 26]);
    }
    if (t >= s.endT && s.side === undefined) return this.ending(t - s.endT);
    // chapter card, then a small reminder in the corner
    const k = s.chapters.findLastIndex(c => c.t <= t), ch = s.chapters[k];
    if (ch && s.side === undefined && !s.live) {
      const age = t - ch.t, a = smooth(age / 0.5) * smooth((3.4 - age) / 0.6);
      if (age < 3.4) {
        mid(`CHAPTER ${k + 1}`, row - 2, [255, 214, 140], a);
        if (!this.banner(ch.title, row * 2, [255, 244, 224], [255, 160, 190], a)) mid(ch.title.toUpperCase(), row + 1, white, a);
        mid(ch.sub, row + 5, white, a);
      } else { this.text(2, 1, `${k + 1}  ${ch.title}`, white, null, smooth((age - 3.4) / 0.5)); this.text(5, 2, ch.sub, [190, 185, 225], null, smooth((age - 3.4) / 0.5)); }
    }
    if (s.live) { this.text(2, 1, `● LIVE  ${s.name}`, [255, 120, 130]); this.text(2, 2, this.last ? `last commit ${fmtDate(this.last.date)}` : '', [190, 185, 225]); }
    if (ch && !(s.side !== undefined && t < 5)) {
      // story beat
      const e = this.event, ea = e ? t - e.at : 9;
      if (ea >= 0 && ea < 2.6) {
        const col = { boom: [255, 150, 90], rise: [120, 235, 255], join: [255, 214, 120], revert: [190, 195, 255], night: [200, 160, 255], party: [255, 130, 190] }[e.kind], str = `  ${e.text}  `;
        const y = Math.max(4, row), x = Math.round((W - str.length) / 2), f = smooth(ea / 0.25) * smooth((2.6 - ea) / 0.5);
        if (f > 0.15) { this.text(x, y, str, white, mix3([14, 12, 30], col, 0.16)); this.text(x - 1, y, '▌', col, mix3([14, 12, 30], col, 0.16)); }
        taken.push([x - 2, x + str.length, y]);
      }
    }
    if (ch && t - ch.t < 3.4) return;
    // risk view legend
    if (this.risk) { const up = this.towers.filter(b => b.lines > 0), n = k => up.filter(b => this.danger(b) === k).length, str = ` Risk: ${n(2)} red = one person only   ${n(1)} amber = one person 80%+ `; this.text(W - str.length - 1, s.side === undefined ? 1 : 3, str, [255, 190, 190], [50, 12, 24]); }
    // drone names
    for (const d of [...this.drones.values()].sort((a, b) => b.last - a.last).slice(0, 7)) {
      if (t - d.last > 2.6) continue;
      const y = Math.floor(d.y / 2) - 1, x = Math.round(clamp(d.x - d.name.length / 2, 0, W - d.name.length)), x2 = x + d.name.length;
      if (y < 3 || taken.some(q => q[2] === y && x < q[1] && x2 > q[0])) continue;
      taken.push([x - 1, x2 + 1, y]); this.text(x, y, d.name, mix3(d.col, [255, 255, 255], 0.55));
    }
    // name the tower being worked on most recently
    const b = this.towers.reduce((p, q) => q.hot > p.hot ? q : p);
    if (t - b.hot < 1.2 && !s.private) { const n = cut(b.path, W - 4), x = Math.round(clamp(b.x + b.wide / 2 - n.length / 2, 1, W - n.length - 1)), y = G / 2 + (s.many ? 2 : 1); this.text(x, y, n, white); }
  }

  // Poster lettering: title and one line of facts, no controls.
  caption() {
    const { W, s, ground: G } = this, z = Math.max(1, Math.floor(W * 0.6 / (s.name.length * 6))), size = Math.min(z, 4), y = Math.floor(G * 0.07), n = new Set(s.play.map(c => c.author.id)).size;
    if (!this.banner(s.name, y, [255, 140, 190], [110, 225, 255], 1, size)) this.text((W - s.name.length) / 2, y >> 1, s.name, [255, 255, 255]);
    const facts = s.tagline || `${s.play.length} commits - ${s.me ? s.me : n === 1 ? '1 builder' : n + ' builders'} - ${monthYear(s.play[0].date)} to ${monthYear(s.play.at(-1).date)}`;
    if (!this.banner(facts, y + size * 7 + 6, [255, 244, 224], [255, 214, 170], 0.95)) this.text((W - facts.length) / 2, (y + size * 7 + 6) >> 1, facts, [255, 244, 224]);
  }

  ending(age) {
    const { W, s, CH } = this, st = s.stats, a = smooth((age - 2.5) / 1.2), white = [245, 242, 255], dimc = [170, 165, 205];
    const row = Math.floor(this.ground * 0.13);
    if (age < 3) { const f = smooth(age / 0.5) * smooth((3 - age) / 0.5); if (!this.banner(s.name, row * 2, [255, 214, 140], [255, 120, 180], f)) this.text((W - s.name.length) / 2, row + 1, s.name, white, null, f); }
    if (a <= 0.02) return;
    const wide = W >= 92, bw = Math.min(W - 2, wide ? 92 : 56), n = clamp(CH - (wide ? 10 : 20), 2, 6), top = st.top.slice(0, n);
    const facts = [
      ['Busiest day', `${fmtDay(st.busy)} (${plural(st.busyN, 'commit')})`], ['Longest streak', plural(st.streak, 'day')], ['After 10pm', `${Math.round(st.night * 100)}% of commits`],
      ['Laid down', `${kilo(st.add)} lines`], ['Torn down', `${kilo(st.del)} lines`], ['Reverts', num(st.reverts)],
    ];
    const hot = `Most reworked file: ${st.hot.path} (${plural(st.hot.touches, 'time')})`;
    const body = wide ? Math.max(top.length, facts.length) : top.length + facts.length + 1, bh = Math.min(CH, body + 7);
    const x = Math.floor((W - bw) / 2), y = Math.max(0, Math.floor((this.ground / 2 - bh) / 2));
    const P = [13, 11, 30], put = (px, py, str, c, bg = P) => this.text(px, py, str, mix3(P, c, a), bg);
    for (let r = 0; r < bh; r++) put(x, y + r, ' '.repeat(bw), white);
    for (let i = 0; i < bw; i++) put(x + i, y, '▀', mix3([255, 120, 180], [90, 220, 255], i / bw));
    put(x + 3, y + 2, cut(`${s.me ? s.me + ' in ' : ''}${s.name}: ${plural(s.play.length, 'commit')} over ${plural(st.days, 'working day')}`, bw - 6), white);
    const lw = wide ? 44 : bw - 6;
    top.forEach((p, i) => {
      const bar = lw - 25, len = Math.max(1, Math.round(bar * p.commits / top[0].commits * smooth((age - 3 - i * 0.15) / 1)));
      put(x + 3, y + 4 + i, cut(p.name, 17), this.hue(p.id)); put(x + 21, y + 4 + i, '━'.repeat(len), this.hue(p.id)); put(x + 22 + len, y + 4 + i, num(p.commits), dimc);
    });
    facts.forEach(([k, v], i) => { const fx = wide ? x + 50 : x + 3, fy = y + 4 + i + (wide ? 0 : top.length + 1); if (fy < y + bh - 2) { put(fx, fy, k, dimc); put(fx + 16, fy, cut(v, bw - (fx - x) - 18), white); } });
    put(x + 3, y + bh - 2, cut(hot, bw - 6), [255, 214, 140]);
  }

  hud() {
    const { W, H, CH, s, t } = this, B = [10, 9, 24], white = [235, 232, 250], dimc = [140, 135, 180];
    for (let r = CH; r < H; r++) this.text(0, r, ' '.repeat(W), white, B);
    const c = this.shown;
    if (c) { const n = cut(c.author.name, 22); this.text(1, CH, '●', this.hue(c.author.id), B); this.text(3, CH, n, white, B); this.text(5 + n.length, CH, cut(c.msg, W - n.length - 7), dimc, B); }
    // activity graph doubles as progress bar
    if (!this.hist || this.hist.length !== W - 2) {
      this.hist = new Float32Array(W - 2); const T = s.play[0].date, D = Math.max(1, s.play.at(-1).date - T);
      for (const q of s.play) this.hist[Math.floor((q.date - T) / D * (W - 3))]++;
      const m = Math.max(...this.hist); this.hist = this.hist.map(v => v ? Math.max(1, Math.sqrt(v / m) * 16) : 0); this.at = d => (d - T) / D * (W - 3);
    }
    const head = this.last ? this.at(this.last.date) : -1;
    for (let i = 0; i < W - 2; i++) {
      const on = i <= head, col = on ? mix3([255, 110, 175], [90, 220, 255], i / W) : [52, 48, 84], v = Math.round(this.hist[i]);
      this.text(i + 1, CH + 1, v > 8 ? ' ▁▂▃▄▅▆▇█'[v - 8] : ' ', col, B); this.text(i + 1, CH + 2, v ? ' ▁▂▃▄▅▆▇█'[Math.min(8, v)] : '▁', v ? col : [40, 37, 66], B);
    }
    const full = `${this.last ? fmtDate(this.last.date) : fmtDate(s.play[0].date)}   ${plural(this.next, 'commit')}   ${plural(this.people.size, 'builder')}   ${plural(this.nFiles, 'file')}   ${kilo(this.nLines)} lines`;
    this.text(1, H - 1, full, white, B);
    const keys = this.film ? 'made with gitropolis' : this.note || (s.live ? 'watching for commits   space explore   t theme   v risk   q quit' : 'space pause + explore   ←→ chapter   t theme   v risk   e ending   q quit');
    if (full.length + keys.length + 4 < W) this.text(W - keys.length - 1, H - 1, keys, dimc, B);
  }

  // Frame -> escape codes. Only cells that changed are sent.
  // slack: how far a colour may drift (per channel, 0-255) before it is sent again. 0 = exact. Saves a lot of output on slow terminals.
  encode(prev, slack = 0) {
    const { W, H, CH, px } = this, N = W * H, next = { chr: new Array(N), fg: new Int32Array(N), bg: new Int32Array(N) }, tone = this.theme.tone, plate = this.theme.plate || 0.36;
    const q = v => v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v), pack = (r, g, b) => q(r) << 16 | q(g) << 8 | q(b), rgb = c => pack(c[0], c[1], c[2]), code = c => `${c >> 16};${c >> 8 & 255};${c & 255}`;
    const near = (a, b) => a === b || (slack > 0 && a >= 0 && Math.abs((a >> 16) - (b >> 16)) <= slack && Math.abs((a >> 8 & 255) - (b >> 8 & 255)) <= slack && Math.abs((a & 255) - (b & 255)) <= slack);
    const floor = rgb(tone ? tone([10, 9, 24]) : [10, 9, 24]);
    let out = '', fg = -1, bg = -1, jump = true;
    for (let y = 0; y < H; y++) { jump = true; for (let x = 0; x < W; x++) {
      const k = y * W + x; let ch = this.chr[k], f, b;
      const i = (y * 2 * W + x) * 3, j = i + W * 3;
      if (ch) {
        let bc = this.bg[k], fc = this.fg[k]; if (!bc) { bc = [(px[i] + px[j]) * plate, (px[i + 1] + px[j + 1]) * plate, (px[i + 2] + px[j + 2]) * plate]; if (this.theme.plate) fc = Array.isArray(fc[0]) ? [mix3(fc[0], [255, 255, 255], 0.6), fc[1]] : mix3(fc, [255, 255, 255], 0.6); }
        if (Array.isArray(fc[0])) { const a = fc[1]; if (!this.bg[k]) bc = bc.map(v => v * lerp(0.5 / plate, 1, a)); fc = mix3(bc, fc[0], a); }
        if (tone) { fc = tone(fc); bc = tone(bc); if (fc === bc) fc = tone(fc[0] > 100 ? [0, 0, 0] : [255, 255, 255]); }
        f = rgb(fc); b = rgb(bc);
      } else if (y < CH) { ch = '▀'; f = pack(px[i], px[i + 1], px[i + 2]); b = pack(px[j], px[j + 1], px[j + 2]); }
      else { ch = ' '; f = -1; b = floor; }
      // Compare with what is on screen, not with the last wanted colour, so small changes never add up unseen.
      if (prev && prev.chr[k] === ch && near(prev.fg[k], f) && near(prev.bg[k], b)) { next.chr[k] = ch; next.fg[k] = prev.fg[k]; next.bg[k] = prev.bg[k]; jump = true; continue; }
      if (jump) { out += `\x1b[${y + 1};${x + 1}H`; jump = false; }
      if (f >= 0 && !near(fg, f)) { out += `\x1b[38;2;${code(f)}m`; fg = f; } if (!near(bg, b)) { out += `\x1b[48;2;${code(b)}m`; bg = b; }
      next.chr[k] = ch; next.fg[k] = f < 0 ? f : fg; next.bg[k] = bg;
      out += ch;
    } }
    return [out, next];
  }
}
