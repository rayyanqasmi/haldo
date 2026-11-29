// Haldo: client previews the live project with a watermark, approves & pays,
// and ownership (GitHub repo, notes, checklist) is handed over automatically.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// --- tiny .env loader (no dependency) ---
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const store = require('./lib/store');
const views = require('./lib/views');
const stripe = require('./lib/stripe');
const { proxy } = require('./lib/proxy');
const { markPaidAndHandOver, log } = require('./lib/handover');
const files = require('./lib/files');
const watermark = require('./lib/watermark');

// Queue a burned-in watermark for one preview file and record the result on the handoff.
function queueWatermark(handoffId, name) {
  const setWm = (wm) =>
    store.update(handoffId, (x) => {
      const f = (x.previews || []).find((p) => p.name === name);
      if (f) f.wm = wm;
    });
  const h = store.get(handoffId);
  const f = (h?.previews || []).find((p) => p.name === name);
  if (!f) return;
  if (f.kind !== 'image' && f.kind !== 'video')
    return setWm({ status: 'failed', error: 'Only images and video can be watermarked. Upload a PNG, JPG, WebP, MP4, MOV or WebM.' });
  if (f.type === 'image/svg+xml')
    return setWm({ status: 'failed', error: 'SVGs can’t be watermarked. Export a PNG or JPG for the preview.' });
  if (!watermark.isAvailable()) return setWm({ status: 'overlay' });
  const out = files.wmName(name, f.kind);
  setWm({ status: 'processing', file: out });
  watermark
    .enqueue(async () => {
      if (!(await files.ensureLocal(handoffId, 'preview', name))) throw new Error('the original upload is missing');
      return watermark.burn(files.pathFor(handoffId, 'preview', name), files.pathFor(handoffId, 'preview-wm', out), f.kind);
    })
    .then(() => {
      files.backup(handoffId, 'preview-wm', out);
      setWm({ status: 'ready', file: out });
    })
    .catch((e) => {
      console.error(`Watermark failed for ${name}:`, e.message);
      setWm({ status: 'failed', file: out, error: `Couldn’t process this file (${e.message.slice(0, 160)}).` });
    });
}

// Pick up anything that was still processing when the server stopped.
for (const h of store.all())
  for (const p of h.previews || []) {
    const redo = p.wm?.status === 'processing' || (p.wm?.status === 'overlay' && watermark.isAvailable());
    if (h.status === 'awaiting_payment' && (redo || !p.wm)) queueWatermark(h.id, p.name);
  }

const { validateDelivery } = require('./lib/validate');
const dash = require('./lib/dash');
const { readiness } = require('./lib/roles');
const auth = require('./lib/auth');
const payouts = require('./lib/payouts');

const PORT = Number(process.env.PORT || 3000);
// Render sets RENDER_EXTERNAL_URL automatically; BASE_URL wins if you add a custom domain.
const BASE_URL = (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
// The dashboard is the same server on the "dashboard." subdomain: haldo.app -> dashboard.haldo.app.
// Locally that's http://dashboard.localhost:3000 (browsers resolve *.localhost to this machine).
const DASH_URL = (
  process.env.DASHBOARD_URL ||
  (() => {
    const u = new URL(BASE_URL);
    u.hostname = 'dashboard.' + u.hostname.replace(/^www\./, '');
    return u.origin;
  })()
).replace(/\/$/, '');
const DASH_HOST = new URL(DASH_URL).host.toLowerCase();
const SECURE = BASE_URL.startsWith('https://');
const PROD = process.env.NODE_ENV === 'production';
// Haldo's own account (sees the early-access list). Everyone else is a regular freelancer.
const ADMIN_EMAIL = auth.normEmail(process.env.ADMIN_EMAIL || '');
const loginLimit = auth.limiter(10, 10 * 60e3);
const signupLimit = auth.limiter(5, 60 * 60e3);
// Behind a host's proxy the socket address is the proxy; the first X-Forwarded-For hop is the client.
const clientIp = (req) => (PROD && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;
const COOKIE = 'haldo_preview';
// Behind the Cloudflare Worker (dashboard.haldo.app -> Hugging Face) the real host arrives in X-Forwarded-Host.
const TRUST_FWD_HOST = process.env.TRUST_FORWARDED_HOST === '1';
const hostOf = (req) => String((TRUST_FWD_HOST && req.headers['x-forwarded-host']) || req.headers.host || '').toLowerCase();

// ---------- helpers ----------
const send = (res, status, html, headers = {}) => {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
  res.end(html);
};
const redirect = (res, to) => {
  res.writeHead(303, { location: to });
  res.end();
};
const readBody = (req, limit = 1e6) =>
  new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > limit) reject(new Error('Body too large')), req.destroy();
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
const parseForm = async (req) => Object.fromEntries(new URLSearchParams(await readBody(req)));
const cookies = (req) =>
  Object.fromEntries(
    (req.headers.cookie || '')
      .split(';')
      .map((c) => c.trim().split('='))
      .filter((p) => p[0])
      .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))])
  );

