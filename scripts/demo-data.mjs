// Packs one repo's history into a small JSON file the website can play. Emails are left out.
// node scripts/demo-data.mjs REPO site/demo.json
import { writeFileSync } from 'node:fs';
import { loadRepo } from '../src/git.mjs';
const [repo, out] = process.argv.slice(2), r = await loadRepo(repo), index = (list, map = new Map()) => v => { if (!map.has(v)) { map.set(v, list.length); list.push(v); } return map.get(v); };
const people = [], emails = [], paths = [], who = index(people), mail = index(emails), path = index(paths);
const commits = r.commits.map(c => [who(c.name), mail(c.email), c.date / 1000, c.hour, c.day, c.msg.slice(0, 90), c.changes.flatMap(h => [path(h.path), h.add, h.del, h.dead ? 1 : 0, h.from ? path(h.from) : -1])]);
writeFileSync(out, JSON.stringify({ name: r.name, branch: r.branch, tags: r.tags, people, paths, commits, actual: [...r.actual].map(([p, n]) => [path(p), n]) }));
