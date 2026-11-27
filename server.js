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
    .enqueue(() => watermark.burn(files.pathFor(handoffId, 'preview', name), files.pathFor(handoffId, 'preview-wm', out), f.kind))
    .then(() => setWm({ status: 'ready', file: out }))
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
if (PROD && !process.env.ADMIN_PASSWORD) {
  console.error('Refusing to start: set ADMIN_PASSWORD so the dashboard is not open to the internet.');
  process.exit(1);
}
// Behind a host's proxy the socket address is the proxy; the first X-Forwarded-For hop is the client.
const clientIp = (req) => (PROD && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;
const COOKIE = 'haldo_preview';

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

function adminAuthOk(req) {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return true;
  const m = (req.headers.authorization || '').match(/^Basic (.+)$/);
  if (!m) return false;
  const [user, pass] = Buffer.from(m[1], 'base64').toString().split(':');
  const a = Buffer.from(`${user}:${pass}`);
  const b = Buffer.from(`admin:${pw}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Everything the dashboard pages need besides the deliveries themselves.
function dashCtx() {
  const key = process.env.STRIPE_SECRET_KEY || '';
  return {
    all: store.all(),
    // Landing-page signups: Haldo's own list, kept off the sidebar (open /waitlist directly).
    waitlist: store.waitlist(),
    env: {
      baseUrl: BASE_URL,
      baseHost: new URL(BASE_URL).host,
      dashUrl: DASH_URL,
      stripe: !key ? 'demo' : key.startsWith('sk_live_') || key.startsWith('rk_live_') ? 'live' : 'test',
      webhook: Boolean(process.env.STRIPE_WEBHOOK_SECRET),
      github: Boolean(process.env.GITHUB_TOKEN),
      ffmpeg: watermark.isAvailable(),
      password: Boolean(process.env.ADMIN_PASSWORD),
    },
  };
}

const waitHits = new Map();
const STATIC = {
  '/static/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/static/dash.css': ['public/dash.css', 'text/css; charset=utf-8'],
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
  const host = String(req.headers.host || '').toLowerCase();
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
      const session = await stripe.createCheckout(store.get(h.id), BASE_URL);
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
          await markPaidAndHandOver(h.id, { method: 'stripe', ref: s.payment_intent || s.id });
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
      if (h) await markPaidAndHandOver(h.id, { method: 'stripe', ref: s.payment_intent || s.id });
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
  if (!adminAuthOk(req)) {
    res.writeHead(401, { 'www-authenticate': 'Basic realm="Haldo dashboard"', 'content-type': 'text/plain' });
    return res.end('Login required');
  }
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const m = (re) => p.match(re);
  const GET = req.method === 'GET' || req.method === 'HEAD';
  const POST = req.method === 'POST';
  let match;

  if (GET && p === '/') return send(res, 200, dash.overview(dashCtx()));
  if (GET && p === '/deliveries')
    return send(res, 200, dash.deliveries(dashCtx(), { filter: url.searchParams.get('status') || 'all', client: url.searchParams.get('client') || '' }));
  if (GET && p === '/deliveries/new') return send(res, 200, dash.newDelivery(dashCtx(), {}));
  if (GET && p === '/clients') return send(res, 200, dash.clients(dashCtx()));
  if (GET && p === '/payments') return send(res, 200, dash.payments(dashCtx()));
  if (GET && p === '/waitlist') return send(res, 200, dash.waitlistPage(dashCtx()));
  if (GET && p === '/settings') return send(res, 200, dash.settings(dashCtx()));

  if (POST && p === '/deliveries/new') {
    const f = await parseForm(req);
    const { values: v, errors } = await validateDelivery(f);
    if (Object.keys(errors).length) return send(res, 422, dash.newDelivery(dashCtx(), { values: { ...f, ...v, checklist: v.checklistRaw }, errors }));
    const h = store.create({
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
    const h = store.get(match[1]);
    if (!h) return send(res, 404, dash.notFound(dashCtx()));
    return send(res, 200, dash.detail(dashCtx(), h));
  }
  if (POST && (match = m(/^\/deliveries\/([a-f0-9]+)\/delete$/))) {
    store.remove(match[1]);
    files.removeAll(match[1]);
    return redirect(res, '/deliveries');
  }

  // Raw-body upload (one file per request): ?slot=preview|final&name=...
  if (POST && (match = m(/^\/deliveries\/([a-f0-9]+)\/upload$/))) {
    const h = store.get(match[1]);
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

  return send(res, 404, dash.notFound(dashCtx()));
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
  });
