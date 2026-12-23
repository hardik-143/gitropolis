// Renders the pictures used by the README and the website, from public repos only.
// node scripts/media.mjs EXPRESS KOA FOLDER_OF_REPOS
import { writeFileSync } from 'node:fs';
import { City } from '../src/city.mjs';
import { pixels, png } from '../src/export.mjs';
import { findRepos, loadMany, loadRepo } from '../src/git.mjs';
import { buildStory, goLive } from '../src/story.mjs';
import { duel, Versus } from '../src/versus.mjs';

const [express, koa, folder] = process.argv.slice(2), img = new URL('../site/img/', import.meta.url);
const save = (name, { w, h, rgb }) => writeFileSync(new URL(name + '.png', img), png(w, h, rgb));
const to = (city, t, warm = 6) => { city.seek(Math.max(0, t - warm)); while (city.t < t) city.step(1 / 30); return city; };
const story = async (repo, opt = {}) => buildStory(await loadRepo(repo, opt), opt), calm = c => { c.wx = { rain: 0, fog: 0, snow: 0 }; return c; };
const biggest = c => c.towers.reduce((a, b) => b.h > a.h ? b : a), size = [120, 34], during = (s, k, after = 6) => s.chapters[k].t + after; // chapter k, once its title card has cleared

// Whole screens
const film = await story(express), main = to(new City(film, ...size), during(film, 2)); save('play', pixels(main, 8));
const explore = calm(to(new City(film, ...size), during(film, 5))); explore.pick = biggest(explore).id; explore.pulse = 0.3; save('explore', pixels(explore, 8));
const small = await story((await findRepos([folder]))[0]), risk = calm(to(new City(small, ...size), during(small, 5))); risk.risk = true; save('risk', pixels(risk, 8));
save('versus', pixels(to(new Versus(duel(await story(koa), await story(express), 60), 121, 34, 'cyberpunk'), 52), 8));
const dirs = await findRepos([folder]), many = buildStory(await loadMany(dirs, { group: 'expressjs' })); save('many', pixels(calm(to(new City(many, ...size), during(many, 6))), 8));
const live = await story(koa), last = live.play.at(-1); goLive(live, 10, new Set(live.play.slice(0, -1).map(c => c.hash))); save('live', pixels(to(new City(live, ...size, 'diwali'), 11.6, 1.6), 8));
const posterStory = await story(express); posterStory.poster = true; const poster = new City(posterStory, 200, 57); poster.seek(posterStory.endT); save('poster', pixels(calm(poster), 8));

const card = await story(express, { title: 'gitropolis' }); card.poster = true; card.tagline = 'your git history, as a city'; const og = new City(card, 100, 26); og.seek(card.endT); save('social', pixels(calm(og), 12));

// Close-ups: a window of cols x rows terminal cells around one spot
const crop = (name, city, cx, cy, cols = 30, rows = 14) => {
  const p = pixels(city, 8), x0 = Math.max(0, Math.min(city.W - cols, Math.round(cx - cols / 2))) * 8, y0 = Math.max(0, Math.min(city.H - 4 - rows, Math.round(cy - rows / 2))) * 16, w = cols * 8, h = rows * 16, out = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) p.rgb.copy(out, y * w * 3, ((y0 + y) * p.w + x0) * 3, ((y0 + y) * p.w + x0 + w) * 3);
  save('read-' + name, { w, h, rgb: out });
};
const close = (t = during(quiet, 1, 8)) => { const c = calm(to(new City(quiet, ...size), t)); c.event = null; return c; }, quiet = await story(express); quiet.events = new Map(); quiet.chapters.forEach(c => { c.title = ''; c.sub = ''; });
const roof = (c, b) => (c.ground - b.h) / 2;
{ const c = close(), b = biggest(c); c.drones.clear(); c.parts = []; crop('tower', c, b.x + b.wide / 2, roof(c, b) + 6); }
{ const c = close(), b = biggest(c); c.drones.clear(); c.parts = []; b.files.forEach((f, i) => { if (i % 3 === 0) c.touch[f] = c.t - (i % 5) * 0.4; }); b.hot = c.t; b.glow = c.hue(1); crop('window', c, b.x + b.wide / 2, roof(c, b) + 5, 20, 9); }
{ const c = close(), b = biggest(c); c.drones.clear(); c.parts = []; c.fly({ id: 3, name: 'you' }, b, c.hue(3)); for (let i = 0; i < 24; i++) { for (const d of c.drones.values()) if (d.id === 3) d.last = c.t; else c.drones.delete(d.id); const k = c.next; c.step(1 / 30); c.next = k; } crop('drone', c, b.x + b.wide / 2, roof(c, b)); }
const beat = (kind, wait) => { const c = close(), b = biggest(c); c.drones.clear(); c.parts = []; c.beat({ kind, text: '' }, { author: { id: 2 } }, b); for (let i = 0; i < wait; i++) c.step(1 / 30); c.event = null; c.drones.clear(); return [c, b]; };
{ const [c, b] = beat('revert', 4); crop('revert', c, b.x + b.wide / 2, roof(c, b) - 1); }
{ const [c, b] = beat('boom', 9); crop('demolish', c, b.x + b.wide / 2, roof(c, b) + 2); }
{ const c = close(), b = biggest(c); c.drones.clear(); c.wx = { rain: 1, fog: 0, snow: 0 }; crop('rain', c, b.x + b.wide / 2, roof(c, b) + 5); }
{ const c = close(), b = biggest(c); c.drones.clear(); for (const q of c.towers) q.at = c.now() - 2.6 * 31557600e3; crop('vines', c, b.x + b.wide / 2, c.ground / 2 - 4); }
{ const c = close(), b = biggest(c); c.drones.clear(); c.wx = { rain: 0, fog: 0, snow: 1 }; crop('snow', c, b.x + b.wide / 2, roof(c, b) + 5); }
