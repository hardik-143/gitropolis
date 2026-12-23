// node test.mjs : builds a tiny throwaway repo and checks the numbers and the safety of the output.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { City } from './src/city.mjs';
import { findRepos, loadMany, loadRepo } from './src/git.mjs';
import { buildStory, goLive, planCity, TITLES } from './src/story.mjs';
import { NAMES } from './src/themes.mjs';
import { duel, Versus } from './src/versus.mjs';
import { savePoster } from './src/export.mjs';
import { soundtrack } from './src/sound.mjs';

// Wide terminal, evenly spread repo: folders that only split into slivers must stay whole, not all fall into "misc".
{
  const even = Array.from({ length: 400 }, (_, i) => ({ path: `f${i % 10}/s${i}/a.js`, lines: 10, peak: 10, touches: 1 }));
  const names = planCity(even, 318).flatMap(d => d.towers.map(t => t.path)).sort();
  assert.deepEqual(names, Array.from({ length: 10 }, (_, i) => `f${i}`));
  // One big subfolder gets its own tower; its tiny neighbours share the parent's. Every file lands in exactly one tower.
  const mixed = [{ path: 'src/big/a.js', lines: 900, peak: 900, touches: 300 }, ...Array.from({ length: 200 }, (_, i) => ({ path: `src/s${i}/a.js`, lines: 1, peak: 1, touches: 1 }))];
  const towers = planCity(mixed, 318).flatMap(d => d.towers);
  assert.deepEqual(towers.map(t => [t.path, t.files.length]).sort(), [['src', 200], ['src/big', 1]]);
  assert.deepEqual(towers.flatMap(t => t.files).sort((a, b) => a - b), mixed.map((_, i) => i));
}

