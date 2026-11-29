// Uploaded files for design and video handoffs (and extra deliverables for any handoff).
// Layout on disk: data/uploads/<handoffId>/<slot>/<name>, slot = "preview" | "final".
//  - preview files are streamed to the client with a watermark overlay while unpaid
//  - final files can only be downloaded once the handoff is paid
const fs = require('fs');
const path = require('path');
const remote = require('./remote');
const keyOf = (id, slot, name) => `${id}/${slot}/${safeName(name)}`;

const ROOT = path.join(process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '..', 'data'), 'uploads');
const SLOTS = new Set(['preview', 'final']);
const MAX_BYTES = 4 * 1024 ** 3; // 4 GB per file, enough for a ProRes master

const TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.pdf': 'application/pdf', '.zip': 'application/zip', '.srt': 'text/plain; charset=utf-8',
};
const typeOf = (name) => TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
const kindOf = (name) => {
  const t = typeOf(name);
  return t.startsWith('image/') ? 'image' : t.startsWith('video/') ? 'video' : t.startsWith('audio/') ? 'audio' : 'file';
};

const PREVIEWABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'video/mp4', 'video/quicktime', 'video/webm']);

// Checks the first bytes of a file against its claimed type.
function looksLike(file, type) {
  const b = Buffer.alloc(16);
  let n = 0;
  try {
    const fd = fs.openSync(file, 'r');
    n = fs.readSync(fd, b, 0, 16, 0);
    fs.closeSync(fd);
  } catch {
    return false;
  }
  if (n < 12) return false;
  const at = (off, s) => b.toString('latin1', off, off + s.length) === s;
  switch (type) {
    case 'image/png': return b[0] === 0x89 && at(1, 'PNG');
    case 'image/jpeg': return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/gif': return at(0, 'GIF8');
    case 'image/webp': return at(0, 'RIFF') && at(8, 'WEBP');
    case 'image/avif': return at(4, 'ftyp');
    case 'video/mp4':
    case 'video/quicktime': return ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].some((t) => at(4, t));
    case 'video/webm': return b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    default: return true;
  }
}

// Keep names readable but safe: no paths, no control chars, no leading dots.
function safeName(name) {
  const base = path.basename(String(name || '')).replace(/[\x00-\x1f<>:"/\\|?*]+/g, '_').replace(/^\.+/, '').trim();
  return base.slice(0, 160) || 'file';
}

const dirFor = (id, slot) => path.join(ROOT, id, slot);

// Streams the request body to disk. Resolves { name, size, type, kind }.
function saveUpload(req, id, slot, rawName) {
  return new Promise((resolve, reject) => {
    if (!SLOTS.has(slot)) return reject(new Error('Unknown upload slot'));
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > MAX_BYTES) return reject(new Error('File is larger than 4 GB'));
    const dir = dirFor(id, slot);
    fs.mkdirSync(dir, { recursive: true });
    const name = safeName(rawName);
    const dest = path.join(dir, name);
    const tmp = dest + '.part';
    const out = fs.createWriteStream(tmp);
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BYTES) {
        req.destroy();
        out.destroy();
        fs.rm(tmp, { force: true }, () => {});
        reject(new Error('File is larger than 4 GB'));
      }
    });
    const kind = kindOf(name);
    if (slot === 'preview' && (!PREVIEWABLE.has(typeOf(name)))) {
      req.resume();
      out.destroy();
      fs.rm(tmp, { force: true }, () => {});
      return reject(new Error('Previews must be an image or a video: PNG, JPG, WebP, GIF, MP4, MOV or WebM.'));
    }
    req.pipe(out);
    out.on('finish', () => {
      const fail = (msg) => {
        fs.rm(tmp, { force: true }, () => {});
        reject(new Error(msg));
      };
      if (size === 0) return fail('This file is empty.');
      // The extension says image/video; make sure the bytes agree, so a renamed file can't pass as a preview.
      if (slot === 'preview' && !looksLike(tmp, typeOf(name)))
        return fail(`This isn't a real ${kind === 'video' ? 'video' : 'image'} file, even though it's named like one. Export it again and re-upload.`);
      fs.renameSync(tmp, dest);
      remote.pushFile(keyOf(id, slot, name), dest, typeOf(name));
      resolve({ name, size, type: typeOf(name), kind });
    });
    out.on('error', reject);
    req.on('error', reject);
  });
}

function removeFile(id, slot, name) {
  if (!SLOTS.has(slot) && slot !== 'preview-wm') return;
  fs.rmSync(path.join(dirFor(id, slot), safeName(name)), { force: true });
  remote.removeFile(keyOf(id, slot, name));
}

function removeAll(id) {
  if (!/^[a-f0-9]+$/.test(id)) return;
  fs.rmSync(path.join(ROOT, id), { recursive: true, force: true });
  remote.removeDelivery(id);
}

// Makes sure a stored file is on this server's disk (pulls it from the backup if the disk was wiped).
async function ensureLocal(id, slot, name) {
  const file = path.join(dirFor(id, slot), safeName(name));
  if (fs.existsSync(file)) return true;
  return remote.pullFile(keyOf(id, slot, name), file);
}
// Backs up a file this server created itself (watermarked copies).
const backup = (id, slot, name) => remote.pushFile(keyOf(id, slot, name), path.join(dirFor(id, slot), safeName(name)), typeOf(name));

// Serves a stored file with Range support so video can seek.
async function serve(req, res, id, slot, rawName, { download = false } = {}) {
  const name = safeName(rawName);
  const file = path.join(dirFor(id, slot), name);
  let stat;
  try {
    if (!fs.existsSync(file)) await ensureLocal(id, slot, name);
    stat = fs.statSync(file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('File not found');
  }
  const headers = {
    'content-type': typeOf(name),
    'accept-ranges': 'bytes',
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    'content-disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
  };
  // SVGs can carry script; only ever render them as images or downloads.
  if (typeOf(name) === 'image/svg+xml') headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'";

  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : stat.size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : stat.size - 1;
    start = Math.max(0, start);
    end = Math.min(end, stat.size - 1);
    if (start > end) {
      res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${stat.size}`, 'content-length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'content-length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// Watermarked copies live next to the previews: data/uploads/<id>/preview-wm/<name>.(jpg|mp4)
// (keeps the original extension in the name so logo.png and logo.jpg don't collide)
const wmName = (name, kind) => safeName(name) + (kind === 'video' ? '.mp4' : '.jpg');
const pathFor = (id, slot, name) => path.join(dirFor(id, slot), safeName(name));

module.exports = { saveUpload, removeFile, removeAll, serve, safeName, kindOf, wmName, pathFor, ensureLocal, backup };
