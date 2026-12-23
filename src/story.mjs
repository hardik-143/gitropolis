// Turns commits into a story: chapters, events, weather, stats and the city plan.
import { clamp, clean, cut, hash, kilo, num, plural } from './util.mjs';

// Same person = same email, or same name in any order ("Ann Lee" is "Lee Ann").
function meet(commits) {
  const up = new Map(), root = k => { while (up.get(k) !== k) { up.set(k, up.get(up.get(k))); k = up.get(k); } return k; };
  const keys = c => ['e' + c.email, 'n' + c.name.toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter(Boolean).sort().join(' ')];
  for (const c of commits) { const [a, b] = keys(c); for (const k of [a, b]) if (!up.has(k)) up.set(k, k); up.set(root(a), root(b)); }
  const people = new Map();
  for (const c of commits) {
    const k = root(keys(c)[0]); let a = people.get(k);
    if (!a) people.set(k, a = { id: people.size, commits: 0, first: -1, names: {}, emails: new Set() });
    a.names[c.name] = (a.names[c.name] || 0) + 1; a.emails.add(c.email); c.author = a;
  }
  const full = n => n.includes(' ') ? 1 : 0;
  for (const a of people.values()) a.name = Object.keys(a.names).sort((x, y) => full(y) - full(x) || a.names[y] - a.names[x])[0];
  return [...people.values()];
}

// "me", part of a name or email, or several joined with commas (all treated as one person).
function pickAuthor(authors, query, myEmail) {
  const out = new Set();
  for (const q of query.toLowerCase().split(',').map(x => x.trim()).filter(Boolean)) {
    const hit = q === 'me' ? authors.filter(a => a.emails.has(myEmail)) : authors.filter(a => Object.keys(a.names).some(n => n.toLowerCase().includes(q)) || [...a.emails].some(e => e.includes(q)));
    const list = (hit.length ? hit : authors).map(a => a.name).slice(0, 12).join(', ');
    if (!hit.length) throw new Error(`Nobody matches "${q}". People here: ${list}`);
    if (hit.length > 1) throw new Error(`"${q}" matches ${hit.length} people: ${list}. Be more exact, or join them with commas if they are one person.`);
    out.add(hit[0]);
  }
  if (!out.size) throw new Error('--author needs a name');
  return out;
}

// Weather from the calendar: rain when fixes pile up, fog when it goes quiet, snow in December.
function forecast(play) {
  const fix = play.map(c => /\b(fix|bug|hotfix)/i.test(c.msg) ? 1 : 0), usual = fix.reduce((a, b) => a + b, 0) / play.length, R = 10 * 864e5, out = [];
  let a = 0, b = 0, wet = 0;
  for (let i = 0; i < play.length; i++) {
    while (b < play.length && play[b].date <= play[i].date + R) wet += fix[b++];
    while (play[a].date < play[i].date - R) wet -= fix[a++];
    out.push({ n: b - a, wet: wet / (b - a), snow: new Date(play[i].date).getMonth() === 11 });
  }
  const typical = out.map(o => o.n).sort((x, y) => x - y)[out.length >> 1];
  return out.map(o => o.snow ? 'snow' : o.n >= 6 && o.wet >= Math.max(0.3, usual * 1.35) ? 'rain' : o.n <= typical * 0.3 ? 'fog' : 'clear');
}