function currentUser(req) {
  const t = cookies(req)[auth.SESSION_COOKIE];
  return t ? store.sessionUser(auth.hashToken(t)) : null;
}
function startSession(userId) {
  const t = auth.newToken();
  store.addSession(auth.hashToken(t), userId, auth.SESSION_DAYS);
  return auth.sessionCookie(t, SECURE);
}
// Only redirect back to our own paths after login.
const safeNext = (n) => (typeof n === 'string' && /^\/(?!\/)[\w\-/?=&%.#]*$/.test(n) && !n.startsWith('/login') ? n : '/');
// Checked when no account matches, so a missing account takes as long as a wrong password.
const DUMMY_HASH = 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(64).toString('base64');

// Everything the dashboard pages need besides the deliveries themselves.
function dashCtx(user) {
  const key = process.env.STRIPE_SECRET_KEY || '';
  const isAdmin = Boolean(ADMIN_EMAIL) && user.email === ADMIN_EMAIL;
  const mineAll = store.all(user.id);
  return {
    user,
    isAdmin,
    all: mineAll,
    // Landing-page signups: Haldo's own list, only for the Haldo admin account.
    waitlist: isAdmin ? store.waitlist() : [],
    payout: payouts.payoutState(user),
    countries: payouts.countryOptions(),
    unpaid: { count: payouts.unpaidCount(user.id), limit: payouts.UNPAID_LIMIT },
    freeLeft: !mineAll.some((h) => h.payment && h.payment.method !== 'demo'),
    env: {
      baseUrl: BASE_URL,
      baseHost: new URL(BASE_URL).host,
      dashUrl: DASH_URL,
      stripe: !key ? 'demo' : key.startsWith('sk_live_') || key.startsWith('rk_live_') ? 'live' : 'test',
      webhook: Boolean(process.env.STRIPE_WEBHOOK_SECRET),
      github: Boolean(process.env.GITHUB_TOKEN),
      ffmpeg: watermark.isAvailable(),
    },
  };
}

const waitHits = new Map();
const STATIC = {
  '/static/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/static/dash.css': ['public/dash.css', 'text/css; charset=utf-8'],
  '/static/upload.js': ['public/upload.js', 'text/javascript; charset=utf-8'],
};

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, BASE_URL);
  const p = url.pathname;
  const m = (re) => p.match(re);
  let match;

  if (p === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('ok');
  }
  if (STATIC[p]) {
    const [file, type] = STATIC[p];
    res.writeHead(200, { 'content-type': type });
    return res.end(fs.readFileSync(path.join(__dirname, file)));
  }
  // dashboard.haldo.app: the freelancer's app. Client links (/h/...) still work there too.
  const host = hostOf(req);
  if ((host === DASH_HOST || host.startsWith('dashboard.')) && !p.startsWith('/h/')) return dashboard(req, res, url);
  if (p === '/' || p === '/favicon.ico') {
    if (p === '/favicon.ico' && cookies(req)[COOKIE]) return previewFallback(req, res, p);
    if (p === '/') {
      // inside the preview iframe, "/" belongs to the staging site
      if (req.headers['sec-fetch-dest'] === 'iframe' && cookies(req)[COOKIE]) return previewFallback(req, res, p);
      // In production the website is hosted separately (haldo.app on Netlify).
      if (process.env.MARKETING_URL) return redirect(res, process.env.MARKETING_URL);
      // Same file that is published online; wrap it in a document skeleton here.
      const landing = fs.readFileSync(path.join(__dirname, 'landing.html'), 'utf8');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(
        '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
          '<style>body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>' +
          landing.replace('</style>', '</style></head><body>') +
          '</body></html>'
      );
    }
    res.writeHead(404);
    return res.end();
  }

  // ---- early-access signups from the landing page ----
  if (p === '/waitlist' && req.method === 'POST') {
    // public endpoint: at most 5 signups per IP per 10 minutes
    const ip = clientIp(req), now = Date.now();
    const hits = (waitHits.get(ip) || []).filter((t) => now - t < 10 * 60e3);
    if (hits.length >= 5) {
      res.writeHead(429, { 'content-type': 'application/json' });
      return res.end('{"ok":false,"error":"too many signups, try again later"}');
    }
    waitHits.set(ip, hits.concat(now));
    if (waitHits.size > 10000) waitHits.clear();
    let email = '';
    try {
      const raw = await readBody(req, 2000);
      email = String((req.headers['content-type'] || '').includes('json') ? JSON.parse(raw).email : new URLSearchParams(raw).get('email') || '');
    } catch {}
    email = email.trim().toLowerCase();
    if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(email)) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end('{"ok":false,"error":"invalid email"}');
    }
    store.addToWaitlist(email, 'landing');
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"ok":true}');
  }

  // Old /admin URLs now live on the dashboard subdomain.
  if (p === '/admin' || p.startsWith('/admin/')) {
    const rest = p.replace(/^\/admin\/?/, '');
    return redirect(res, DASH_URL + (rest ? '/deliveries/' + rest : '/'));
  }

  // ---- client page ----
  if ((match = m(/^\/h\/([\w-]+)$/)) && req.method === 'GET') {
    const h = store.byToken(match[1]);
    if (!h) return send(res, 404, views.message('Link not found', 'This link is invalid or was deleted.'));
    return send(res, 200, views.clientPage(h, { demoPayment: !stripe.enabled(), error: url.searchParams.get('error') }));
  }

  if ((match = m(/^\/h\/([\w-]+)\/pay$/)) && req.method === 'POST') {
    const h = store.byToken(match[1]);
    if (!h) return send(res, 404, views.message('Link not found', 'This link is invalid.'));
    if (h.status !== 'awaiting_payment') return redirect(res, `/h/${h.token}`);
    if (!readiness(h).ok)
      return redirect(res, `/h/${h.token}?error=${encodeURIComponent("Your freelancer hasn't finished preparing this delivery yet, so it can't be paid.")}`);
    const owner = h.ownerId ? store.user(h.ownerId) : null;
    if (stripe.enabled() && payouts.payoutState(owner) !== 'ready')
      return redirect(res, `/h/${h.token}?error=${encodeURIComponent("Your freelancer hasn't finished setting up payouts yet, so this can't be paid. Let them know.")}`);
    const f = await parseForm(req);
    if (f.approve !== 'yes' || !/\p{L}.*\p{L}/u.test(f.name || ''))
      return redirect(res, `/h/${h.token}?error=${encodeURIComponent('Enter your real name and tick the approval box.')}`);

    store.update(h.id, (x) => {
      x.approval = { name: f.name.trim().slice(0, 120), at: new Date().toISOString(), ip: clientIp(req) };
      log(x, 'ok', `Work approved by ${x.approval.name}.`);
    });

    if (!stripe.enabled()) {
      await markPaidAndHandOver(h.id, { method: 'demo', ref: 'no real payment' });
      return redirect(res, `/h/${h.token}`);
    }
    try {
      const cur = store.get(h.id);
      const { fee } = payouts.feeFor(cur);
      const session = await stripe.createCheckout(cur, BASE_URL, { destination: owner.stripe.account, fee });
      return redirect(res, session.url);
    } catch (e) {
      return redirect(res, `/h/${h.token}?error=${encodeURIComponent('Payment could not start: ' + e.message)}`);
    }
  }

  if ((match = m(/^\/h\/([\w-]+)\/paid$/)) && req.method === 'GET') {
    const h = store.byToken(match[1]);
    if (!h) return send(res, 404, views.message('Link not found', 'This link is invalid.'));
    const sid = url.searchParams.get('session_id');
    if (stripe.enabled() && sid && h.status === 'awaiting_payment') {
      try {
        const s = await stripe.getSession(sid);
        if (s.payment_status === 'paid' && s.metadata?.token === h.token)
          await markPaidAndHandOver(h.id, { method: 'stripe', ref: s.payment_intent || s.id, fee: Number(s.metadata?.fee || 0) });
      } catch (e) {
        console.error('Stripe verify failed:', e.message);
      }
    }
    return redirect(res, `/h/${h.token}`);
  }

  // ---- design / video previews (watermark is drawn over them on the client page while unpaid) ----
  if ((match = m(/^\/h\/([\w-]+)\/media\/(.+)$/)) && (req.method === 'GET' || req.method === 'HEAD')) {
    const h = store.byToken(match[1]);
    const name = decodeURIComponent(match[2]);
    const f = (h?.previews || []).find((p) => p.name === name);
    if (!f) return send(res, 404, views.message('Not found', 'No such preview.'));
    if (h.status !== 'awaiting_payment') return files.serve(req, res, h.id, 'preview', name);
    // Unpaid: only the burned-in copy. If ffmpeg isn't installed, fall back to the original + CSS overlay.
    if (f.wm?.status === 'ready') return files.serve(req, res, h.id, 'preview-wm', f.wm.file);
    if (f.wm?.status === 'overlay') return files.serve(req, res, h.id, 'preview', name);
    res.writeHead(409, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    return res.end('The watermarked preview is not ready yet.');
  }

  // ---- final deliverables: only after payment ----
  if ((match = m(/^\/h\/([\w-]+)\/files\/(.+)$/)) && (req.method === 'GET' || req.method === 'HEAD')) {
    const h = store.byToken(match[1]);
    const name = decodeURIComponent(match[2]);
    if (!h || !(h.finals || []).some((f) => f.name === name)) return send(res, 404, views.message('Not found', 'No such file.'));
    if (h.status === 'awaiting_payment')
      return send(res, 402, views.message('Locked until payment', 'This file unlocks as soon as the payment clears.'));
    return files.serve(req, res, h.id, 'final', name, { download: true });
  }

  // ---- client feedback (timestamped for video) ----
  if ((match = m(/^\/h\/([\w-]+)\/comment$/)) && req.method === 'POST') {
    const h = store.byToken(match[1]);
    if (!h) return send(res, 404, views.message('Link not found', 'This link is invalid.'));
    const f = await parseForm(req);
    const text = (f.text || '').trim().slice(0, 2000);
    if (text) {
      const t = Number(f.t);
      store.update(h.id, (x) => {
        x.comments = x.comments || [];
        x.comments.push({
          name: (f.name || '').trim().slice(0, 80) || x.clientName,
          text,
          t: Number.isFinite(t) && t >= 0 ? Math.round(t * 10) / 10 : null,
          file: files.safeName(f.file || ''),
          at: new Date().toISOString(),
        });
        log(x, 'info', `Feedback from ${x.comments.at(-1).name}.`, false);
      });
    }
    return redirect(res, `/h/${h.token}#feedback`);
  }

  // ---- Stripe webhook (backup in case the client closes the tab before redirect) ----
  if (p === '/webhooks/stripe' && req.method === 'POST') {
    const raw = await readBody(req);
    if (!stripe.verifyWebhook(raw, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET)) {
      res.writeHead(400);
      return res.end('bad signature');
    }
    const event = JSON.parse(raw);
    if (event.type === 'checkout.session.completed' && event.data.object.payment_status === 'paid') {
      const s = event.data.object;
      const h = store.byToken(s.metadata?.token || '');
      if (h) await markPaidAndHandOver(h.id, { method: 'stripe', ref: s.payment_intent || s.id, fee: Number(s.metadata?.fee || 0) });
    }
    res.writeHead(200);
    return res.end('ok');
  }

  // ---- watermarked preview ----
  if ((match = m(/^\/p\/([\w-]+)(\/.*)?$/))) {
    const h = store.byToken(match[1]);
    if (!h || !h.stagingUrl) return send(res, 404, views.message('Preview not found', 'Invalid preview link.'));
    res.setHeader('set-cookie', `${COOKIE}=${h.token}; Path=/; HttpOnly; SameSite=Lax${SECURE ? '; Secure' : ''}`);
    return proxy(req, res, h, match[2] || '/');
  }

  // Root-relative asset/link requests from inside the preview (e.g. /styles.css, /about)
  if (cookies(req)[COOKIE]) return previewFallback(req, res, p);

  send(res, 404, views.message('Not found', 'Page not found.'));
}

