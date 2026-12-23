#!/usr/bin/env node
// gitropolis: watch a git repo grow as a neon city, in your terminal.
// folder = tower, file = window, author = drone. No dependencies, nothing leaves your machine.
import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { City } from './src/city.mjs';
import { findRepos, git, loadMany } from './src/git.mjs';
import { buildStory, goLive } from './src/story.mjs';
import { NAMES } from './src/themes.mjs';
import { clamp, clean } from './src/util.mjs';

const HELP = `gitropolis [repo or folder of repos ...] [options]
  --author NAME      only this person's commits ("me" = your git email; join spellings with commas)
  --versus REPO      race two repos side by side
  --live             show today's city and watch for new commits
  --sprint [14]      short film of the last N days
  --theme NAME       ${NAMES.join(', ')}
  --risk             red = only one person ever changed it, amber = one person did 80%+
  --poster FILE.png  save one 4K picture of the final city
  --mute             export without sound
  --branch NAME      play this branch (default: the one checked out)
  --all              play every branch together, unmerged work included
  --year 2026        only play one year (the city starts as it stood on 1 Jan)
  --since YYYY-MM-DD only play from this date
  --seconds 90       length of the main story
  --export FILE      save as .mp4 (1920x1080) or .gif (needs ffmpeg)
  --private          hide people, messages, and repo, branch, folder and file names
  --title TEXT       show this instead of the repo name
  --frame N          print one frame at N seconds and exit
  --size 160x48      frame size (with --frame or --export)
Keys: space pause and explore (left/right picks a tower)   left/right chapter   up/down speed
      t theme   v risk view   e ending   r restart   q quit`;

// ---------- terminal ----------
const ids = story => new Set(story.play.map(c => c.id || c.hash));