export function buildStory(repo, opt = {}) {
  const { commits } = repo;
  if (!commits.length) throw new Error('This repo has no commits to show.');
  let start = opt.since ? commits.findIndex(c => c.date >= opt.since) : 0;
  let end = opt.until ? commits.findLastIndex(c => c.date < opt.until) + 1 : commits.length;
  if (start < 0 || end <= start) throw new Error('No commits in that date range.');

  const authors = meet(commits);
  const me = opt.author ? pickAuthor(authors, opt.author, repo.me) : null;

  if (opt.private) {
    const count = new Map(); for (const c of commits.slice(start, end)) count.set(c.author, (count.get(c.author) || 0) + 1);
    [...authors].sort((a, b) => (count.get(b) || 0) - (count.get(a) || 0)).forEach((a, i) => { a.name = `Builder ${i + 1}`; });
  }

  // Turn diffs into "file f now has n lines".
  const files = [], idx = new Map();
  const fileOf = p => { let i = idx.get(p); if (i === undefined) { i = files.length; idx.set(p, i); files.push({ path: p, lines: 0, peak: 0, touches: 0 }); } return i; };
  let seen = 0; const exists = new Set();
  commits.forEach((c, i) => {
    c.date = seen = Math.max(seen, c.date);
    c.ops = []; c.add = 0; c.del = 0; c.born = 0; c.gone = 0;
    for (const ch of c.changes) {
      // Unmerged branches may add to the city, not demolish what the main line still has.
      const kept = p => c.unmerged && repo.actual.has(p);
      if (ch.dead && kept(ch.path)) continue;
      if (ch.from && kept(ch.from)) { ch.add += files[fileOf(ch.from)].lines; ch.from = null; }
      const f = fileOf(ch.path);
      let base = files[f].lines;
      if (ch.from) { const o = fileOf(ch.from); base = files[o].lines; files[o].lines = 0; c.ops.push({ f: o, n: 0, alive: false, churn: 0 }); }
      if (ch.from) exists.delete(ch.from); else if (ch.dead) c.gone++; else if (!exists.has(ch.path)) c.born++;
      if (ch.dead) exists.delete(ch.path); else exists.add(ch.path);
      const n = ch.dead ? 0 : Math.max(0, base + ch.add - ch.del);
      files[f].lines = n; files[f].peak = Math.max(files[f].peak, n);
      c.add += ch.add; c.del += ch.del;
      c.ops.push({ f, n, alive: !ch.dead, churn: ch.add + ch.del });
    }
    delete c.changes;
  });

  // Parallel branches can count one change twice, so each file's last change lands on its true size.
  // Files that only exist on unmerged branches keep the running count.
  const settled = new Set(commits.filter(c => c.unmerged).flatMap(c => c.ops.map(o => o.f)).filter(f => !repo.actual.has(files[f].path)));
  for (let i = commits.length - 1; i >= 0; i--) for (const o of commits[i].ops.toReversed()) {
    if (settled.has(o.f)) continue;
    settled.add(o.f); const n = repo.actual.get(files[o.f].path); o.alive = n !== undefined; o.n = n || 0;
  }

  // Commits that are not the subject (other people in --author mode, copies in forks) still shape the city, silently.
  if (me) { const one = [...me][0]; for (const c of commits) if (me.has(c.author)) c.author = one; }
  const play = []; let quiet = [];
  for (const c of commits.slice(start, end)) if (c.copy || (me && !me.has(c.author))) quiet.push(c); else { c.before = quiet; quiet = []; play.push(c); }
  if (!play.length) throw new Error(me ? `No commits by ${[...me][0].name} in that date range.` : 'No commits in that date range.');
  play.at(-1).after = quiet;
  const N = play.length;
  for (const c of play) for (const o of c.ops) files[o.f].touches++;
  play.forEach((c, i) => { c.revert = /^revert\b/i.test(c.msg); c.author.commits++; if (c.author.first < 0) c.author.first = i; });
  const known = new Set(commits.slice(0, start).map(c => c.author.id));

  // Chapters: half by commit count, half by calendar, so quiet months still get air.
  const t0 = play[0].date, span = Math.max(1, play[N - 1].date - t0);
  const pos = play.map((c, i) => 0.5 * i / N + 0.4999 * (c.date - t0) / span);
  const K = Math.min(N, clamp(Math.round(N / 30), 3, 8), Math.max(3, Math.floor((opt.seconds || 90) / 6))); // short films get fewer chapters
  let chapters = Array.from({ length: K }, () => []);
  play.forEach((c, i) => chapters[Math.min(K - 1, Math.floor(pos[i] * K))].push(i));
  chapters = chapters.filter(c => c.length).map(ids => {
    const cs = ids.map(i => play[i]), sum = fn => cs.reduce((s, c) => s + fn(c), 0);
    const frac = fn => cs.filter(fn).length / cs.length;
    const days = Math.max(1, (cs.at(-1).date - cs[0].date) / 864e5);
    const says = re => frac(c => re.test(c.msg)), by = {}, dirs = {}; let gap = 0;
    for (const i of ids) {
      by[play[i].author.name] = (by[play[i].author.name] || 0) + 1;
      if (i) gap = Math.max(gap, (play[i].date - play[i - 1].date) / 864e5);
      for (const d of new Set(play[i].ops.map(o => files[o.f].path.split('/').slice(0, -1).pop()).filter(Boolean))) dirs[d] = (dirs[d] || 0) + 1;
    }
    const most = o => Object.entries(o).sort((a, b) => b[1] - a[1])[0] || ['', 0], lead = most(by), dir = most(dirs), dow = d => frac(c => new Date(c.day + 'T12:00').getDay() === d);
    const sizes = cs.map(c => c.add + c.del).sort((a, b) => a - b);
    return {
      gap: Math.floor(gap), dir: opt.private ? 'the same folder' : dir[0], lead: lead[0], solo: cs.length > 5 && !me ? lead[1] / cs.length : 0, crowd: Object.keys(by).length, focus: dir[1] / cs.length,
      born: sum(c => c.born), gone: sum(c => c.gone), dawn: frac(c => c.hour >= 5 && c.hour < 8), monday: dow(1), friday: dow(5), median: sizes[sizes.length >> 1],
      feats: says(/\b(feat|feature|add|added|adds|new|implement\w*|create[ds]?)\b/i), refactors: says(/\b(refactor\w*|clean\w*|restructur\w*|simplif\w*)\b/i),
      tests: says(/\b(tests?|specs?|e2e|coverage)\b/i), docs: says(/\b(docs?|readme|documentation)\b/i), looks: says(/\b(ui|ux|css|scss|styl\w*|design|responsive|layout|colou?rs?|fonts?)\b/i),
      deps: says(/\b(bump|upgrade\w*|dependenc\w*|deps|packages?)\b/i), perf: says(/\b(perf|performance|optimi[sz]\w*|faster|speed|cach(e|ing))\b/i),
      safety: says(/\b(security|auth|login|tokens?|permissions?|vulnerab\w*|csp|xss)\b/i), wip: says(/\b(wip|temp|tmp|try|trying|testing|debug)\b/i), polish: says(/\b(typo|minor|tweak\w*|small|lint|format\w*|nit)\b/i),
      removals: says(/\b(remov\w*|delet\w*|drop\w*|unused)\b/i), ship: says(/\b(release|deploy\w*|version|publish|launch|production)\b/i), data: says(/\b(schema|migrat\w*|database|db|query|queries|seed\w*)\b/i), api: says(/\b(api|endpoints?|webhooks?|integrat\w*)\b/i),
      ids, from: cs[0].date, to: cs.at(-1).date, count: cs.length, rate: cs.length / days, add: sum(c => c.add), del: sum(c => c.del),
      reverts: cs.filter(c => /^revert\b/i.test(c.msg)).length, night: frac(c => c.hour >= 22 || c.hour < 5),
      weekend: frac(c => [0, 6].includes(new Date(c.day + 'T12:00').getDay())), fixes: frac(c => /\b(fix|bug|hotfix)/i.test(c.msg)),
      joined: new Set(cs.filter(c => c.author.first >= ids[0] && !known.has(c.author.id)).map(c => c.author.id)).size,
    };
  });
  nameChapters(chapters, start > 0, repo.name);
  const weather = forecast(play);

  const events = findEvents(play, known, commits[0], repo.tags.filter(t => t.date >= t0 && t.date <= play[N - 1].date), chapters);

  if (opt.private) {
    for (const e of events.values()) { if (e.kind === 'revert') e.text = 'A change is reverted'; if (e.text.startsWith('Release ')) e.text = 'A new release'; }
    play.forEach((c, i) => { c.msg = `commit ${num(i + 1)}`; });
  }

  // Playback clock.
  const INTRO = 5, total = opt.seconds || 90, HOLD = 1.7;
  const time = new Float64Array(N); let T = INTRO;
  chapters.forEach(ch => {
    ch.t = T;
    const dur = total / chapters.length, a = pos[ch.ids[0]], w = Math.max(1e-6, pos[ch.ids.at(-1)] - a);
    const holds = Math.min(dur * 0.55, ch.ids.filter(i => events.has(i)).length * HOLD);
    const each = holds / Math.max(1, ch.ids.filter(i => events.has(i)).length); let h = 0;
    for (const i of ch.ids) { time[i] = T + 0.4 + h + (dur - 1 - holds) * (pos[i] - a) / w; if (events.has(i)) h += each; }
    T += dur;
  });
  const unmerged = play.filter(c => c.unmerged).length;
  const scope = repo.repos ? `${repo.repos} repos` : repo.all ? `all branches, ${unmerged ? plural(unmerged, 'commit') + ' not merged into ' + cut(repo.branch, 40) : 'everything is merged'}` : `branch ${cut(repo.branch, 60)}`;
  const stats = recap(play, files, authors);
  const group = me && !repo.repos ? p => p.split('/').slice(0, -1).slice(-2).join('/') || 'root' : repo.repos ? p => p.split('/')[0] : null;
  if (group) stats.top = tally(play, files, group, opt.private ? (repo.repos ? 'Repo' : 'Folder') : null);
  if (opt.private) stats.hot = { path: 'one file', touches: stats.hot.touches };
  return { name: opt.title ? clean(opt.title) : opt.private ? 'My City' : repo.name, private: !!opt.private, scope: opt.private ? '' : scope, me: me ? [...me][0].name : null, many: !!repo.repos, weather, commits, start, play, files, authors, chapters, events, time, endT: T, stats };
}

