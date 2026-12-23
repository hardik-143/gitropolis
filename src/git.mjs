// Reads history out of git. Read-only: log, diff, rev-parse and friends.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { clean, hash } from './util.mjs';

const NOISE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|Gemfile\.lock|composer\.lock|poetry\.lock|node_modules\/.*|dist\/.*|\.next\/.*|.*\.min\.(js|css)|.*\.map)$/;

export function git(repo, args) {
  return new Promise((ok, fail) => {
    const p = spawn('git', ['-C', repo, '-c', 'core.quotepath=off', '-c', 'log.showSignature=false', ...args]);
    const out = []; let err = '';
    p.stdout.on('data', d => out.push(d));
    p.stderr.on('data', d => { err += d; });
    p.on('error', fail);
    p.on('close', c => c ? fail(new Error(err.trim() || `git exited with ${c}`)) : ok(Buffer.concat(out).toString('utf8')));
  });
}

export function parseLog(raw) {
  const commits = [];
  for (const chunk of raw.split('\x01').slice(1)) {
    const f = chunk.split('\x02');
    const c = { hash: f[0], name: clean(f[1]) || 'unknown', email: f[2].toLowerCase(), hour: +f[3].slice(11, 13), day: f[3].slice(0, 10), key: f.slice(2, 4).join() + f[5], date: Date.parse(f[4]), msg: clean(f[5]), changes: [] };
    const dead = new Set(), tok = f.slice(6).join('\x02').split('\0');
    for (let i = 0; i < tok.length; i++) {
      const t = tok[i].replace(/^\n+/, '');
      if (t[0] === ':') {
        const st = t.split(' ').pop()[0];
        const path = tok[++i];
        if (st === 'R' || st === 'C') i++;
        if (st === 'D') dead.add(path);
        continue;
      }
      const m = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(t);
      if (!m) continue;
      let path = m[3], from = null;
      if (!path) { from = tok[++i]; path = tok[++i]; }
      if (NOISE.test(path)) continue;
      c.changes.push({ path, from, add: +m[1] || 0, del: +m[2] || 0, dead: dead.has(path) });
    }
    commits.push(c);
  }
  return commits;
}

// Name -> commit. Falls back to the remote copy when there is no local branch.
async function findBranch(repo, name) {
  for (const ref of [`refs/heads/${name}`, `refs/remotes/${name}`, `refs/remotes/origin/${name}`, `refs/tags/${name}`]) {
    const sha = await git(repo, ['rev-parse', '--verify', '--quiet', ref + '^{commit}']).catch(() => '');
    if (sha) return sha.trim();
  }
  throw new Error(`No branch called "${clean(name)}" here. If it is new on the remote, run git fetch first.`);
}

