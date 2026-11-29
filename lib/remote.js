// Durable copy of data/ in Supabase Storage, for hosts whose disk is wiped on restart (Render's free plan).
//   - db.json is restored before the server starts and pushed again after every change
//   - uploaded files are pushed after upload and pulled back the first time they're needed
// Off unless SUPABASE_URL and SUPABASE_SERVICE_KEY are set; then everything stays on local disk only.
const fs = require('fs');
const path = require('path');

const BASE = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SERVICE_KEY || '';
const BUCKET = process.env.SUPABASE_BUCKET || 'haldo';
const MAX_REMOTE = 50 * 1024 ** 2; // Supabase free plan: 50 MB per file

const enabled = () => Boolean(BASE && KEY);
const H = (extra = {}) => ({ apikey: KEY, authorization: `Bearer ${KEY}`, ...extra });
const objUrl = (key) => `${BASE}/storage/v1/object/${BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`;

async function ensureBucket() {
  const r = await fetch(`${BASE}/storage/v1/bucket`, {
    method: 'POST',
    headers: H({ 'content-type': 'application/json' }),
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
  });
  if (r.ok) return;
  const t = await r.text();
  if (!/exist|duplicate/i.test(t)) throw new Error(`Supabase bucket: ${r.status} ${t.slice(0, 200)}`);
}

async function put(key, buf, type = 'application/octet-stream') {
  const r = await fetch(objUrl(key), { method: 'POST', headers: H({ 'content-type': type, 'x-upsert': 'true' }), body: buf });
  if (!r.ok) throw new Error(`Supabase upload ${key}: ${r.status} ${(await r.text()).slice(0, 200)}`);
}

// Downloads one object to a local file. Resolves false if it doesn't exist.
async function getToFile(key, file) {
  const r = await fetch(objUrl(key), { headers: H() });
  if (r.status === 404 || r.status === 400) return false;
  if (!r.ok) throw new Error(`Supabase download ${key}: ${r.status}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.dl';
  fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
  fs.renameSync(tmp, file);
  return true;
}

async function removeKeys(keys) {
  if (!keys.length) return;
  const r = await fetch(`${BASE}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: H({ 'content-type': 'application/json' }),
    body: JSON.stringify({ prefixes: keys }),
  });
  if (!r.ok) throw new Error(`Supabase delete: ${r.status}`);
}

async function listFolder(prefix) {
  const r = await fetch(`${BASE}/storage/v1/object/list/${BUCKET}`, {
    method: 'POST',
    headers: H({ 'content-type': 'application/json' }),
    body: JSON.stringify({ prefix, limit: 1000 }),
  });
  if (!r.ok) return [];
  return (await r.json()).filter((o) => o.id).map((o) => `${prefix}/${o.name}`);
}

// ---------- the database file ----------
let dbFile = null;
let pending = null; // promise of the push in flight
let dirty = false;
let timer = null;

// Called once before the server starts.
async function restore(file) {
  dbFile = file;
  if (!enabled()) return false;
  await ensureBucket();
  const got = await getToFile('db.json', file);
  console.log(got ? 'Restored data from Supabase.' : 'No saved data in Supabase yet: starting fresh.');
  return got;
}

function pushDb() {
  dirty = false;
  const buf = fs.readFileSync(dbFile);
  pending = put('db.json', buf, 'application/json')
    .catch((e) => {
      console.error('Backup of db.json failed, will retry:', e.message);
      dirty = true;
    })
    .finally(() => {
      pending = null;
      if (dirty) schedule(2000);
    });
}
function schedule(ms = 300) {
  clearTimeout(timer);
  timer = setTimeout(() => (pending ? (dirty = true) : pushDb()), ms);
}
// store.js calls this after every write.
function dbChanged() {
  if (!enabled() || !dbFile) return;
  dirty = true;
  schedule();
}
// Push anything not yet saved (used on shutdown).
async function flush() {
  if (!enabled() || !dbFile) return;
  clearTimeout(timer);
  if (pending) await pending;
  if (dirty) {
    pushDb();
    await pending;
  }
}

// ---------- uploaded files (key = <deliveryId>/<slot>/<name>) ----------
function pushFile(key, file, type) {
  if (!enabled()) return;
  let size = 0;
  try {
    size = fs.statSync(file).size;
  } catch {
    return;
  }
  if (size > MAX_REMOTE) return console.warn(`${key} is over 50 MB, so it is kept on this server only and is lost if the server restarts.`);
  put(key, fs.readFileSync(file), type).catch((e) => console.error('Backup failed:', e.message));
}
async function pullFile(key, file) {
  if (!enabled()) return false;
  try {
    return await getToFile(key, file);
  } catch (e) {
    console.error(e.message);
    return false;
  }
}
function removeFile(key) {
  if (enabled()) removeKeys([key]).catch((e) => console.error(e.message));
}
function removeDelivery(id) {
  if (!enabled()) return;
  Promise.all(['preview', 'final', 'preview-wm'].map((s) => listFolder(`${id}/${s}`)))
    .then((lists) => removeKeys(lists.flat()))
    .catch((e) => console.error(e.message));
}

module.exports = { enabled, restore, dbChanged, flush, pushFile, pullFile, removeFile, removeDelivery };