const dir = mkdtempSync(join(tmpdir(), 'gitropolis-')), hub = mkdtempSync(join(tmpdir(), 'gitropolis-hub-'));
const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=Ann Lee', '-c', 'user.email=a@x.io', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a]);
const save = (f, n) => writeFileSync(join(dir, f), Array.from({ length: n }, (_, i) => `line ${i}`).join('\n') + '\n');
try {
  git('init', '-q'); mkdirSync(join(dir, 'src'));
  save('src/a.js', 10); save('src/b.js', 5); save('yarn.lock', 900); git('add', '.'); git('commit', '-qm', 'first');
  git('mv', 'src/a.js', 'src/new name.js'); git('commit', '-qm', 'rename');
  git('rm', '-q', 'src/b.js'); git('commit', '-qm', 'evil \x1b[2J\x1b]0;pwned\x07 text');
  save('src/new name.js', 14); git('commit', '-qam', 'Revert "x"');

  const s = buildStory(await loadRepo(dir)), city = new City(s, 80, 24);
  assert.equal(s.play.length, 4);
  city.seek(1e6);
  assert.equal(city.nFiles, 1, 'rename and delete leave one file, lockfile ignored');
  assert.equal(city.nLines, 14);
  assert.equal(s.stats.reverts, 1);
  city.seek(0); while (city.t < s.endT + 8) city.step(0.05);
  assert.equal(city.nLines, 14, 'playing gives the same result as seeking');
  { // A looser screen never drifts further from the exact picture than the slack allows, and it sends less.
    const at = city.t; let loose = null, exact = null, a = 0, b = 0;
    for (let i = 0; i < 30; i++) {
      city.step(1 / 30); city.draw(); const x = city.encode(exact), y = city.encode(loose, 8); exact = x[1]; loose = y[1]; a += x[0].length; b += y[0].length;
      assert.deepEqual(loose.chr, exact.chr);
      for (const c of ['fg', 'bg']) exact[c].forEach((v, k) => { for (const s of [16, 8, 0]) if (v >= 0) assert.ok(Math.abs((v >> s & 255) - (loose[c][k] >> s & 255)) <= 8); });
    }
    assert.ok(b < a); city.seek(at);
  }
  city.draw(); const out = city.encode(null)[0];
  assert.ok(!/\x1b(?!\[[\d;]*[Hm])|\x07/.test(out), 'only cursor and colour codes reach the terminal');
  // branches: one unmerged commit on "side", plus a cherry-picked copy that must count once
  git('checkout', '-qb', 'side'); save('src/side.js', 7); git('add', '.'); git('commit', '-qm', 'side work');
  save('src/copied.js', 3); git('add', '.'); git('commit', '-qm', 'copied');
  git('rm', '-q', 'src/new name.js'); git('commit', '-qm', 'side deletes main work'); git('checkout', '-q', '-'); git('cherry-pick', 'side~1');
  const end = async o => { const st = buildStory(await loadRepo(dir, o)), c = new City(st, 80, 24); c.seek(1e6); return [st.play.length, c.nFiles, c.nLines]; };
  assert.deepEqual(await end(), [5, 2, 17]);
  assert.deepEqual(await end({ branch: 'side' }), [7, 2, 10]);
  assert.deepEqual(await end({ all: true }), [7, 3, 24], 'copy counted once, unmerged delete does not demolish');
  await assert.rejects(loadRepo(dir, { branch: 'nope' }), /No branch called/);
  // private mode: nothing identifying is ever drawn
  const hid = new City(buildStory(await loadRepo(dir), { private: true, seconds: 20 }), 160, 45), drawn = new Set(), put = hid.text;
  hid.text = function (x, y, str, ...rest) { drawn.add(str); return put.call(this, x, y, str, ...rest); };
  while (hid.t < hid.s.endT + 6) { hid.step(0.05); hid.draw(); }
  const all = [...drawn].join('\n');
  assert.ok(/Builder 1/.test(all) && /commits/.test(all));
  for (const secret of ['Ann', 'Lee', 'evil', 'rename', 'first\n', 'src', '.js', 'Revert "', 'side', s.name, s.scope]) assert.ok(!all.includes(secret), `private mode leaked: ${secret}`);
  // two people, a fork, and a folder of repos
  const as = (name, email, date, ...a) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { env: { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, ...(date && { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }) } });
  mkdirSync(join(dir, 'lib')); save('lib/c.js', 6); git('add', '.'); as('Bob Ray', 'b@x.io', '', 'commit', '-qm', 'bob one');
  save('lib/c.js', 8); as('Ray Bob', 'bob@home.io', '', 'commit', '-qam', 'bob two');
  const bob = buildStory(await loadRepo(dir), { author: 'ray' }), bc = new City(bob, 120, 34); bc.seek(1e6);
  assert.equal(bob.play.length, 2, 'same name in another order is one person');
  assert.deepEqual([bc.nFiles, bc.nLines], [3, 25], 'other people still shape the city');
  await assert.rejects(async () => buildStory(await loadRepo(dir), { author: 'zed' }), /Nobody matches/);
  const lib = bc.towers.find(b => b.path === 'lib'), src = bc.towers.find(b => b.path === 'src');
  assert.equal(bc.danger(lib), 2, 'only Bob touched lib');
  assert.equal(bc.dossier(lib).commits, 2); assert.equal(bc.dossier(lib).people[0][1], 2);
  lib.at = Date.now() - 2 * 31557600e3; assert.ok(bc.idle(lib) > 1.9 && bc.idle(src) < 0.1);
  for (const name of NAMES) for (const wx of ['rain', 'fog', 'snow']) { bc.setTheme(name); bc.wx = { rain: 0, fog: 0, snow: 0, [wx]: 1 }; bc.risk = true; bc.pick = lib.id; bc.draw(); assert.ok(!/NaN|undefined/.test(bc.encode(null)[0]), name); }

  execFileSync('git', ['clone', '-q', dir, join(hub, 'one')]); execFileSync('git', ['clone', '-q', dir, join(hub, 'two')]);
  assert.equal((await findRepos([hub])).length, 1, 'two clones of one remote count once');
  execFileSync('git', ['-C', join(hub, 'two'), 'remote', 'remove', 'origin']);
  const pair = await findRepos([hub]), many = buildStory(await loadMany(pair)), mc = new City(many, 120, 34); mc.seek(1e6);
  assert.equal(pair.length, 2); assert.equal(many.play.length, 7, 'shared history counts once');
  assert.deepEqual([mc.nFiles, mc.nLines], [6, 50], 'but both forks are fully built');

  // versus, live, poster, sound
  const fight = new Versus(duel(buildStory(await loadRepo(dir)), buildStory(await loadRepo(pair[0]), {}), 20), 121, 34, 'day');
  assert.ok(fight.two.every(c => c.themeName === 'day'));
  while (fight.t < 34) fight.step(0.05); fight.draw(); assert.equal(fight.score().a, fight.score().b, 'a repo ties with itself');
  const before = buildStory(await loadRepo(dir)), have = new Set(before.play.map(c => c.hash)); goLive(before, 10);
  save('lib/live.js', 9); git('add', '.'); git('commit', '-qm', 'live one');
  const after = buildStory(await loadRepo(dir)); assert.equal(goLive(after, 10, have), 1);
  const lc = new City(after, 120, 34); lc.seek(10); assert.equal(lc.nFiles, 3); while (lc.t < 12) lc.step(0.05); assert.deepEqual([lc.nFiles, lc.nLines], [4, 34], 'the new commit flew in'); lc.draw();
  const ps = buildStory(await loadRepo(dir)); ps.poster = true; const pc = new City(ps, 80, 30); pc.seek(ps.endT);
  assert.equal(savePoster(pc, join(hub, 'p.png')), '960x720'); assert.throws(() => savePoster(pc, join(hub, 'p.png')), /already exists/);
  const wav = soundtrack(6, ['revert', 'boom', 'join', 'rise', 'night', 'firework', 'tick'].map((kind, i) => ({ kind, t: i * 0.6, x: 0 })), [{ t: 0 }, { t: 3 }]);
  let peak = 0; for (let i = 44; i < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i))); assert.ok(peak > 20000 && peak < 32000, 'loud enough, never clips');

  for (const x of TITLES) assert.ok(/^[A-Za-z0-9 ]{3,26}$/.test(x), `title must suit the pixel font: ${x}`);
  assert.ok(s.chapters.every(c => c.title && c.sub));
  console.log('ok,', new Set(TITLES).size, 'titles');
} finally { for (const d of [dir, hub]) rmSync(d, { recursive: true, force: true }); }