function player(city, opt, watch) {
  const story = city.s;
  const out = process.stdout, size = () => [Math.max(40, out.columns || 80), Math.max(16, out.rows || 24)];
  let prev = null, paused = false, speed = 1, busy = false, last = performance.now(), noteUntil = 0;
  // After each frame the terminal is asked for its cursor position. It answers once it has worked through the frame, so the next one waits for that
  // and frames never pile up. A terminal that stays slow gets fewer colour updates (slack); one that never answers is not waited for.
  let left = null, sentAt = 0, waiting = false, answers = true, slow = 0, slack = 0, fresh = true;
  const answered = () => { if (!waiting) return; waiting = false; if (left) return left(); answers = true; slow = !fresh && performance.now() - sentAt > 45 ? slow + 1 : 0; fresh = false; if (slow >= 3 && slack < 8) { slack += 4; slow = 0; } };
  const say = m => { city.note = m; noteUntil = performance.now() + 1200; };
  const quit = (code = 0) => { clearInterval(timer); clearTimeout(poll); const end = () => { try { process.stdin.setRawMode(false); } catch {} process.exit(code); };
    out.write('\x1b[?2026l\x1b[0m\x1b[?7h\x1b[?25h\x1b[?1049l', () => { if (!waiting) return end(); left = end; setTimeout(end, 500); }); }; // a late answer must not land in the shell
  out.write('\x1b[?1049h\x1b[?25l\x1b[?7l\x1b[2J');
  out.on('drain', () => { busy = false; });
  out.on('resize', () => { city.resize(...size()); prev = null; fresh = true; out.write('\x1b[0m\x1b[2J'); });
  process.stdin.setRawMode(true); process.stdin.resume();
  const chapter = d => { if (city.s.live) return; const marks = [0, ...story.chapters.map(c => c.t), story.endT]; let k = marks.findLastIndex(m => m <= city.t + 0.01); if (d < 0 && city.t - marks[k] > 1.5) d = 0; city.seek(marks[clamp(k + d, 0, marks.length - 1)]); };
  process.stdin.on('data', b => {
    const raw = b.toString(), k = raw.replace(/\x1b\[\d+;\d+R/g, ''); if (k !== raw) answered(); if (!k) return;
    if (k === 'q' || k === '\x03' || k === '\x1b') quit();
    else if (k === ' ') {
      paused = !paused; city.pick = null; say(paused ? 'paused   ←→ explore towers   space resume' : 'playing');
      if (paused) { noteUntil = Infinity; if (city.towers) city.pick = city.towers.reduce((a, b) => b.hot > a.hot || (b.hot === a.hot && b.h > a.h) ? b : a).id; }
    }
    else if (paused && city.pick !== null && (k === '\x1b[C' || k === '\x1b[D')) { // next tower that is standing
      const n = city.towers.length, d = k === '\x1b[C' ? 1 : n - 1; let i = city.pick; do i = (i + d) % n; while (city.towers[i].h < 1 && i !== city.pick); city.pick = i;
    }
    else if (k === 't') { city.setTheme(NAMES[(NAMES.indexOf(city.themeName) + 1) % NAMES.length]); if (!paused) say(`theme: ${city.themeName}`); }
    else if (k === 'v') city.risk = !city.risk;
    else if (k === '\x1b[C') chapter(1); else if (k === '\x1b[D') chapter(-1);
    else if (k === '\x1b[A' || k === '\x1b[B') { speed = clamp(speed * (k === '\x1b[A' ? 2 : 0.5), 0.25, 8); say(`speed ${speed}x`); }
    else if (k === 'e' && !city.s.live) { city.pick = null; city.seek(story.endT); } else if (k === 'r' && !city.s.live) { city.pick = null; city.seek(0); }
  });
  let poll, seen = null;
  const look = async () => {
    try {
      const now = await watch.signature();
      if (seen !== null && now !== seen) {
        const next = await watch.load(); goLive(next, city.t, ids(city.s));
        city.s = next; city.layout(); city.hist = null; city.seek(city.t);
      }
      seen = now;
    } catch { /* repo busy (rebase, gc): try again next time */ }
    poll = setTimeout(look, 3000);
  };
  if (watch) look();
  for (const sig of ['SIGTERM', 'SIGHUP']) process.on(sig, () => quit());
  process.on('uncaughtException', e => { out.write('\x1b[?2026l\x1b[0m\x1b[?7h\x1b[?25h\x1b[?1049l'); console.error(e); process.exit(1); });
  const timer = setInterval(() => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!paused) for (let left = dt * speed; left > 1e-4; left -= 0.05) city.step(Math.min(0.05, left));
    if (now > noteUntil) city.note = null;
    if (waiting && now - sentAt > 1000) { waiting = false; answers = false; }
    if (busy || waiting) return; // slow terminal: drop frames, keep time
    city.draw(); const [s, n] = city.encode(prev, slack); prev = n; sentAt = performance.now(); waiting = answers;
    busy = !out.write('\x1b[?2026h' + s + '\x1b[?2026l' + (answers ? '\x1b[6n' : ''));
  }, 33);
}

