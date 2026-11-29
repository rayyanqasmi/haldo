// Accounts for the dashboard: scrypt password hashes + random session tokens (stored hashed).
const crypto = require('crypto');

const SESSION_COOKIE = 'haldo_session';
const SESSION_DAYS = 30;

const scrypt = (password, salt) =>
  new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key)))
  );

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  const [alg, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const key = await scrypt(password, Buffer.from(salt, 'base64'));
  const want = Buffer.from(hash, 'base64');
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}

const newToken = () => crypto.randomBytes(32).toString('base64url');
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

const normEmail = (e) => String(e || '').trim().toLowerCase();
const validEmail = (e) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(e);

// Sign-up checks. Returns { values, errors }.
function checkSignup(f) {
  const values = { name: String(f.name || '').trim().slice(0, 80), email: normEmail(f.email) };
  const errors = {};
  if (!/\p{L}/u.test(values.name)) errors.name = 'Enter your name.';
  if (!validEmail(values.email)) errors.email = 'Enter a valid email, like you@studio.com.';
  const pw = String(f.password || '');
  if (pw.length < 10) errors.password = 'Use at least 10 characters.';
  else if (pw.length > 200) errors.password = 'That password is too long.';
  else if (values.email && pw.toLowerCase().includes(values.email.split('@')[0]) && values.email.split('@')[0].length > 3)
    errors.password = "Don't use your email name in your password.";
  return { values, errors };
}

function sessionCookie(token, secure) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
}
const clearCookie = (secure) => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;

// Simple in-memory limiter: max `n` hits per key per window.
function limiter(n, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= n) return false;
    list.push(now);
    hits.set(key, list);
    if (hits.size > 20000) hits.clear();
    return true;
  };
}

module.exports = {
  SESSION_COOKIE,
  SESSION_DAYS,
  hashPassword,
  verifyPassword,
  newToken,
  hashToken,
  normEmail,
  checkSignup,
  sessionCookie,
  clearCookie,
  limiter,
};