// Chapter naming. Each rule: [stat, minimum to count, titles, subtitle].
// Titles stay in A-Z, 0-9 and spaces (that is what the pixel font has). To add your own, add to a list.
const pct = v => Math.round(v * 100) + '%';
const RULES = [
  ['wreck', 0.6, ['The Great Rebuild', 'Tear It Down', 'Dust and Rubble', 'Out With the Old', 'Wrecking Ball'], c => `${kilo(c.del)} lines torn down, ${kilo(c.add)} put up`],
  ['rate', 0.5, ['The Rush', 'Full Throttle', 'No Brakes', 'Rush Hour', 'Sleep Is Optional'], c => `${plural(c.count, 'commit')}, about ${c.rate < 10 ? c.rate.toFixed(1) : Math.round(c.rate)} every day`],
  ['joined', 2, ['New Arrivals', 'Fresh Faces', 'The Crew Grows', 'More Hands'], c => `${c.joined} new builders arrived`],
  ['reverts', 3, ['Second Thoughts', 'Undo Undo Undo', 'Two Steps Back', 'Never Mind'], c => `${c.reverts} commits reverted`],
  ['night', 0.12, ['Night Shift', 'After Midnight', 'City of Night Owls', 'Lights Still On'], c => `${pct(c.night)} of commits landed between 10pm and 5am`],
  ['dawn', 0.1, ['Early Birds', 'First Light', 'Before Breakfast'], c => `${pct(c.dawn)} of commits landed between 5am and 8am`],
  ['weekend', 0.1, ['No Weekends', 'Saturday Builders', 'What Is a Weekend'], c => `${pct(c.weekend)} of commits on Saturday or Sunday`],
  ['monday', 0.33, ['Monday Motivation', 'Strong Starts'], c => `${pct(c.monday)} of commits landed on a Monday`],
  ['friday', 0.33, ['Friday Deploys', 'Friday Feeling', 'Before the Weekend'], c => `${pct(c.friday)} of commits landed on a Friday`],
  ['fixes', 0.25, ['Bug Season', 'The Bug Hunt', 'Patch Work', 'Whack a Bug', 'Repair Crew'], c => `${pct(c.fixes)} of commit messages mention fixes or bugs`],
  ['feats', 0.3, ['New Horizons', 'Fresh Concrete', 'Something New', 'The Expansion'], c => `${pct(c.feats)} of commit messages mention something new`],
  ['refactors', 0.08, ['Spring Cleaning', 'Moving the Furniture', 'Tidy Streets', 'Same City New Pipes'], c => `${pct(c.refactors)} of commit messages mention a cleanup or refactor`],
  ['removals', 0.1, ['Less Is More', 'Taking Out the Trash', 'Travel Light'], c => `${pct(c.removals)} of commit messages mention removing things`],
  ['tests', 0.08, ['Trust but Verify', 'Safety Nets', 'Green Lights'], c => `${pct(c.tests)} of commit messages mention tests`],
  ['docs', 0.08, ['Street Signs', 'Writing It Down', 'The Paper Trail'], c => `${pct(c.docs)} of commit messages mention docs`],
  ['looks', 0.12, ['Fresh Paint', 'Neon and Glass', 'The Makeover', 'Pixel Perfect'], c => `${pct(c.looks)} of commit messages mention design or styling`],
  ['deps', 0.08, ['Supply Run', 'New Parts', 'The Upgrade'], c => `${pct(c.deps)} of commit messages mention packages or upgrades`],
  ['perf', 0.05, ['Need for Speed', 'Fast Lanes', 'Express Trains'], c => `${pct(c.perf)} of commit messages mention speed or caching`],
  ['safety', 0.08, ['Locks and Keys', 'City Walls', 'Guard Duty'], c => `${pct(c.safety)} of commit messages mention security or login`],
  ['data', 0.08, ['Digging Deep', 'Underground Works', 'New Foundations'], c => `${pct(c.data)} of commit messages mention data or schemas`],
  ['api', 0.1, ['Building Bridges', 'Open Roads', 'Making Connections'], c => `${pct(c.api)} of commit messages mention APIs or integrations`],
  ['ship', 0.08, ['Ship It', 'Grand Opening', 'Launch Window'], c => `${pct(c.ship)} of commit messages mention a release or deploy`],
  ['wip', 0.08, ['Mad Science', 'Trial and Error', 'Wet Cement'], c => `${pct(c.wip)} of commit messages mention trying or testing things`],
  ['polish', 0.08, ['The Finer Details', 'Polish', 'Small Things Matter'], c => `${pct(c.polish)} of commit messages mention small tweaks`],
  ['add', 3000, ['Skyward', 'Reaching Up', 'The Boom', 'Concrete and Steel'], c => `${kilo(c.add)} lines added`],
  ['born', 60, ['Land Grab', 'New Districts', 'Breaking New Ground'], c => `${plural(c.born, 'new file')}`],
  ['gone', 30, ['Ghost Buildings', 'The Clearing', 'Making Room'], c => `${plural(c.gone, 'file')} removed`],
  ['gap', 10, ['After the Silence', 'The Long Pause', 'Lights Back On', 'The City Slept'], c => `${c.gap} days went by without a commit`],
  ['solo', 0.7, ['One Pair of Hands', 'Solo Flight', 'The Lone Builder'], c => `${cut(c.lead, 24)} made ${pct(c.solo)} of the commits`],
  ['crowd', 5, ['All Hands', 'Crowded Skies', 'Many Hands'], c => `${c.crowd} builders at work at once`],
  ['focus', 0.35, ['Deep Focus', 'One Busy Street', 'All Eyes Here'], c => `${pct(c.focus)} of commits touched ${cut(c.dir, 28)}`],
  ['median', 150, ['Heavy Lifting', 'Big Swings', 'Go Big'], c => `half the commits changed ${num(c.median)} lines or more`],
];
const OPENERS = ['Breaking Ground', 'Day One', 'First Light', 'Empty Land', 'The First Stone', 'Once Upon a Commit'];
const RESUMES = ['The Story So Far', 'Previously', 'Where We Left Off', 'Back to Work'];
const CLOSERS = ['The City Today', 'Here and Now', 'Still Building', 'The View From Here', 'To Be Continued'];
const PLAIN = ['Steady Hands', 'Brick by Brick', 'Keep Building', 'Onward', 'Another Floor', 'Business as Usual', 'The Daily Grind', 'Quiet Progress', 'One More Commit', 'Heads Down', 'Slow and Steady', 'The Long Haul', 'Up and Up', 'Under Construction'];

