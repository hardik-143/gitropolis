// Runs the real gitropolis engine on canvases instead of a terminal. The engine draws the pixels, the page sets the words.
import { City } from '../src/city.mjs';
import { buildStory } from '../src/story.mjs';
import { THEMES } from '../src/themes.mjs';
import { clamp, fmtDate, hash, kilo, mix3, num, plural } from '../src/util.mjs';

const $ = s => document.querySelector(s), root = document.documentElement, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const css = c => `rgb(${c.map(Math.round)})`, el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };

// A city without its terminal lettering.
class View extends City {
  words() {} hud() {} explorer() {}
  // Keep the left part of the scene free of towers, for the headline.
  layout() { const W = this.W, off = Math.round(W * (this.free || 0)); this.W = W - off; super.layout(); this.W = W; for (const d of this.districts) { d.x0 += off; d.x1 += off; for (const b of d.towers) b.x += off; } }
  heightOf(lines) { return lines <= 0 ? 0 : 2 + this.ground * (this.tall || 0.6) * Math.pow(lines / this.maxLines, 0.45); }
}
// A close-up where time stands still and one thing happens on request.
class Lab extends View {
  outlook() { return { rain: +(this.mode === 'rain'), fog: 0, snow: +(this.mode === 'snow') }; }
  idle() { return this.mode === 'vines' ? 2.6 : 0; }
  step(dt) { const n = this.next; this.next = Infinity; super.step(dt); this.next = n; }
}

// Undo scripts/demo-data.mjs
function unpack(d) {
  const commits = d.commits.map(([who, mail, date, hour, day, msg, flat], i) => {
    const changes = []; for (let k = 0; k < flat.length; k += 5) changes.push({ path: d.paths[flat[k]], add: flat[k + 1], del: flat[k + 2], dead: !!flat[k + 3], from: flat[k + 4] < 0 ? null : d.paths[flat[k + 4]] });
    return { hash: i, key: i, name: d.people[who], email: String(mail), date: date * 1000, hour, day, msg, changes };
  });
  return { name: d.name, branch: d.branch, tags: d.tags, commits, actual: new Map(d.actual.map(([p, n]) => [d.paths[p], n])) };
}

// One city pixel is one canvas pixel; CSS scales it up.
function blit(c, canvas) {
  if (canvas.width !== c.W || canvas.height !== c.PH) { canvas.width = c.W; canvas.height = c.PH; }
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(c.W, c.PH), d = img.data, p = c.px;
  for (let i = 0, j = 0; i < p.length; i += 3, j += 4) { d[j] = p[i]; d[j + 1] = p[i + 1]; d[j + 2] = p[i + 2]; d[j + 3] = 255; }
  ctx.putImageData(img, 0, 0);
}
// Canvas size in city pixels -> the columns and rows the engine expects (it keeps 4 rows for its own status lines).
const grid = (canvas, px) => { const b = canvas.getBoundingClientRect(); return [Math.max(40, Math.round(b.width / px)), Math.max(16, Math.round(b.height / px / 2)) + 4]; };

const canvas = $('#screen'), labels = $('#labels'), lab = $('#lab'), bars = $('#bars'), seek = $('#seek');
let city, story, playing = !still, visible = true, last = 0, current = -1, spans = [], names = [];

function fit() {
  const [w, h] = grid(canvas, clamp(canvas.clientWidth / 330, 4, 8)); if (city && city.W === w && city.H === h) return;
  if (!city) city = new View(story, 40, 20, root.dataset.theme);
  const wide = innerWidth > 992, copy = $('.intro').getBoundingClientRect(); // on a wide screen the city and the moon stay right of the headline
  city.free = wide ? copy.right / innerWidth : 0; city.arc = wide ? [city.free + 0.06, 0.88 - city.free] : [0.84, 0.08]; city.tall = wide ? 0.78 : 0.58;
  city.resize(w, h); dossier();
  spans = city.districts.map(() => el('span')); names = Array.from({ length: 4 }, () => el('span', '', 'who')); labels.replaceChildren(...spans, ...names);
}