// ---------- dashboard (dashboard.haldo.app) ----------
async function dashboard(req, res, url) {
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const m = (re) => p.match(re);
  const GET = req.method === 'GET' || req.method === 'HEAD';
  const POST = req.method === 'POST';
  let match;

  // Forms only from our own pages (the session cookie is SameSite=Lax as well).
  if (POST && req.headers.origin && req.headers.origin !== 'null') {
    let ok = false;
    try {
      ok = new URL(req.headers.origin).host.toLowerCase() === hostOf(req);
    } catch {}
    if (!ok) return send(res, 403, views.message('Blocked', 'That form came from another site.'));
  }

  // ---- log in / sign up / log out ----
  if (p === '/login' || p === '/signup') {
    const mode = p.slice(1);
    if (GET) return currentUser(req) ? redirect(res, '/') : send(res, 200, dash.authPage({ mode, next: url.searchParams.get('next') || '' }));
    if (!POST) return send(res, 405, views.message('Not allowed', ''));
    const f = await parseForm(req);
    const ip = clientIp(req);
    if (mode === 'login') {
      const email = auth.normEmail(f.email);
      if (!loginLimit(ip) || !loginLimit('e:' + email))
        return send(res, 429, dash.authPage({ mode, values: { email }, next: f.next, error: 'Too many attempts. Wait a few minutes and try again.' }));
      const u = store.userWithHash(email);
      const ok = await auth.verifyPassword(String(f.password || ''), u ? u.passwordHash : DUMMY_HASH);
      if (!u || !ok) return send(res, 401, dash.authPage({ mode, values: { email }, next: f.next, error: 'Wrong email or password.' }));
      res.setHeader('set-cookie', startSession(u.id));
      return redirect(res, safeNext(f.next));
    }
    const { values, errors } = auth.checkSignup(f);
    if (!Object.keys(errors).length && store.userByEmail(values.email)) errors.email = 'There is already an account with this email. Log in instead.';
    if (Object.keys(errors).length) return send(res, 422, dash.authPage({ mode, values, errors }));
    if (!signupLimit(ip)) return send(res, 429, dash.authPage({ mode, values, error: 'Too many sign-ups from this network. Try again in an hour.' }));
    const u = store.createUser({ email: values.email, name: values.name, passwordHash: await auth.hashPassword(String(f.password)) });
    if (!u) return send(res, 422, dash.authPage({ mode, values, errors: { email: 'There is already an account with this email. Log in instead.' } }));
    res.setHeader('set-cookie', startSession(u.id));
    return redirect(res, '/?welcome=1');
  }
  if (POST && p === '/logout') {
    const t = cookies(req)[auth.SESSION_COOKIE];
    if (t) store.removeSession(auth.hashToken(t));
    res.setHeader('set-cookie', auth.clearCookie(SECURE));
    return redirect(res, '/login');
  }

  const user = currentUser(req);
  if (!user) {
    if (GET) return redirect(res, '/login' + (p !== '/' ? `?next=${encodeURIComponent(p + url.search)}` : ''));
    res.writeHead(401, { 'content-type': 'application/json' });
    return res.end('{"ok":false,"error":"Your session ended. Log in again."}');
  }
  const ctx = () => dashCtx(store.user(user.id));
  const mine = (hid) => {
    const h = store.get(hid);
    return h && h.ownerId === user.id ? h : null;
  };

  if (GET && p === '/') return send(res, 200, dash.overview(ctx(), { welcome: url.searchParams.has('welcome') }));
  if (GET && p === '/deliveries')
    return send(res, 200, dash.deliveries(ctx(), { filter: url.searchParams.get('status') || 'all', client: url.searchParams.get('client') || '' }));
  if (GET && p === '/deliveries/new') return send(res, 200, dash.newDelivery(ctx(), {}));
  if (GET && p === '/clients') return send(res, 200, dash.clients(ctx()));
  if (GET && p === '/payments') return send(res, 200, dash.payments(ctx()));
  if (GET && p === '/waitlist') {
    const c = ctx();
    return c.isAdmin ? send(res, 200, dash.waitlistPage(c)) : send(res, 404, dash.notFound(c));
  }
  if (GET && p === '/settings') {
    if (user.stripe?.account && !user.stripe.ready) await payouts.syncAccount(user.id).catch((e) => console.error('Stripe account check failed:', e.message));
    return send(res, 200, dash.settings(ctx(), { error: url.searchParams.get('payout_error') || '', done: url.searchParams.has('payouts') }));
  }

  // ---- payouts (Stripe Connect) ----
  const payoutError = (e) => redirect(res, '/settings?payout_error=' + encodeURIComponent('Stripe said: ' + e.message) + '#payouts');
  if (POST && p === '/payouts/connect') {
    if (!stripe.enabled()) return redirect(res, '/settings');
    const f = await parseForm(req);
    try {
      let acct = user.stripe?.account;
      if (!acct) {
        const country = String(f.country || '').toUpperCase();
        if (!payouts.COUNTRIES.includes(country)) return redirect(res, '/settings?payout_error=' + encodeURIComponent('Pick the country you live in.') + '#payouts');
        const a = await stripe.createAccount({ email: user.email, country, recipient: country !== payouts.PLATFORM_COUNTRY, userId: user.id });
        acct = a.id;
        store.updateUser(user.id, (x) => (x.stripe = { account: a.id, country, ready: false, createdAt: new Date().toISOString() }));
      }
      const link = await stripe.accountLink(acct, `${DASH_URL}/payouts/refresh`, `${DASH_URL}/payouts/return`);
      return redirect(res, link.url);
    } catch (e) {
      return payoutError(e);
    }
  }
  if (GET && p === '/payouts/refresh') {
    if (!user.stripe?.account) return redirect(res, '/settings#payouts');
    try {
      return redirect(res, (await stripe.accountLink(user.stripe.account, `${DASH_URL}/payouts/refresh`, `${DASH_URL}/payouts/return`)).url);
    } catch (e) {
      return payoutError(e);
    }
  }
  if (GET && p === '/payouts/return') {
    await payouts.syncAccount(user.id).catch((e) => console.error('Stripe account check failed:', e.message));
    return redirect(res, '/settings?payouts=1#payouts');
  }
  if (POST && p === '/payouts/dashboard') {
    if (!user.stripe?.account) return redirect(res, '/settings#payouts');
    try {
      return redirect(res, (await stripe.loginLink(user.stripe.account)).url);
    } catch (e) {
      return payoutError(e);
    }
  }

  if (POST && p === '/deliveries/new') {
    const f = await parseForm(req);
    if (payouts.atUnpaidLimit(user.id)) return send(res, 422, dash.newDelivery(ctx(), { values: f, errors: {} }));
    const { values: v, errors } = await validateDelivery(f);
    if (Object.keys(errors).length) return send(res, 422, dash.newDelivery(ctx(), { values: { ...f, ...v, checklist: v.checklistRaw }, errors }));
    const h = store.create({
      ownerId: user.id,
      project: v.project,
      clientName: v.clientName,
      role: v.role,
      kind: v.kind,
      stagingUrl: v.stagingUrl,
      sourceUrl: v.sourceUrl,
      previews: [],
      finals: [],
      comments: [],
      amount: v.amount,
      currency: v.currency,
      githubRepo: v.githubRepo,
      githubNewOwner: v.githubNewOwner,
      checklist: v.checklist,
      lockedNotes: v.lockedNotes,
    });
    store.update(h.id, (x) => log(x, 'info', 'Delivery created.', false));
    return redirect(res, `/deliveries/${h.id}`);
  }

  if (GET && (match = m(/^\/deliveries\/([a-f0-9]+)$/))) {
    const h = mine(match[1]);
    if (!h) return send(res, 404, dash.notFound(ctx()));
    return send(res, 200, dash.detail(ctx(), h));
  }
  if (POST && (match = m(/^\/deliveries\/([a-f0-9]+)\/delete$/))) {
    if (!mine(match[1])) return send(res, 404, dash.notFound(ctx()));
    store.remove(match[1]);
    files.removeAll(match[1]);
    return redirect(res, '/deliveries');
  }

  // Upload protocol shared with the Cloudflare version (public/upload.js). Locally the file goes to
  // /upload below and ffmpeg makes the watermarked copy, so the browser skips steps 3 and 4.
  if (POST && (match = m(/^\/deliveries\/([a-f0-9]+)\/upload-url$/))) {
    if (!mine(match[1])) return send(res, 404, '{"ok":false}', { 'content-type': 'application/json' });
    let b = {};
    try {
      b = JSON.parse(await readBody(req, 10000));
    } catch {}
    const slot = b.slot === 'preview' ? 'preview' : 'final';
    const name = files.safeName(b.name);
    return send(res, 200, JSON.stringify({ ok: true, name, method: 'POST', url: `/deliveries/${match[1]}/upload?slot=${slot}&name=${encodeURIComponent(name)}`, watermark: null, finalize: false }), {
      'content-type': 'application/json',
    });
  }

  // Raw-body upload (one file per request): ?slot=preview|final&name=...
  if (POST && (match = m(/^\/deliveries\/([a-f0-9]+)\/upload$/))) {
    const h = mine(match[1]);
    const json = (status, obj) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (!h) return json(404, { ok: false, error: 'No such delivery' });
    const slot = url.searchParams.get('slot');
    try {
      const saved = await files.saveUpload(req, h.id, slot, url.searchParams.get('name'));
      store.update(h.id, (x) => {
        const key = slot === 'preview' ? 'previews' : 'finals';
        x[key] = (x[key] || []).filter((f) => f.name !== saved.name).concat(saved);
        log(x, 'info', `${slot === 'preview' ? 'Preview' : 'Deliverable'} uploaded: ${saved.name}.`, false);
      });
      if (slot === 'preview') queueWatermark(h.id, saved.name);
      return json(200, { ok: true, file: saved });
    } catch (e) {
      return json(400, { ok: false, error: e.message });
    }
  }

  if (POST && (match = m(/^\/deliveries\/([a-f0-9]+)\/file\/delete$/))) {
    if (!mine(match[1])) return send(res, 404, dash.notFound(ctx()));
    const f = await parseForm(req);
    const key = f.slot === 'preview' ? 'previews' : 'finals';
    files.removeFile(match[1], f.slot, f.name);
    if (f.slot === 'preview') {
      const prev = (store.get(match[1])?.previews || []).find((y) => y.name === files.safeName(f.name));
      if (prev?.wm?.file) files.removeFile(match[1], 'preview-wm', prev.wm.file);
    }
    store.update(match[1], (x) => {
      x[key] = (x[key] || []).filter((y) => y.name !== files.safeName(f.name));
    });
    return redirect(res, `/deliveries/${match[1]}#files`);
  }

  return send(res, 404, dash.notFound(ctx()));
}

function previewFallback(req, res, p) {
  const h = store.byToken(cookies(req)[COOKIE]);
  if (!h || !h.stagingUrl) return send(res, 404, views.message('Not found', 'Page not found.'));
  return proxy(req, res, h, p);
}

http
  .createServer((req, res) =>
    handle(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) send(res, 500, views.message('Something went wrong', e.message));
      else res.end();
    })
  )
  .listen(PORT, () => {
    console.log(`Haldo website:   ${BASE_URL}`);
    console.log(`Haldo dashboard: ${DASH_URL}`);
    if (!stripe.enabled()) console.log('  Payments: DEMO mode (no STRIPE_SECRET_KEY)');
    if (!process.env.GITHUB_TOKEN) console.log('  GitHub:   DEMO mode (no GITHUB_TOKEN)');
    if (!ADMIN_EMAIL) console.log('  Admin:    set ADMIN_EMAIL to see the early-access list in the dashboard');
  });