function nameChapters(chs, continuing, seed) {
  // Same repo, same titles. Different repos get different ones.
  let n = [...seed].reduce((h, ch) => Math.imul(h, 31) + ch.charCodeAt(0) | 0, chs[0].count);
  const used = new Set(), free = new Set(chs.map((_, i) => i));
  const pick = list => { const left = list.filter(x => !used.has(x)), t = (left.length ? left : list)[Math.floor(hash(n++) * (left.length || list.length))]; used.add(t); return t; };
  const give = (i, titles, sub) => { chs[i].title = pick(titles); chs[i].sub = sub; free.delete(i); };
  give(0, continuing ? RESUMES : OPENERS, `${plural(chs[0].count, 'commit')}, ${kilo(chs[0].add)} lines laid down`);
  if (free.has(chs.length - 1)) give(chs.length - 1, CLOSERS, `${plural(chs.at(-1).count, 'commit')} in the final stretch`);
  for (const c of chs) c.wreck = c.del > 2000 ? c.del / (c.add + 1) : 0;
  // A rule may only name the chapter where its stat peaks. The most unusual peaks are named first.
  const claims = [];
  for (const [key, min, titles, sub] of RULES) {
    const i = [...free].sort((a, b) => chs[b][key] - chs[a][key])[0]; if (i === undefined || !(chs[i][key] >= min)) continue;
    const mean = chs.reduce((a, c) => a + c[key], 0) / chs.length;
    claims.push({ i, titles, sub, score: Math.min(4, chs[i][key] / mean) + Math.min(2, chs[i][key] / min) * 0.5 });
  }
  for (const q of claims.sort((a, b) => b.score - a.score)) if (free.has(q.i)) give(q.i, q.titles, q.sub(chs[q.i]));
  for (const i of [...free]) give(i, PLAIN, `${plural(chs[i].count, 'commit')}, ${kilo(chs[i].add)} lines added`);
}
export const TITLES = [...RULES.flatMap(q => q[2]), ...OPENERS, ...RESUMES, ...CLOSERS, ...PLAIN];

