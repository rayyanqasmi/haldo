// D1 storage with the same shape as lib/store.js, but async.
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const parse = (r) => (r ? JSON.parse(r.data) : null);
const publicUser = (u) => {
  if (!u) return null;
  const { passwordHash, ...rest } = u;
  return rest;
};

export function makeDb(D) {
  // ---------- deliveries ----------
  async function all(ownerId) {
    const q = ownerId === undefined
      ? D.prepare('SELECT data FROM handoffs ORDER BY created_at DESC')
      : D.prepare('SELECT data FROM handoffs WHERE owner_id = ? ORDER BY created_at DESC').bind(ownerId);
    return (await q.all()).results.map(parse);
  }
  const get = async (id) => parse(await D.prepare('SELECT data FROM handoffs WHERE id = ?').bind(id).first());
  const byToken = async (t) => parse(await D.prepare('SELECT data FROM handoffs WHERE token = ?').bind(String(t)).first());

  const write = (h) =>
    D.prepare('UPDATE handoffs SET status = ?, owner_id = ?, data = ? WHERE id = ?').bind(h.status, h.ownerId || null, JSON.stringify(h), h.id).run();

  async function create(fields) {
    const h = {
      id: hex(6),
      token: b64url(crypto.getRandomValues(new Uint8Array(18))),
      createdAt: new Date().toISOString(),
      status: 'awaiting_payment',
      approval: null,
      payment: null,
      log: [],
      ...fields,
    };
    await D.prepare('INSERT INTO handoffs (id, owner_id, token, status, created_at, data) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(h.id, h.ownerId || null, h.token, h.status, h.createdAt, JSON.stringify(h))
      .run();
    return h;
  }
  // Read-modify-write one delivery. fn may be async.
  async function update(id, fn) {
    const h = await get(id);
    if (!h) return null;
    await fn(h);
    await write(h);
    return h;
  }
  const remove = (id) => D.prepare('DELETE FROM handoffs WHERE id = ?').bind(id).run();

  // ---------- accounts ----------
  const userRow = async (where, v) => parse(await D.prepare(`SELECT data FROM users WHERE ${where} = ?`).bind(v).first());
  const user = async (id) => publicUser(await userRow('id', id));
  const userByEmail = async (email) => publicUser(await userRow('email', email));
  const userWithHash = (email) => userRow('email', email);
  async function createUser({ email, name, passwordHash }) {
    const u = { id: hex(6), email, name, passwordHash, createdAt: new Date().toISOString(), stripe: null };
    try {
      await D.prepare('INSERT INTO users (id, email, data) VALUES (?, ?, ?)').bind(u.id, email, JSON.stringify(u)).run();
    } catch {
      return null; // email taken
    }
    return publicUser(u);
  }
  async function updateUser(id, fn) {
    const u = await userRow('id', id);
    if (!u) return null;
    await fn(u);
    await D.prepare('UPDATE users SET data = ? WHERE id = ?').bind(JSON.stringify(u), id).run();
    return publicUser(u);
  }

  // ---------- sessions (only token hashes are stored) ----------
  async function addSession(hash, userId, days) {
    const now = Date.now();
    await D.batch([
      D.prepare('DELETE FROM sessions WHERE expires < ?').bind(now),
      D.prepare('INSERT INTO sessions (hash, user_id, expires) VALUES (?, ?, ?)').bind(hash, userId, now + days * 864e5),
    ]);
  }
  async function sessionUser(hash) {
    const s = await D.prepare('SELECT user_id, expires FROM sessions WHERE hash = ?').bind(hash).first();
    if (!s || s.expires < Date.now()) return null;
    return user(s.user_id);
  }
  const removeSession = (hash) => D.prepare('DELETE FROM sessions WHERE hash = ?').bind(hash).run();

  // ---------- rate limiting: at most n hits per key per window ----------
  async function allow(key, n, windowMs) {
    const now = Date.now();
    const { c } = await D.prepare('SELECT COUNT(*) AS c FROM attempts WHERE key = ? AND at > ?').bind(key, now - windowMs).first();
    if (c >= n) return false;
    await D.batch([
      D.prepare('INSERT INTO attempts (key, at) VALUES (?, ?)').bind(key, now),
      D.prepare('DELETE FROM attempts WHERE at < ?').bind(now - 864e5),
    ]);
    return true;
  }

  const removeUserSessions = (userId) => D.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();

  // ---------- one-time email links ----------
  async function addToken(hash, userId, kind, ms) {
    await D.batch([
      D.prepare('DELETE FROM tokens WHERE expires < ? OR (user_id = ? AND kind = ?)').bind(Date.now(), userId, kind),
      D.prepare('INSERT INTO tokens (hash, user_id, kind, expires) VALUES (?, ?, ?, ?)').bind(hash, userId, kind, Date.now() + ms),
    ]);
  }
  // Returns the user id and deletes the token (single use). null if unknown or expired.
  async function useToken(hash, kind) {
    const t = await D.prepare('SELECT user_id, expires FROM tokens WHERE hash = ? AND kind = ?').bind(hash, kind).first();
    if (!t) return null;
    await D.prepare('DELETE FROM tokens WHERE hash = ?').bind(hash).run();
    return t.expires < Date.now() ? null : t.user_id;
  }
  const peekToken = async (hash, kind) => {
    const t = await D.prepare('SELECT user_id, expires FROM tokens WHERE hash = ? AND kind = ?').bind(hash, kind).first();
    return t && t.expires >= Date.now() ? t.user_id : null;
  };

  return { all, get, byToken, create, update, remove, user, userByEmail, userWithHash, createUser, updateUser, addSession, sessionUser, removeSession, removeUserSessions, addToken, useToken, peekToken, allow };
}