async function main(argv) {
  const opt = {}, paths = [];
  const need = (v, ok, flag) => { if (!ok) throw new Error(`Bad value for ${flag}: ${v}`); return v; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') return console.log(HELP);
    if (a === '--all') opt.all = true;
    else if (a === '--private') opt.private = true;
    else if (a === '--title') opt.title = need(argv[++i], clean(argv[i] || ''), a);
    else if (a === '--export') opt.export = need(argv[++i], argv[i] && argv[i][0] !== '-', a);
    else if (a === '--branch') opt.branch = need(argv[++i], argv[i] && argv[i][0] !== '-', a);
    else if (a === '--year') { const y = need(argv[++i], /^\d{4}$/.test(argv[i]), a); opt.since = +new Date(+y, 0, 1); opt.until = +new Date(+y + 1, 0, 1); }
    else if (a === '--sprint') { const n = /^\d+$/.test(argv[i + 1]) ? +argv[++i] : 14; opt.since = +new Date(new Date().setHours(0, 0, 0, 0)) - n * 864e5; opt.seconds ||= 20; }
    else if (a === '--author') opt.author = need(argv[++i], argv[i] && argv[i][0] !== '-', a);
    else if (a === '--versus') opt.versus = need(argv[++i], argv[i] && argv[i][0] !== '-', a);
    else if (a === '--poster') opt.poster = need(argv[++i], /\.png$/i.test(argv[i] || ''), a);
    else if (a === '--theme') opt.theme = need(argv[++i], NAMES.includes(argv[i]), a + ` (pick from ${NAMES.join(', ')})`);
    else if (a === '--live') opt.live = true;
    else if (a === '--risk') opt.risk = true;
    else if (a === '--mute') opt.mute = true;
    else if (a === '--since') opt.since = need(Date.parse(argv[++i] + 'T00:00'), !isNaN(Date.parse(argv[i] + 'T00:00')), a);
    else if (a === '--seconds') opt.seconds = need(+argv[++i], +argv[i] >= 10, a);
    else if (a === '--frame') opt.frame = need(+argv[++i], +argv[i] >= 0, a);
    else if (a === '--size') opt.size = need(argv[++i], /^\d+x\d+$/.test(argv[i]), a).split('x').map(Number);
    else if (a[0] === '-') throw new Error(`Unknown option ${a}\n\n${HELP}`);
    else paths.push(a);
  }
  const tty = process.stderr.isTTY, log = m => tty && process.stderr.write(`\r\x1b[K${m}`), note = m => { log(''); console.error(m); };
  const show = !opt.export && !opt.poster && opt.frame === undefined;
  if (show && !(process.stdout.isTTY && process.stdin.isTTY)) throw new Error('gitropolis needs an interactive terminal (or use --frame, --export, --poster).');
  if (opt.versus && (opt.live || opt.poster)) throw new Error('--versus does not combine with --live or --poster.');
  if (opt.live && !show) throw new Error('--live only works in the terminal.');
  if (!paths.length) paths.push('.');
  const gif = /\.gif$/i.test(opt.export || ''); if (opt.export || opt.versus) opt.seconds ||= gif ? 20 : 60;
  log('Reading git history...');
  const dirs = await findRepos(paths, note); if (dirs.length > 1) opt.group = clean(basename(resolve(paths[0]))) || 'all repos';
  if (opt.versus && dirs.length > 1) throw new Error('--versus compares two single repos.');
  const load = async () => buildStory(await loadMany(dirs, opt, log), opt);
  let story = await load();
  if (opt.versus) {
    const { duel, Versus } = await import('./src/versus.mjs'), other = await findRepos([opt.versus], note);
    if (other.length > 1) throw new Error('--versus compares two single repos.');
    story = duel(story, buildStory(await loadMany(other, opt), opt), opt.seconds, opt.private); story.make = Versus;
  }
  log('');
  const make = (cols, rows) => { const c = new (story.make || City)(story, cols, rows, opt.theme); c.risk = !!opt.risk; return c; };
  if (opt.poster) {
    const { savePoster } = await import('./src/export.mjs'); story.poster = true;
    const city = make(...(opt.size || [320, 90])); city.seek(story.endT);
    return console.log(`Saved ${resolve(opt.poster)}  ${savePoster(city, resolve(opt.poster))}`);
  }
  if (opt.export) {
    const { exportFilm } = await import('./src/export.mjs'), done = await exportFilm(make(...(opt.size || (gif ? [120, 34] : [160, 45]))), resolve(opt.export), log, opt.mute);
    log(''); return console.log(`Saved ${resolve(opt.export)}  ${done.size}, ${Math.round(done.seconds)}s, ${done.mb.toFixed(1)} MB`);
  }
  if (show) {
    if (opt.live) goLive(story, 10);
    const city = make(Math.max(40, process.stdout.columns || 80), Math.max(16, process.stdout.rows || 24)); if (opt.live) city.seek(10);
    const signature = async () => (await Promise.all(dirs.map(async d => await git(d, ['rev-parse', 'HEAD']) + (opt.all || opt.branch ? await git(d, ['for-each-ref', '--format=%(objectname) %(refname)']) : '')))).join();
    return player(city, opt, opt.live ? { signature, load } : null);
  }
  const city = make(...(opt.size || [160, 48]));
  city.seek(Math.max(0, opt.frame - 8)); while (city.t < opt.frame) city.step(1 / 30);
  city.draw(); process.stdout.write(city.encode(null)[0] + '\x1b[0m\n');
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch(e => { console.error('gitropolis: ' + e.message); process.exit(1); });
