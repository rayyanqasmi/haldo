// Burns the "PREVIEW · UNPAID" watermark into design and video previews with ffmpeg.
// Unpaid clients only ever receive the watermarked copy; the original is served after payment.
//
// The watermark artwork is two pre-rendered PNGs in /assets, so the server needs no fonts:
//   watermark-tile.png  2400x2400 diagonal repeated text, transparent background
//   watermark-bar.png   2000x64 "Preview only · full files unlock after payment" strip
//
// Config: FFMPEG_PATH / FFPROBE_PATH (default: "ffmpeg" / "ffprobe" on PATH).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || (process.env.FFMPEG_PATH ? path.join(path.dirname(FFMPEG), 'ffprobe') : 'ffprobe');
const TILE = path.join(__dirname, '..', 'assets', 'watermark-tile.png');
const BAR = path.join(__dirname, '..', 'assets', 'watermark-bar.png');
const MAX_W = { image: 2000, video: 1280 }; // previews are also downscaled

let available = null;
function isAvailable() {
  if (available === null) {
    const ok = (bin) => {
      try {
        return spawnSync(bin, ['-version'], { stdio: 'ignore', timeout: 10000 }).status === 0;
      } catch {
        return false;
      }
    };
    available = ok(FFMPEG) && ok(FFPROBE) && fs.existsSync(TILE) && fs.existsSync(BAR);
  }
  return available;
}

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim().split('\n').pop() || `exit ${code}`))));
  });
}

async function probe(file) {
  const out = await run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]);
  const [w, h] = out.trim().split(',').map(Number);
  if (!(w > 0 && h > 0)) throw new Error('Could not read the image or video size');
  return { w, h };
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

// Writes the watermarked copy to `dest` (.jpg for images, .mp4 for video).
async function burn(src, dest, kind) {
  const { w, h } = await probe(src);
  const outW = even(Math.min(MAX_W[kind], w));
  const outH = even((h * outW) / w);
  const tile = Math.ceil(Math.max(outW, outH) * 1.5);
  const barW = outW;
  const graph =
    `[0:v]scale=${outW}:${outH},setsar=1[b];[1:v]scale=${tile}:${tile}[t];[2:v]scale=${barW}:-1[bar];` +
    `[b][t]overlay=(W-w)/2:(H-h)/2[x];[x][bar]overlay=0:H-h${kind === 'video' ? ',format=yuv420p' : ''}[v]`;
  const tmp = dest + '.part' + path.extname(dest);
  const common = ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-i', TILE, '-i', BAR, '-filter_complex', graph, '-map', '[v]', '-map_metadata', '-1'];
  const args =
    kind === 'video'
      ? [...common, '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', tmp]
      : [...common, '-frames:v', '1', '-q:v', '3', tmp];
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    await run(FFMPEG, args);
    fs.renameSync(tmp, dest);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// One job at a time so a big upload doesn't starve the server.
let chain = Promise.resolve();
function enqueue(fn) {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

module.exports = { isAvailable, burn, enqueue };