function findEvents(play, known, oldest, tags, chapters) {
  const found = [], put = (i, score, kind, text) => found.push({ i, score, kind, text });
  const who = c => c.author.name;
  if (play[0] === oldest) put(0, 99, 'join', `${who(play[0])} lays the first stone`);
  const rank = key => [...play.keys()].slice(1).sort((a, b) => play[b][key] - play[a][key]).slice(0, 6);
  for (const i of rank('del')) if (play[i].del > 800) put(i, 8, 'boom', `${who(play[i])} tears down ${kilo(play[i].del)} lines`);
  for (const i of rank('add')) if (play[i].add > 800) put(i, 6, 'rise', `${who(play[i])} raises ${kilo(play[i].add)} lines`);
  const perDay = {};
  play.forEach((c, i) => {
    if (i && c.author.first === i && !known.has(c.author.id)) put(i, 7 + Math.min(3, c.author.commits / 50), 'join', `${who(c)} joins the city`);
    if (/^revert\b/i.test(c.msg)) put(i, 5, 'revert', cut(c.msg, 60));
    if (c.hour >= 1 && c.hour < 5) put(i, 4, 'night', `${c.hour}am. ${who(c)} is still building`);
    if (i && (i + 1) % 1000 === 0) put(i, 9, 'party', `Commit number ${num(i + 1)}`);
    (perDay[c.day] ||= []).push(i);
  });
  const busy = Object.values(perDay).sort((a, b) => b.length - a.length)[0];
  if (busy.length > 4) put(busy.at(-1), 9, 'party', `Busiest day: ${busy.length} commits`);
  for (const t of tags) { const i = play.findLastIndex(c => c.date <= t.date); if (i > 0) put(i, 6, 'party', `Release ${cut(t.name, 40)}`); }
  // At most 4 beats per chapter, kept apart, with kinds varied.
  const out = new Map();
  for (const ch of chapters) {
    const mine = found.filter(e => e.i >= ch.ids[0] && e.i <= ch.ids.at(-1)).sort((a, b) => b.score - a.score);
    const kept = [], gap = ch.ids.length / 9;
    for (const e of mine) {
      if (kept.length >= 4) break;
      if (kept.some(k => Math.abs(k.i - e.i) < gap) || kept.filter(k => k.kind === e.kind).length >= 2) continue;
      kept.push(e); out.set(e.i, e);
    }
  }
  return out;
}