function paint() {
  city.draw(); blit(city, canvas);
  const box = canvas.getBoundingClientRect(), kx = box.width / city.W, ky = box.height / city.PH, white = [255, 255, 255];
  let edge = -99; // folder names on the quay, skipping any that would touch
  city.districts.forEach((d, i) => {
    const s = spans[i], name = d.name.split('/').pop(), mid = (d.x0 + d.x1) / 2 * kx, w = name.length * 7.7 + 12, x = clamp(mid - w / 2, 2, box.width - w), up = d.towers.some(b => b.h > 3) && x > edge;
    s.hidden = !up; if (!up) return; edge = x + w; if (s.textContent !== name) s.textContent = name;
    s.style.transform = `translate(${x}px,${(city.ground + 3) * ky}px)`; s.style.color = css(mix3(d.color, white, 0.45));
  });
  // the people at work, unless they would sit on the headline
  const people = [...city.drones.values()].filter(d => city.t - d.last < 2.4).sort((a, b) => b.last - a.last), taken = [], copy = $('.intro').getBoundingClientRect();
  names.forEach(s => { s.hidden = true; }); let n = 0;
  for (const d of people) {
    if (n === names.length) break; const w = d.name.length * 7.7 + 12, x = clamp(d.x * kx - w / 2, 4, box.width - w - 4), y = d.y * ky - 30;
    if (y < 60 || (x < copy.right - box.left && y < copy.bottom - box.top) || taken.some(q => Math.abs(q[1] - y) < 22 && x < q[0] + q[2] && x + w > q[0])) continue;
    taken.push([x, y, w]); const s = names[n++]; s.hidden = false; if (s.textContent !== d.name) s.textContent = d.name; s.style.transform = `translate(${x}px,${y}px)`; s.style.color = css(mix3(d.col, white, 0.6));
  }
  status();
}

// Each chapter keeps the colour of its own horizon.
const horizon = k => { const { skies: S, tone } = THEMES[root.dataset.theme]; const c = S[k % S.length]; return tone ? [[139, 172, 15], [198, 220, 60]][k % 2] : root.dataset.theme === 'day' ? mix3(c[0], [20, 38, 74], 0.25 + k % 2 * 0.3) : c[2]; };
let heights;
function timeline() {
  const dpr = Math.min(devicePixelRatio || 1, 2), W = Math.round(bars.clientWidth * dpr), H = Math.round(bars.clientHeight * dpr), step = 6 * dpr, n = Math.floor(W / step), ctx = bars.getContext('2d'); if (n < 1) return;
  if (bars.width !== W || bars.height !== H || !heights) {
    bars.width = W; bars.height = H; heights = new Float32Array(n);
    story.play.forEach((c, i) => { heights[clamp(Math.floor(story.time[i] / story.endT * n), 0, n - 1)] += Math.sqrt(c.add + c.del); });
    const m = Math.max(...heights); heights = heights.map(v => Math.sqrt(v / m));
  }
  ctx.clearRect(0, 0, W, H); const line = getComputedStyle(root).getPropertyValue('--line');
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n * story.endT, k = Math.max(0, story.chapters.findLastIndex(c => c.t <= t)), h = Math.max(2 * dpr, heights[i] * H);
    ctx.fillStyle = t <= city.t ? css(horizon(k)) : line; ctx.fillRect(i * step, H - h, step - 2 * dpr, h);
  }
}

function status() {
  const t = city.t, k = story.chapters.findLastIndex(c => c.t <= t), e = city.event, line = $('#commit'), c = city.shown;
  if (k !== current) {
    current = k; const ch = story.chapters[k]; $('#title').textContent = ch ? ch.title : 'Express'; $('#sub').textContent = ch ? ch.sub : 'A public JavaScript project, commit by commit';
    document.querySelectorAll('#chapters button').forEach((b, i) => b.setAttribute('aria-current', i === k));
  }
  const shout = e && t >= e.at && t - e.at < 2.6; line.classList.toggle('event', !!shout);
  if (shout) line.textContent = e.text; else if (c && line.dataset.c !== c.hash + '') line.replaceChildren(el('b', c.author.name), c.msg);
  line.dataset.c = shout ? '' : c ? c.hash : '';
  if (city.last) { $('#stats').textContent = `${fmtDate(city.last.date)}, ${plural(city.next, 'commit')}, ${plural(city.people.size, 'builder')}, ${plural(city.nFiles, 'file')}, ${kilo(city.nLines)} lines`; seek.setAttribute('aria-valuetext', `${fmtDate(city.last.date)}, ${$('#title').textContent}`); }
  if (document.activeElement !== seek || playing) seek.value = t / story.endT * 100;
  timeline();
}

function setPlaying(on) { playing = on; if (on && city.pick !== null) { city.pick = null; dossier(); } $('#play').classList.toggle('paused', !on); $('#play').setAttribute('aria-label', on ? 'Pause' : 'Play'); paint(); }
function pick(id) { setPlaying(false); city.pick = id; dossier(); paint(); }
function walk(step) { const up = city.towers.filter(b => b.h > 1), at = up.findIndex(b => b.id === city.pick); if (up.length) pick(up[(at < 0 ? 0 : at + step + up.length) % up.length].id); }
function setRisk(on) { city.risk = on; $('#risk').setAttribute('aria-pressed', on); $('#hint').textContent = on ? 'Red: one person only. Amber: one person did 80% or more' : 'Click a tower to see who built it'; paint(); }
function setTheme(name) {
  root.dataset.theme = name; $(`.themes [value=${name}]`).checked = true; $('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--ground').trim();
  if (!city) return; city.setTheme(name); paint(); if (scene) { scene.setTheme(name); scene.draw(); blit(scene, lab); } if (postersDrawn) posters();
}

