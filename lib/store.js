// Tiny JSON-file database. Good enough for a single-freelancer MVP.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// DATA_DIR points at a persistent disk in production (e.g. /var/data on Render).
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

function load() {
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    return { handoffs: [] };
  }
}

function save(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

const id = () => crypto.randomBytes(6).toString('hex');
const token = () => crypto.randomBytes(18).toString('base64url');

function all() {
  return load().handoffs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function get(handoffId) {
  return load().handoffs.find((h) => h.id === handoffId) || null;
}

function byToken(t) {
  return load().handoffs.find((h) => h.token === t) || null;
}

function create(fields) {
  const db = load();
  const h = {
    id: id(),
    token: token(),
    createdAt: new Date().toISOString(),
    status: 'awaiting_payment', // awaiting_payment -> paid -> handed_over
    approval: null,
    payment: null,
    log: [],
    ...fields,
  };
  db.handoffs.push(h);
  save(db);
  return h;
}

// Atomically read-modify-write one handoff.
function update(handoffId, fn) {
  const db = load();
  const h = db.handoffs.find((x) => x.id === handoffId);
  if (!h) return null;
  fn(h);
  save(db);
  return h;
}

function remove(handoffId) {
  const db = load();
  db.handoffs = db.handoffs.filter((h) => h.id !== handoffId);
  save(db);
}

// Early-access signups from the landing page. Returns false if the email was already on the list.
function addToWaitlist(email, source) {
  const db = load();
  db.waitlist = db.waitlist || [];
  if (db.waitlist.some((w) => w.email === email)) return false;
  db.waitlist.push({ email, source: source || '', at: new Date().toISOString() });
  save(db);
  return true;
}
const waitlist = () => (load().waitlist || []).slice().sort((a, b) => b.at.localeCompare(a.at));

module.exports = { all, get, byToken, create, update, remove, addToWaitlist, waitlist };