// A folder that is not a repo stands for every repo inside it. Extra clones of one remote are skipped.
export async function findRepos(paths, log = () => {}) {
  const found = [];
  const walk = (dir, depth) => {
    let items; try { items = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (items.some(e => e.name === '.git')) return void found.push(dir);
    if (depth) for (const e of items) if (e.isDirectory() && e.name[0] !== '.' && e.name !== 'node_modules') walk(join(dir, e.name), depth - 1);
  };
  for (const p of paths) {
    const top = await git(p, ['rev-parse', '--show-toplevel']).catch(() => '');
    if (top) found.push(top.trim()); else walk(resolve(p), 3);
  }
  const best = new Map();
  await Promise.all([...new Set(found)].map(async dir => {
    const [url, date] = await Promise.all([git(dir, ['remote', 'get-url', 'origin']).catch(() => ''), git(dir, ['log', '-1', '--format=%ct']).catch(() => '')]);
    if (!date.trim()) return; // no commits yet
    const id = url.trim().toLowerCase().replace(/^\w+:\/\//, '').replace(/^[^@/]*@/, '').replace(':', '/').replace(/\.git$/, '') || dir, old = best.get(id);
    if (old) log(`Skipping a second clone: ${basename(old.date >= +date ? dir : old.dir)}`);
    if (!old || +date > old.date) best.set(id, { dir, date: +date });
  }));
  if (!best.size) throw new Error(`No git repo with commits in ${paths.join(', ')}`);
  return [...best.values()].map(b => b.dir).sort();
}

// Many repos, one city: each repo becomes a district.
export async function loadMany(dirs, opt = {}, log = () => {}) {
  if (dirs.length === 1) return loadRepo(dirs[0], opt);
  const todo = [...dirs.keys()], repos = []; let done = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { // 4 at a time: git log is heavy
    while (todo.length) { const i = todo.shift(); repos[i] = await loadRepo(dirs[i], opt); log(`Reading git history... ${++done} of ${dirs.length} repos`); }
  }));
  const names = new Set(), actual = new Map(), commits = [], tags = [];
  for (const r of repos) {
    let name = r.name; for (let k = 2; names.has(name); k++) name = `${r.name}-${k}`; names.add(name);
    const pre = name + '/'; let at = 0;
    for (const [p, n] of r.actual) actual.set(pre + p, n);
    for (const c of r.commits) { c.date = at = Math.max(at, c.date); c.id = pre + c.hash; for (const ch of c.changes) { ch.path = pre + ch.path; if (ch.from) ch.from = pre + ch.from; } commits.push(c); }
    for (const t of r.tags) tags.push({ date: t.date, name: `${name} ${t.name}` });
  }
  commits.sort((a, b) => a.date - b.date);
  // Forked repos share early commits: they still build each city block, but count once.
  const seen = new Set(); for (const c of commits) { c.copy = seen.has(c.hash) || seen.has(c.key); seen.add(c.hash).add(c.key); }
  return { ...repos[0], name: opt.group || 'all repos', branch: '', repos: repos.length, commits, tags, actual };
}

export async function loadRepo(repo, { branch, all } = {}) {
  const base = branch ? await findBranch(repo, branch) : 'HEAD';
  const refs = all ? [base, '--branches', '--remotes'] : [base];
  const fmt = '--format=%x01%H%x02%aN%x02%aE%x02%aI%x02%cI%x02%s%x02';
  const empty = (await git(repo, ['hash-object', '-t', 'tree', '/dev/null'])).trim();
  const [raw, tags, top, tree, current, loose, me] = await Promise.all([
    git(repo, ['log', '--reverse', '--no-merges', '--raw', '--numstat', '--find-renames', '-z', fmt, ...refs, '--']),
    git(repo, ['for-each-ref', 'refs/tags', '--format=%(creatordate:unix) %(refname:short)']),
    git(repo, ['rev-parse', '--show-toplevel']).catch(() => repo),
    git(repo, ['diff', '--numstat', '--no-renames', '-z', empty, base, '--']),
    git(repo, ['branch', '--show-current']),
    all ? git(repo, ['rev-list', '--no-merges', '--branches', '--remotes', '--not', base, '--']) : '',
    git(repo, ['config', 'user.email']).catch(() => ''),
  ]);
  let commits = parseLog(raw);
  if (all) {
    // A rebase or cherry-pick keeps author, time and message: play such copies once, preferring the merged one.
    const extra = new Set(loose.split('\n').filter(Boolean)), seen = new Set(commits.filter(c => !extra.has(c.hash)).map(c => c.key));
    commits = commits.filter(c => {
      c.unmerged = extra.has(c.hash);
      if (!c.unmerged) return true;
      if (seen.has(c.key)) return false;
      seen.add(c.key); return true;
    });
  }
  return {
    me: me.trim().toLowerCase(), branch: clean(branch || current) || 'detached HEAD', all: !!all,
    name: clean(basename(top.trim())),
    commits,
    actual: new Map(tree.split('\0').filter(Boolean).map(l => { const [add, , path] = l.split('\t'); return [path, +add || 0]; })),
    tags: tags.trim().split('\n').filter(Boolean).map(l => ({ date: +l.split(' ')[0] * 1000, name: clean(l.slice(l.indexOf(' ') + 1)) })),
  };
}
