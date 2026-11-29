// Tiny JSON-file database: deliveries (handoffs), freelancer accounts, sessions, early-access list.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// DATA_DIR points at a persistent disk in production (e.g. /var/data on Render).
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

function load() {
  let db;
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    db = {};
  }
  db.handoffs = db.handoffs || [];
  db.users = db.users || [];
  db.sessions = db.sessions || [];
  return db;
}

function save(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
  require('./remote').dbChanged();
}

const id = () => crypto.randomBytes(6).toString('hex');
const token = () => crypto.randomBytes(18).toString('base64url');
const byNewest = (a, b) => b.createdAt.localeCompare(a.createdAt);

// ---------- deliveries ----------
// all() = every delivery (server housekeeping); all(ownerId) = one freelancer's deliveries.
function all(ownerId) {
  const list = load().handoffs;
  return (ownerId === undefined ? list : list.filter((h) => h.ownerId === ownerId)).sort(byNewest);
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

// ---------- accounts ----------
const publicUser = (u) => {
  if (!u) return null;
  const { passwordHash, ...rest } = u;
  return rest;
};

const userByEmail = (email) => publicUser(load().users.find((u) => u.email === email));
const userWithHash = (email) => load().users.find((u) => u.email === email) || null;
const user = (userId) => publicUser(load().users.find((u) => u.id === userId));

function createUser({ email, name, passwordHash }) {
  const db = load();
  if (db.users.some((u) => u.email === email)) return null;
  const u = { id: id(), email, name, passwordHash, createdAt: new Date().toISOString(), stripe: null };
  db.users.push(u);
  // The first account takes over deliveries made before accounts existed.
  if (db.users.length === 1) for (const h of db.handoffs) if (!h.ownerId) h.ownerId = u.id;
  save(db);
  return publicUser(u);
}

function updateUser(userId, fn) {
  const db = load();
  const u = db.users.find((x) => x.id === userId);
  if (!u) return null;
  fn(u);
  save(db);
  return publicUser(u);
}

// ---------- sessions (only token hashes are stored) ----------
function addSession(tokenHash, userId, days) {
  const db = load();
  const now = Date.now();
  db.sessions = db.sessions.filter((s) => new Date(s.expires).getTime() > now);
  db.sessions.push({ hash: tokenHash, userId, expires: new Date(now + days * 864e5).toISOString() });
  save(db);
}
function sessionUser(tokenHash) {
  const db = load();
  const s = db.sessions.find((x) => x.hash === tokenHash);
  if (!s || new Date(s.expires).getTime() < Date.now()) return null;
  return publicUser(db.users.find((u) => u.id === s.userId));
}
function removeSession(tokenHash) {
  const db = load();
  db.sessions = db.sessions.filter((s) => s.hash !== tokenHash);
  save(db);
}

// ---------- early access ----------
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

module.exports = {
  DB_FILE,
  all, get, byToken, create, update, remove,
  userByEmail, userWithHash, user, createUser, updateUser,
  addSession, sessionUser, removeSession,
  addToWaitlist, waitlist,
};
