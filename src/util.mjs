// Small shared helpers. No Node APIs here: the website runs this code too.
// Commit text is untrusted: keep only printable, single-width characters (no escape codes, no emoji).
export const clean = s => s.replace(/[^\x20-\x7e\u00a1-\u024f\u2013\u2014\u2018-\u201d\u2026]/g, '').replace(/\s+/g, ' ').trim();

export const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = t => { t = clamp(t); return t * t * (3 - 2 * t); };
export const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const hash = n => { let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
export const num = n => Math.round(n).toLocaleString('en-US');
export const kilo = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : num(n);
export const plural = (n, w) => `${num(n)} ${w}${n === 1 ? '' : 's'}`;
export const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export const fmtDate = d => { d = new Date(d); return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
export const fmtDay = s => `${+s.slice(8)} ${MON[+s.slice(5, 7) - 1]} ${s.slice(0, 4)}`;
export const monthYear = d => { d = new Date(d); return `${MON[d.getMonth()]} ${d.getFullYear()}`; };
export const cut = (s, n) => s.length <= n ? s : n < 2 ? '' : s.slice(0, n - 1) + '…';