// Commits per folder or repo, busiest first.
function tally(play, files, group, hide) {
  const n = {}; for (const c of play) for (const g of new Set(c.ops.map(o => group(files[o.f].path)))) n[g] = (n[g] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1]).map(([name, commits], id) => ({ id, name: hide ? `${hide} ${id + 1}` : name, commits }));
}

function recap(play, files, authors) {
  const days = {}; let add = 0, del = 0, night = 0, reverts = 0;
  for (const c of play) { days[c.day] = (days[c.day] || 0) + 1; add += c.add; del += c.del; if (c.hour >= 22 || c.hour < 5) night++; if (c.revert) reverts++; }
  const list = Object.keys(days).sort(); let streak = 0, run = 0, prev = 0;
  for (const d of list) { const n = Date.parse(d) / 864e5; run = n - prev === 1 ? run + 1 : 1; prev = n; streak = Math.max(streak, run); }
  const busy = list.reduce((a, b) => days[b] > days[a] ? b : a);
  return {
    add, del, reverts, streak, days: list.length, night: night / play.length, busy, busyN: days[busy],
    top: authors.filter(a => a.commits).sort((a, b) => b.commits - a.commits), hot: files.reduce((a, b) => b.touches > a.touches ? b : a, { path: '-', touches: 0 }),
  };
}