// Who built this tower
function dossier() {
  const box = $('#dossier'); if (city.pick === null) { box.hidden = true; return; }
  const b = city.towers[city.pick], f = city.dossier(b), months = Math.floor(city.idle(b) * 12), risk = city.danger(b), most = f.people[0]?.[1] || 1, move = el('div', undefined, 'move');
  for (const [sign, label, act] of [['←', 'Previous tower', () => walk(-1)], ['→', 'Next tower', () => walk(1)], ['✕', 'Close and carry on', () => { setPlaying(true); canvas.focus({ preventScroll: true }); }]]) { const q = el('button', sign); q.type = 'button'; q.setAttribute('aria-label', label); q.addEventListener('click', () => { act(); box.hidden || box.querySelector(`[aria-label="${label}"]`)?.focus(); }); move.append(q); }
  const row = (name, n, bar) => { const li = el('li'); li.append(el('span', name), el('em', num(n))); if (bar) { const i = el('i'); i.style.cssText = `background:${css(bar)};width:${n / most * 100}%`; li.append(i); } return li; };
  const who = el('ul'), big = el('ul'); who.append(...f.people.slice(0, 5).map(([a, n]) => row(a.name, n, city.hue(a.id)))); big.append(...f.top.map(([p, n]) => row(p.startsWith(b.path + '/') ? p.slice(b.path.length + 1) : p, n)));
  const parts = [move, el('h2', b.path), el('p', `${num(b.lines)} lines in ${plural(f.count, 'file')}, ${plural(f.commits, 'commit')}`)];
  if (f.last) parts.push(el('p', `Last change ${fmtDate(f.last.date)} by ${f.last.author.name}`));
  if (months >= 12) parts.push(el('p', `Untouched for ${months} months`, 'warn')); if (risk) parts.push(el('p', risk === 2 ? 'Only one person has ever changed this' : 'One person made 80% or more of the changes', 'warn'));
  parts.push(el('h3', 'Commits by'), who); if (f.top.length) parts.push(el('h3', 'Lines in the biggest files'), big);
  box.replaceChildren(...parts); box.hidden = false;
}

const towerAt = e => { const b = canvas.getBoundingClientRect(), x = (e.clientX - b.left) / b.width * city.W, y = (e.clientY - b.top) / b.height * city.PH; return city.towers.find(q => q.h > 1 && x >= q.x - 1 && x <= q.x + q.wide + 1 && y > city.ground - q.h - 8 && y < city.ground + 12); };
canvas.addEventListener('pointermove', e => { if (city) canvas.style.cursor = towerAt(e) ? 'pointer' : ''; });
canvas.addEventListener('click', e => { if (!city) return; const hit = towerAt(e); if (hit && city.pick !== hit.id) pick(hit.id); else if (city.pick !== null) setPlaying(true); });
canvas.addEventListener('keydown', e => {
  if (!city) return; const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (step) walk(step); else if (e.key === 'Escape' && city.pick !== null) setPlaying(true);
  else if (e.key === ' ' || e.key === 'Enter') setPlaying(!playing); else if (e.key === 'v') setRisk(!city.risk);
  else if (e.key === 't') { const all = [...document.querySelectorAll('.themes input')]; setTheme(all[(all.findIndex(i => i.checked) + 1) % all.length].value); }
  else return;
  e.preventDefault();
});
$('#play').addEventListener('click', () => city && setPlaying(!playing));
$('#risk').addEventListener('click', () => city && setRisk(!city.risk));
seek.addEventListener('input', () => { if (!city) return; if (city.pick !== null) { city.pick = null; dossier(); } city.seek(Math.min(seek.value / 100, 0.999) * story.endT); paint(); });
document.querySelectorAll('.themes input').forEach(i => { const { skies: [s], tone } = THEMES[i.value]; i.nextElementSibling.style.setProperty('--sw', tone ? 'linear-gradient(#306230 50%, #8bac0f 50%)' : `linear-gradient(${css(s[0])}, ${css(s[1])} 45%, ${css(s[2])})`); i.addEventListener('change', () => setTheme(i.value)); });

// Copy buttons
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-copy]'); if (!b) return; const code = b.previousElementSibling;
  try { await navigator.clipboard.writeText(code.textContent); b.textContent = 'Copied'; }
  catch { getSelection().selectAllChildren(code); b.textContent = 'Selected'; }
  setTimeout(() => { b.textContent = 'Copy'; }, 1600);
});

