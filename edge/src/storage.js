// Files in Supabase Storage (private bucket). The browser uploads straight to Supabase with a
// one-time signed URL; downloads go through a permission check here and then a short-lived signed link.
// Key layout: <deliveryId>/<slot>/<name>, slot = preview | preview-wm | final
export const MAX_BYTES = 50 * 1024 ** 2; // Supabase free plan: 50 MB per file

const TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.pdf': 'application/pdf', '.zip': 'application/zip', '.srt': 'text/plain; charset=utf-8',
};
const ext = (n) => (String(n).match(/\.[^.]+$/)?.[0] || '').toLowerCase();
export const typeOf = (name) => TYPES[ext(name)] || 'application/octet-stream';
export const kindOf = (name) => {
  const t = typeOf(name);
  return t.startsWith('image/') ? 'image' : t.startsWith('video/') ? 'video' : t.startsWith('audio/') ? 'audio' : 'file';
};
export const PREVIEWABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'video/mp4', 'video/quicktime', 'video/webm']);

export function safeName(name) {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\x00-\x1f<>:"|?*]+/g, '_').replace(/^\.+/, '').trim();
  return base.slice(0, 160) || 'file';
}

// Does the start of the file match its claimed type? (so a renamed file can't pass as a preview)
export function looksLike(b, type) {
  if (!b || b.length < 12) return false;
  const at = (off, s) => String.fromCharCode(...b.slice(off, off + s.length)) === s;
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

// Width and height from the start of a PNG, JPEG, GIF or WebP file (null if it can't tell).
export function imageSize(b) {
  if (!b || b.length < 30) return null;
  const u16 = (i) => (b[i] << 8) | b[i + 1];
  const u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const le16 = (i) => b[i] | (b[i + 1] << 8);
  const s = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  if (b[0] === 0x89 && s(1, 3) === 'PNG') return { w: u32(16), h: u32(20) };
  if (s(0, 4) === 'GIF8') return { w: le16(6), h: le16(8) };
  if (s(0, 4) === 'RIFF' && s(8, 4) === 'WEBP') {
    const t = s(12, 4);
    if (t === 'VP8 ') return { w: le16(26) & 0x3fff, h: le16(28) & 0x3fff };
    if (t === 'VP8L') return { w: 1 + (((b[22] & 0x3f) << 8) | b[21]), h: 1 + (((b[24] & 0xf) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
    if (t === 'VP8X') return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: u16(i + 5), w: u16(i + 7) };
      i += 2 + u16(i + 2);
    }
  }
  return null;
}

// "My film, final v2.mp4" -> "My_film_final_v2-1a2b3c4d.mp4" (short hash keeps different names apart).
export function storageName(name) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193) >>> 0;
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  const clean = (x) => x.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[_.]+|[_.]+$/g, '');
  return `${(clean(base) || 'file').slice(0, 80)}-${h.toString(16).padStart(8, '0')}${clean(ext).slice(0, 12) ? '.' + clean(ext.slice(1)).slice(0, 11) : ''}`;
}

export function makeStorage(env) {
  const BASE = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const BUCKET = env.SUPABASE_BUCKET || 'haldo';
  const KEY = env.SUPABASE_SERVICE_KEY || '';
  const H = (extra = {}) => ({ apikey: KEY, authorization: `Bearer ${KEY}`, ...extra });
  const path = (key) => key.split('/').map(encodeURIComponent).join('/');
  // Storage keys use only safe characters (storage signs links for names with spaces or commas
  // inconsistently). The real file name stays in the database and is used for downloads.
  const keyOf = (id, slot, name) => `${id}/${slot}/${storageName(safeName(name))}`;

  async function ensureBucket() {
    const r = await fetch(`${BASE}/storage/v1/bucket`, {
      method: 'POST',
      headers: H({ 'content-type': 'application/json' }),
      body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false, file_size_limit: MAX_BYTES }),
    });
    if (!r.ok && !/exist|duplicate/i.test(await r.text())) throw new Error(`Storage bucket error ${r.status}`);
  }

  // One-time URL the browser PUTs the file to.
  async function uploadUrl(key) {
    const go = () => fetch(`${BASE}/storage/v1/object/upload/sign/${BUCKET}/${path(key)}`, { method: 'POST', headers: H({ 'x-upsert': 'true' }) });
    let r = await go();
    if (r.status === 404 || r.status === 400) {
      await ensureBucket();
      r = await go();
    }
    if (!r.ok) throw new Error(`Couldn't prepare the upload (storage said ${r.status}).`);
    const { url } = await r.json();
    return `${BASE}/storage/v1${url}`;
  }

  // Short-lived download link (2 minutes).
  async function downloadUrl(key, downloadName) {
    const r = await fetch(`${BASE}/storage/v1/object/sign/${BUCKET}/${path(key)}`, {
      method: 'POST',
      headers: H({ 'content-type': 'application/json' }),
      body: JSON.stringify({ expiresIn: 120 }),
    });
    if (!r.ok) return null;
    const { signedURL } = await r.json();
    // Storage hands the path back with raw spaces etc.; a browser can't follow that, so encode each segment.
    const [p, qs = ''] = String(signedURL).split('?');
    const clean = p.split('/').map((seg) => {
      try {
        return encodeURIComponent(decodeURIComponent(seg));
      } catch {
        return encodeURIComponent(seg);
      }
    }).join('/');
    return `${BASE}/storage/v1${clean}?${qs}${downloadName ? `&download=${encodeURIComponent(downloadName)}` : ''}`;
  }

  // Size and first bytes of an uploaded object, or null if it isn't there.
  async function inspect(key, n = 32) {
    const info = await fetch(`${BASE}/storage/v1/object/info/${BUCKET}/${path(key)}`, { headers: H() });
    if (!info.ok) return null;
    const meta = await info.json();
    const head = await fetch(`${BASE}/storage/v1/object/${BUCKET}/${path(key)}`, { headers: H({ range: `bytes=0-${n - 1}` }) });
    const bytes = head.ok ? new Uint8Array(await head.arrayBuffer()).slice(0, n) : null;
    return { size: Number(meta.size ?? meta.metadata?.size ?? 0), bytes };
  }

  async function remove(keys) {
    if (!keys.length) return;
    await fetch(`${BASE}/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: H({ 'content-type': 'application/json' }), body: JSON.stringify({ prefixes: keys }) });
  }
  async function removeDelivery(id) {
    const lists = await Promise.all(
      ['preview', 'preview-wm', 'final', 'final-wm'].map(async (s) => {
        const r = await fetch(`${BASE}/storage/v1/object/list/${BUCKET}`, {
          method: 'POST',
          headers: H({ 'content-type': 'application/json' }),
          body: JSON.stringify({ prefix: `${id}/${s}`, limit: 1000 }),
        });
        return r.ok ? (await r.json()).filter((o) => o.id).map((o) => `${id}/${s}/${o.name}`) : [];
      })
    );
    await remove(lists.flat());
  }

  return { enabled: Boolean(BASE && KEY), kind: 'supabase', maxBytes: MAX_BYTES, keyOf, uploadUrl, downloadUrl, inspect, remove, removeDelivery };
}