// Pick which folders become towers: keep splitting the heaviest folder until the street is full.
export function planCity(files, W, many = false) {
  // How much land a file earns. Files that no longer exist get little, or old cities end up full of empty lots.
  const worth = f => (Math.sqrt(f.peak + 1) + f.touches) * (f.lines ? 1 : 0.15);
  const root = { path: '', w: 0, kids: new Map(), own: [] };
  files.forEach((f, i) => {
    const parts = f.path.split('/'); parts.pop();
    let n = root; const w = worth(f); n.w += w;
    for (const p of parts) { let k = n.kids.get(p); if (!k) { k = { path: n.path ? n.path + '/' + p : p, w: 0, kids: new Map(), own: [] }; n.kids.set(p, k); } n = k; n.w += w; }
    n.own.push(i);
  });
  const want = clamp(Math.floor(W / 6.5), 5, 60), big = l => l.w > root.w * 0.008; // slivers do not count as towers
  let lots = many ? [...root.kids.values()] : [root];
  const all = n => [...n.own, ...[...n.kids.values()].flatMap(all)];
  while (lots.filter(big).length < want) {
    const n = lots.filter(l => l.kids.size && big(l)).sort((a, b) => b.w - a.w)[0];
    if (!n) break;
    // Subfolders too small for a tower stay together under their parent's name. Tiny top-level folders have no parent: they end up in "misc".
    const kids = [...n.kids.values()], small = n === root ? [] : kids.filter(k => !big(k)), own = [...n.own, ...small.flatMap(all)];
    lots.splice(lots.indexOf(n), 1, ...kids.filter(k => !small.includes(k)));
    if (own.length) lots.push({ path: n.path, w: own.reduce((s, i) => s + worth(files[i]), 0), kids: new Map(), own });
  }
  lots.sort((a, b) => b.w - a.w);
  const keep = Math.max(1, Math.min(want, lots.filter(big).length));
  const towers = lots.slice(0, keep).map(l => ({ path: l.path || 'root', files: all(l), w: l.w }));
  const spare = lots.slice(keep).flatMap(all);
  if (spare.length) towers.push({ path: 'misc', files: spare, w: 1 });
  for (const t of towers) t.district = many ? t.path.split('/')[0] : t.path.includes('/') ? t.path.slice(0, t.path.lastIndexOf('/')) : t.path;
  // Biggest district downtown, others alternate outwards; same inside each district.
  const centre = (arr, key) => { const o = []; [...arr].sort((a, b) => key(b) - key(a)).forEach((x, i) => i % 2 ? o.push(x) : o.unshift(x)); return o; };
  const groups = Map.groupBy(towers, t => t.district);
  const ds = centre([...groups].map(([name, ts]) => ({ name, ts, w: ts.reduce((s, t) => s + t.w, 0) })), d => d.w);
  return ds.map((d, i) => ({ name: d.name, hue: i, towers: centre(d.ts, t => t.w) }));
}

// Live: new commits arrive as drones. oldIds = commits already on screen.
export function goLive(story, now, oldIds = null) {
  const final = new Map(); for (const c of story.commits) for (const o of c.ops) final.set(o.f, o);
  const isNew = c => oldIds && !oldIds.has(c.id || c.hash), fresh = story.play.filter(isNew), old = story.play.filter(c => !isNew(c)), gap = Math.min(1.6, 24 / Math.max(1, fresh.length));
  // A merged branch can bring in older commits; land every file on its present size whatever the order.
  for (const c of fresh) for (const o of [...c.before.flatMap(q => q.ops), ...c.ops]) { const e = final.get(o.f); o.n = e.n; o.alive = e.alive; }
  story.play = [...old, ...fresh]; story.time = Float64Array.from(story.play, (_, i) => i < old.length ? -1 : now + 0.8 + (i - old.length) * gap);
  story.events = new Map(fresh.map((c, i) => [old.length + i, { kind: 'rise', text: story.private ? `${c.author.name} just committed` : cut(`${c.author.name}: ${c.msg}`, 64) }]));
  story.live = true; story.endT = Infinity; story.chapters = [{ t: -10, title: '', sub: '' }];
  return fresh.length;
}