// ---------- how to read the city ----------
let scene, labVisible = false, again = 0;
function stage() {
  const [w, h] = grid(lab, clamp(lab.clientWidth / 130, 5, 10)); if (scene && scene.W === w && scene.H === h) return;
  const mode = scene?.mode || 'revert'; if (scene) scene.resize(w, h); else { scene = new Lab(story, w, h, root.dataset.theme); scene.tall = 0.72; scene.seek(story.chapters[3].t + 5); }
  act(mode);
}
const tallest = () => scene.towers.reduce((a, b) => b.lines > a.lines ? b : a);
function act(mode) {
  scene.mode = mode; scene.pick = mode === 'tower' ? tallest().id : null; scene.drones.clear(); scene.bolt = null; again = 0;
  document.querySelectorAll('.signs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === mode));
  if (still) { scene.wx = scene.outlook(); perform(); for (let i = 0; i < 5; i++) scene.step(1 / 30); }
  scene.draw(); blit(scene, lab);
}
function perform() {
  const b = tallest(), t = scene.t, m = scene.mode; if (t < again) return;
  if (m === 'revert' || m === 'boom') { scene.beat({ kind: m, text: '' }, { author: { id: 2 } }, b); if (m === 'boom') b.h *= 0.7; again = t + 2.6; }
  else if (m === 'window') { const f = b.files[Math.floor(Math.random() * b.files.length)]; scene.touch[f] = t; b.glow = scene.hue(1); again = t + 0.12; }
  else if (m === 'drone') { const up = scene.towers.filter(q => q.h > 8), id = 1 + Math.floor(hash(Math.floor(t * 10)) * 5); scene.fly({ id, name: '' }, up[Math.floor(Math.random() * up.length)], scene.hue(id)); again = t + 0.7; }
}
document.querySelectorAll('.signs button').forEach(b => b.addEventListener('click', () => { if (scene) act(b.dataset.mode); }));

// ---------- chapters ----------
let postersDrawn = false;
function posters() { // one still per chapter, in that chapter's own sky
  postersDrawn = true; const all = document.querySelectorAll('#chapters canvas'), c = new View(story, ...grid(all[0], all[0].clientWidth / 46), root.dataset.theme); c.tall = 0.5; c.arc = [-1, 0]; // no moon behind the titles
  story.chapters.forEach((ch, i) => { const end = story.chapters[i + 1]?.t ?? story.endT; c.seek(ch.t + Math.max(3.1, (end - ch.t) * 0.7)); c.draw(); blit(c, all[i]); });
}

function frame(now) {
  requestAnimationFrame(frame); if (document.hidden || now - last < 32) return;
  const dt = Math.min(0.1, (now - last) / 1000), run = c => { for (let left = dt; left > 1e-4; left -= 0.05) c.step(Math.min(0.05, left)); }; last = now;
  if (visible && (playing || city.pick !== null)) { if (playing) { run(city); if (city.t > story.endT + 8) city.seek(story.chapters[0].t); } paint(); }
  if (labVisible && scene && !still) { perform(); run(scene); scene.draw(); blit(scene, lab); }
}

try {
  const data = await fetch(new URL('demo.json', import.meta.url)).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
  story = buildStory(unpack(data), { seconds: 100 }); story.side = 0; // side 0: no title cards, so the sky never dims
  fit(); city.seek(story.chapters[2].t + 4); // open on a city that is already standing
  $('#chapters').replaceChildren(...story.chapters.map(c => { const li = el('li'), b = el('button'), d = el('div'); b.type = 'button'; d.append(el('b', c.title), el('span', c.sub)); b.append(el('canvas'), d); b.addEventListener('click', () => { city.seek(c.t); setPlaying(true); $('#city').scrollIntoView(); }); li.append(b); return li; }));
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(canvas);
  new ResizeObserver(() => { fit(); paint(); }).observe(canvas);
  new IntersectionObserver(([e]) => { labVisible = e.isIntersecting; if (labVisible) stage(); }, { rootMargin: '200px' }).observe(lab);
  new ResizeObserver(() => { if (scene) stage(); }).observe(lab);
  const near = new IntersectionObserver(([e]) => { if (e.isIntersecting) { near.disconnect(); posters(); let w = innerWidth; addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; posters(); } }); } }, { rootMargin: '600px' }); near.observe($('#chapters'));
  setPlaying(playing); requestAnimationFrame(frame);
} catch (err) {
  console.error(err); canvas.style.background = 'url(site/img/play.png) center / cover'; $('.deck').hidden = true; document.querySelectorAll('.read, .story').forEach(s => { s.hidden = true; });
}
