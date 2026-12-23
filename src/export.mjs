// Turns the city into an MP4 or GIF. Draws every frame itself and pipes the pixels to ffmpeg.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { crc32, deflateSync, gunzipSync } from 'node:zlib';
import { soundtrack } from './sound.mjs';

// font.bin: JetBrains Mono baked at 12x24 and 8x16, 4 bits per pixel (see font-LICENSE.txt).
const raw = gunzipSync(readFileSync(new URL('./font.bin', import.meta.url))), nameLen = raw.readUInt16LE(0);
const CHARS = [...raw.subarray(2, 2 + nameLen).toString('utf8')], BITS = raw.subarray(2 + nameLen);
function loadFont(w, h) {
  const start = w === 12 ? 0 : CHARS.length * 288, map = new Map();
  CHARS.forEach((c, i) => { const g = new Uint8Array(w * h); for (let k = 0; k < w * h; k++) { const n = start + i * w * h + k; g[k] = (n % 2 ? BITS[n >> 1] & 15 : BITS[n >> 1] >> 4) * 17; } map.set(c, g); });
  const block = f => { const g = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (f(x, y)) g[y * w + x] = 255; return g; };
  [...'▁▂▃▄▅▆▇█'].forEach((c, i) => map.set(c, block((x, y) => y >= h - Math.round(h * (i + 1) / 8))));
  map.set('│', block(x => Math.abs(x - w / 2 + 0.5) < 1)); map.set('▌', block(x => x < w / 2)); map.set('━', block((x, y) => Math.abs(y - h / 2 + 0.5) < h / 12));
  return map;
}

// Terminal cells -> RGB pixels.
export function raster(cells, cols, rows, w, h, font, out) {
  const W = cols * w, half = h / 2;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const k = r * cols + c, ch = cells.chr[k], g = font.get(ch), rgb = v => [v >> 16 & 255, v >> 8 & 255, v & 255];
    const F = rgb(cells.fg[k]), B = rgb(cells.bg[k]);
    for (let y = 0; y < h; y++) {
      let o = ((r * h + y) * W + c * w) * 3;
      for (let x = 0; x < w; x++) {
        const a = ch === '▀' ? (y < half ? 255 : 0) : g ? g[y * w + x] : 0;
        for (let k = 0; k < 3; k++) out[o++] = a === 0 ? B[k] : a === 255 ? F[k] : B[k] + (F[k] - B[k]) * a / 255;
      }
    }
  }
  return out;
}

function ffmpeg(args, piped) {
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: [piped ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
  let err = ''; p.stderr.on('data', d => { err += d; }); p.stdin?.on('error', () => {});
  const done = new Promise((ok, fail) => {
    p.on('error', e => fail(e.code === 'ENOENT' ? new Error('Export needs ffmpeg. Install it with: brew install ffmpeg') : e));
    p.on('close', c => c ? fail(new Error('ffmpeg failed: ' + err.trim())) : ok());
  });
  done.catch(() => {});
  return { p, done };
}

export const isGif = file => extname(file).toLowerCase() === '.gif';

// The city as raw pixels. cellW is 12 (sharp) or 8 (small).
export function pixels(city, cellW = 12) {
  const { W, H } = city, w = W * cellW, h = H * cellW * 2; city.draw();
  return { w, h, rgb: raster(city.encode(null)[1], W, H, cellW, cellW * 2, loadFont(cellW, cellW * 2), Buffer.alloc(w * h * 3)) };
}

export function savePoster(city, file) {
  if (existsSync(file)) throw new Error(`${file} already exists. Pick another name.`);
  const { w, h, rgb } = pixels(city);
  writeFileSync(file, png(w, h, rgb), { flag: 'wx' });
  return `${w}x${h}`;
}

export function png(w, h, rgb) {
  const lines = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(lines, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(lines, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

export async function exportFilm(city, file, log = () => {}, mute = false) {
  if (!['.gif', '.mp4'].includes(extname(file).toLowerCase())) throw new Error('Export file must end in .mp4 or .gif');
  if (existsSync(file)) throw new Error(`${file} already exists. Pick another name.`);
  const gif = isGif(file), [w, h, fps] = gif ? [8, 16, 12] : [12, 24, 30], font = loadFont(w, h);
  const { W: cols, H: rows } = city, size = `${cols * w}x${rows * h}`, total = Math.round((city.s.endT + (gif ? 8 : 11)) * fps);
  const dir = mkdtempSync(join(tmpdir(), 'gitropolis-')), film = join(dir, 'film.mp4');
  try {
    const colour = ['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
    const { p, done } = ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', size, '-r', String(fps), '-i', '-', '-c:v', 'libx264', '-preset', 'fast', '-crf', gif ? '8' : '18', ...colour, '-movflags', '+faststart', film], true);
    city.film = true; city.seek(0); city.cues.length = 0;
    for (let i = 0; i < total; i++) {
      for (let k = 0; k < (gif ? 3 : 1); k++) city.step(1 / fps / (gif ? 3 : 1));
      city.draw();
      const ok = p.stdin.write(raster(city.encode(null)[1], cols, rows, w, h, font, Buffer.allocUnsafe(cols * w * rows * h * 3)));
      if (!ok) await Promise.race([once(p.stdin, 'drain'), done]);
      if (i % fps === 0) log(`${size} ${Math.round(i / total * 100)}%`);
    }
    p.stdin.end(); await done;
    let made = film;
    if (gif) {
      log('writing GIF'); made = join(dir, 'film.gif'); const pal = join(dir, 'pal.png');
      await ffmpeg(['-i', film, '-vf', 'palettegen=max_colors=255:stats_mode=full', pal]).done;
      await ffmpeg(['-i', film, '-i', pal, '-lavfi', 'paletteuse=dither=none:diff_mode=rectangle', '-loop', '0', made]).done;
    }
    else if (!mute) {
      log('adding sound'); made = join(dir, 'sound.mp4'); const wav = join(dir, 'sound.wav');
      writeFileSync(wav, soundtrack(total / fps, city.cues, city.s.chapters));
      await ffmpeg(['-i', film, '-i', wav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', made]).done;
    }
    copyFileSync(made, file, constants.COPYFILE_EXCL);
    return { size, seconds: total / fps, mb: statSync(file).size / 1e6 };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
