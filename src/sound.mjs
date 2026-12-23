// Soundtrack made from arithmetic: pads, bass and plucks follow the chapters, effects follow what happens on screen.
const SR = 44100, TAU = Math.PI * 2, BEAT = 60 / 92, BAR = BEAT * 4;
const hz = n => 440 * 2 ** ((n - 69) / 12);
// four-bar loops (MIDI notes); each chapter takes the next one
const LOOPS = [
  [[57, 60, 64, 71], [53, 57, 60, 64], [48, 55, 60, 64], [55, 59, 62, 69]], [[53, 57, 60, 67], [55, 59, 62, 67], [57, 60, 64, 67], [52, 55, 59, 62]],
  [[50, 57, 60, 65], [55, 59, 62, 65], [48, 55, 59, 64], [57, 60, 64, 67]], [[57, 60, 64, 69], [52, 55, 59, 67], [53, 57, 60, 69], [55, 60, 62, 67]],
];

export function soundtrack(seconds, cues, chapters = []) {
  const n = Math.ceil(seconds * SR), L = new Float32Array(n), R = new Float32Array(n), wetL = new Float32Array(n), wetR = new Float32Array(n);
  let seed = 7; const noise = () => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return seed / 2147483648; };
  // fn(time, 0..1 progress) -> sample; pan -1..1
  const play = (at, dur, gain, pan, fn, echo = 0) => {
    const s = Math.max(0, Math.floor(at * SR)), e = Math.min(n, Math.floor((at + dur) * SR)), l = gain * Math.min(1, 1 - pan), r = gain * Math.min(1, 1 + pan);
    for (let i = s; i < e; i++) { const t = (i - s) / SR, v = fn(t, t / dur); L[i] += v * l; R[i] += v * r; if (echo) { wetL[i] += v * l * echo; wetR[i] += v * r * echo; } }
  };
  const bell = (at, note, gain, pan, len = 1.4) => { const f = hz(note) * TAU; play(at, len, gain, pan, t => (Math.sin(f * t) + 0.35 * Math.sin(f * 2.01 * t) + 0.12 * Math.sin(f * 3.98 * t)) * Math.exp(-t * 4.5) * Math.min(1, t * 200), 0.5); };

  // how busy each bar is decides how many plucks it gets
  const bars = Math.ceil(seconds / BAR), busy = new Float32Array(bars); for (const c of cues) if (c.kind === 'tick') busy[Math.min(bars - 1, Math.floor(c.t / BAR))]++;
  const top = Math.max(1, ...busy), chordAt = t => { const k = Math.max(0, chapters.findLastIndex(c => c.t <= t)); return LOOPS[k % LOOPS.length][Math.floor(t / BAR) % 4]; };
  for (let b = 0; b < bars; b++) {
    const at = b * BAR, chord = chordAt(at + 0.01), late = at > seconds - 9;
    chord.forEach((note, i) => { // pad: two slightly detuned voices
      const f1 = hz(note) * TAU, f2 = f1 * 1.004;
      play(at, BAR + 1.2, 0.05, (i - 1.5) * 0.35, (t, p) => { const env = Math.min(1, t / 0.9) * Math.min(1, (1 - p) * 3.4); return env * (Math.sin(f1 * t) + Math.sin(f2 * t) + 0.3 * Math.sin(f1 * 2 * t) + 0.12 * Math.sin(f2 * 3 * t)); }, 0.25);
    });
    if (at < 4) continue;
    const bf = hz(chord[0] - 12) * TAU, hits = late ? [0] : [0, 1.5, 2, 3.5];
    for (const h of hits) play(at + h * BEAT, BEAT * 1.3, 0.13, 0, (t, p) => (Math.sin(bf * t) + 0.25 * Math.sin(bf * 2 * t)) * Math.min(1, t * 90) * (1 - p) ** 1.6);
    if (!late) for (const h of [0, 1, 2, 3]) play(at + h * BEAT, 0.24, 0.2, 0, t => Math.sin(TAU * (46 * t + 9 * (1 - Math.exp(-t * 32)))) * Math.exp(-t * 15));
    if (!late) for (let h = 0; h < 8; h++) if ((h * 5 + b) % 8 / 8 < 0.3 + 0.7 * Math.sqrt(busy[b] / top)) bell(at + h * BEAT / 2, chord[(h * 3 + b) % 4] + 12 + (h % 4 === 3 ? 12 : 0), 0.055, ((h % 3) - 1) * 0.5, 0.9);
  }

  let lastPop = -1;
  for (const { t, kind, x = 0 } of cues) {
    if (kind === 'firework' && t - lastPop > 0.14) {
      lastPop = t; let lp = 0;
      play(t, 0.5, 0.16, x * 0.7, s => Math.sin(TAU * (60 * s + 5 * (1 - Math.exp(-s * 25)))) * Math.exp(-s * 11));
      play(t + 0.05, 0.9, 0.07, x * 0.7, s => { const v = noise(); lp += (v - lp) * 0.35; return (v - lp) * Math.exp(-s * 4.5) * (noise() > 0.55 ? 1 : 0.15); }, 0.3);
    }
    if (kind === 'revert') { let a = 0, b = 0; play(t, 2.8, 0.75, x * 0.4, s => { const k = 0.02 + 0.3 * Math.exp(-s * 7); a += (noise() - a) * k; b += (a - b) * k; return b * Math.exp(-s * 1.5) * (1 + 0.6 * Math.sin(s * 23)) * Math.min(1, s * 300); }, 0.3); }
    if (kind === 'boom') { let a = 0; play(t, 1.6, 0.42, x * 0.4, s => { a += (noise() - a) * 0.06; return (a * 1.6 + 0.6 * Math.sin(TAU * (34 * s + 6 * (1 - Math.exp(-s * 9))))) * Math.exp(-s * 2.8) * Math.min(1, s * 200); }); }
    if (kind === 'rise') play(t, 1.1, 0.07, x * 0.4, (s, p) => Math.sin(TAU * (180 * s + 190 * s * s)) * Math.sin(Math.PI * p), 0.5);
    if (kind === 'join') { const c = chordAt(t); bell(t, c[2] + 12, 0.13, x * 0.4); bell(t + 0.13, c[3] + 12, 0.13, x * 0.4); }
    if (kind === 'night') bell(t, chordAt(t)[0], 0.16, 0, 2.4);
  }
  for (const c of chapters.slice(1)) { let lp = 0; play(c.t - 1.1, 1.5, 0.05, 0, (s, p) => { const v = noise(); lp += (v - lp) * 0.2; return (v - lp) * (p < 0.73 ? (p / 0.73) ** 3 : (1 - p) / 0.27); }, 0.3); }

  // ping-pong echo, then soft limit and fades
  const d = Math.floor(BEAT * 0.75 * SR); let peak = 0;
  for (let i = d; i < n; i++) { wetL[i] += wetR[i - d] * 0.42; wetR[i] += wetL[i - d] * 0.42; }
  for (let i = 0; i < n; i++) {
    const s = i / SR, fade = Math.min(1, s / 1.2) * Math.min(1, (seconds - s) / 2.6);
    L[i] = Math.tanh((L[i] + wetL[i] * 0.5) * 1.3) * fade; R[i] = Math.tanh((R[i] + wetR[i] * 0.5) * 1.3) * fade; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  const wav = Buffer.alloc(44 + n * 4), g = peak ? 0.84 / peak * 32767 : 0;
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(SR, 24); wav.writeUInt32LE(SR * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { wav.writeInt16LE(Math.round(L[i] * g), 44 + i * 4); wav.writeInt16LE(Math.round(R[i] * g), 46 + i * 4); }
  return wav;
}
