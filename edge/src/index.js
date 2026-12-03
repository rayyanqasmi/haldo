// Haldo on Cloudflare Workers.
//   dashboard.haldo.app  the freelancer dashboard (accounts, deliveries, payouts)
//   pay.haldo.app        client links (/h/...), watermarked previews, Stripe webhook
// Same pages as the Node server (lib/views.js, lib/dash.js); storage is D1 + Supabase.
import views from '../../lib/views.js';
import soon from '../../lib/soon.js';
import dash from '../../lib/dash.js';
import roles from '../../lib/roles.js';
import validate from '../../lib/validate.js';
import authLib from '../../lib/auth.js';
import STYLE from '../../public/style.css';
import DASH_CSS from '../../public/dash.css';
import UPLOAD_JS from '../../public/upload.js';
import { makeDb } from './db.js';
import { hashPassword, verifyPassword, newToken, sha256hex, verifyStripe } from './crypto.js';
import { makeStorage, MAX_BYTES, typeOf, kindOf, safeName, looksLike, PREVIEWABLE, imageSize } from './storage.js';
import { sealNotes, openNotes } from './crypto.js';
import { stripe, feeFor, payoutState, syncAccount, unpaidLimit, platformCountry, countryOptions, COUNTRIES } from './money.js';
import { markPaidAndHandOver, log } from './handover.js';
import { proxy } from './proxy.js';
import { sendVerify, sendReset, sendClaim } from './email.js';
import { googleEnabled, googleStart, googleFinish } from './google.js';
import * as own from './ownstripe.js';
import { makeS3Storage, setupB2Cors } from './s3.js';

const { readiness, isMedia } = roles;
const { validateDelivery } = validate;
const { SESSION_COOKIE, SESSION_DAYS, checkSignup, normEmail } = authLib;
const PREVIEW_COOKIE = 'haldo_preview';

// ---------- small helpers ----------
const fmtBytes = (b) => (b >= 1024 ** 3 ? `${+(b / 1024 ** 3).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`);
// Pages are personal (dashboard, client links): never let a browser show a stale cached copy.
const html = (status, body, headers = {}) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const redirect = (to, headers = {}) => new Response(null, { status: 303, headers: { location: to, ...headers } });
const cookies = (req) =>
  Object.fromEntries(
    (req.headers.get('cookie') || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))])
  );
const form = async (req) => Object.fromEntries(new URLSearchParams(await req.text()));
const clientIp = (req) => req.headers.get('cf-connecting-ip') || '';
const safeNext = (n) => (typeof n === 'string' && /^\/(?!\/)[\w\-/?=&%.#]*$/.test(n) && !n.startsWith('/login') ? n : '/');
// Secure (HTTPS-only) on the live site; plain http only happens in local tests.
const sec = (url) => (url.protocol === 'https:' ? '; Secure' : '');
const sessionCookie = (t, url) => `${SESSION_COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${sec(url)}`;
const clearCookie = (url) => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${sec(url)}`;
const SECURITY = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

export default {
  async fetch(req, env, ctx) {
    // lib/*.js read settings from process.env (populated by nodejs_compat); keep them in sync.
    try {
      const res = await route(req, env, ctx);
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(SECURITY)) if (!out.headers.has(k)) out.headers.set(k, v);
      // Dashboard pages must not be framed by other sites; /p/ previews are framed by our own client page.
      const url = new URL(req.url);
      if (!url.pathname.startsWith('/p/')) out.headers.set('x-frame-options', 'SAMEORIGIN');
      // Client links and the dashboard are private: keep them out of Google.
      out.headers.set('x-robots-tag', 'noindex, nofollow');
      return out;
    } catch (e) {
      console.error(e.stack || e);
      return html(500, views.message('Something went wrong', 'Please try again in a moment.'));
    }
  },
};

// Own-Stripe mode: if a checkout for this delivery was paid, unlock it now (also covers a client who closed the tab).
async function settleFor(env, db, h, owner) {
  if (env.STRIPE_SECRET_KEY || !h || h.status !== 'awaiting_payment' || !h.checkouts?.length) return h;
  try {
    const o = owner || (h.ownerId ? await db.user(h.ownerId) : null);
    const pay = await own.findPayment(env, o, h);
    if (pay) return (await markPaidAndHandOver(env, db, h.id, pay)) || h;
  } catch (e) {
    console.error('Payment check failed:', e.message);
  }
  return h;
}

// Total size of the files Haldo has recorded, per storage (watermarked preview copies come on top, usually small).
async function storageUsed(env) {
  const rows = (await env.DB.prepare('SELECT data FROM handoffs').all()).results || [];
  const out = { b2: 0, supabase: 0, deliveries: rows.length };
  for (const r of rows) {
    let h;
    try {
      h = JSON.parse(r.data);
    } catch {
      continue;
    }
    const size = [...(h.finals || []), ...(h.previews || [])].reduce((a, f) => a + (Number(f.size) || 0), 0);
    out[h.store === 'b2' ? 'b2' : 'supabase'] += size;
  }
  return out;
}

// Owner-only overview: every account and delivery, newest first (no passwords, no payment details).
async function adminData(env) {
  const users = ((await env.DB.prepare('SELECT data FROM users').all()).results || []).map((r) => JSON.parse(r.data));
  const hs = ((await env.DB.prepare('SELECT data FROM handoffs').all()).results || []).map((r) => JSON.parse(r.data));
  const byOwner = {};
  for (const h of hs) (byOwner[h.ownerId] ||= []).push(h);
  const day = 864e5, now = Date.now();
  const since = (t, n) => t && now - Date.parse(t) < n * day;
  const people = users
    .map((u) => {
      const mine = byOwner[u.id] || [];
      return {
        name: u.name || '',
        email: u.email,
        createdAt: u.createdAt,
        verified: Boolean(u.verified),
        google: Boolean(u.google || !u.passwordHash),
        deliveries: mine.length,
        paid: mine.filter((h) => h.payment).length,
        payments: u.payMethods?.text ? 'Own accounts' : u.ownStripe ? `Stripe${u.ownStripe.mode === 'live' ? '' : ' (test)'}` : '',
        lastDelivery: mine.map((h) => h.createdAt).sort().pop() || null,
      };
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const nameOf = Object.fromEntries(users.map((u) => [u.id, u.name || u.email]));
  const recent = hs
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 30)
    .map((h) => ({ project: h.project, client: h.clientName, freelancer: nameOf[h.ownerId] || '?', amount: h.amount, currency: h.currency, status: h.status, method: h.payment?.method || '', createdAt: h.createdAt, files: (h.finals || []).length }));
  const paidReal = hs.filter((h) => h.payment && h.payment.method !== 'demo' && h.payment.method !== 'stripe-test');
  const volume = {};
  for (const h of paidReal) volume[h.currency] = (volume[h.currency] || 0) + (h.amount || 0);
  return {
    totals: {
      users: users.length,
      new7: users.filter((u) => since(u.createdAt, 7)).length,
      new30: users.filter((u) => since(u.createdAt, 30)).length,
      verified: users.filter((u) => u.verified).length,
      active7: new Set(hs.filter((h) => since(h.createdAt, 7)).map((h) => h.ownerId)).size,
      deliveries: hs.length,
      deliveries7: hs.filter((h) => since(h.createdAt, 7)).length,
      paid: paidReal.length,
      waiting: hs.filter((h) => h.status === 'awaiting_payment').length,
      withPayments: users.filter((u) => u.payMethods?.text || u.ownStripe).length,
    },
    volume,
    people,
    recent,
  };
}

const { comingSoonPage } = soon;
// While Haldo is paused (MAINTENANCE = "on" in wrangler.toml), every page shows "coming soon".
// The form on it adds the email to the same early-access list as haldo.app.
const SOON_ICONS = `<link rel="icon" href="https://haldo.app/favicon.ico?v=1" sizes="any"><link rel="icon" type="image/png" sizes="192x192" href="https://haldo.app/favicon-192.png?v=1"><link rel="apple-touch-icon" href="https://haldo.app/apple-touch-icon.png?v=1">`;
async function comingSoon(req, env) {
  const p = new URL(req.url).pathname;
  if (p === '/healthz') return new Response('ok (coming soon mode)');
  if (p === '/waitlist' && req.method === 'POST') {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || '').trim().toLowerCase();
    if (body.company) return json(200, { ok: true }); // bots fill the hidden field
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(400, { error: 'Enter a valid email address.' });
    const key = `email:${email}`;
    if (env.WAITLIST && !(await env.WAITLIST.get(key))) await env.WAITLIST.put(key, JSON.stringify({ email, at: new Date().toISOString(), country: req.cf?.country || null }));
    return json(200, { ok: true });
  }
  return new Response(comingSoonPage({ icons: SOON_ICONS }), {
    status: 503,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '86400', 'x-robots-tag': 'noindex' },
  });
}

async function route(req, env, ctx) {
  if (env.MAINTENANCE === 'on') return comingSoon(req, env);
  const url = new URL(req.url);
  const p = url.pathname;
  const db = withNotes(makeDb(env.DB), env);
  const files = makeStorage(env);
  const b2 = makeS3Storage(env);
  // New deliveries keep their files on B2 (when set up); older ones stay on Supabase.
  const storeOf = (h) => (h?.store === 'b2' ? b2 : files);
  const BASE_URL = env.BASE_URL.replace(/\/$/, '');
  const DASH_URL = env.DASHBOARD_URL.replace(/\/$/, '');
  const GET = req.method === 'GET' || req.method === 'HEAD';
  const POST = req.method === 'POST';
  let m;

  if (p === '/healthz') return new Response('ok');
  if (p === '/static/style.css') return new Response(STYLE, { headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=300' } });
  if (p === '/static/dash.css') return new Response(DASH_CSS, { headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=300' } });
  if (p === '/static/upload.js') return new Response(UPLOAD_JS, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=300' } });

  if (url.hostname.startsWith('dashboard.') && !p.startsWith('/h/')) return dashboard(req, env, ctx, { url, db, files, b2, storeOf, BASE_URL, DASH_URL });

  if (p === '/' || p === '/favicon.ico') {
    if (cookies(req)[PREVIEW_COOKIE] && (p === '/favicon.ico' || req.headers.get('sec-fetch-dest') === 'iframe')) return previewFallback(req, db, url);
    return p === '/' ? redirect(env.MARKETING_URL || 'https://haldo.app') : new Response(null, { status: 404 });
  }

  // ---- client page ----
  if ((m = p.match(/^\/h\/([\w-]+)$/)) && GET) {
    let h = await db.byToken(m[1]);
    if (!h) return html(404, views.message('Link not found', 'This link is invalid or was deleted.'));
    const owner = h.ownerId ? await db.user(h.ownerId) : null;
    h = await settleFor(env, db, h, owner);
    const state = payoutState(env, owner);
    return html(200, views.clientPage(h, { demoPayment: !['ready', 'test'].includes(state), testPayment: state === 'test', manual: owner?.payMethods || null, freelancer: owner?.name || '', error: url.searchParams.get('error') }));
  }

  if ((m = p.match(/^\/h\/([\w-]+)\/pay$/)) && POST) {
    const h = await db.byToken(m[1]);
    if (!h) return html(404, views.message('Link not found', 'This link is invalid.'));
    const back = (msg) => redirect(`/h/${h.token}?error=${encodeURIComponent(msg)}`);
    if (h.status !== 'awaiting_payment') return redirect(`/h/${h.token}`);
    if (!readiness(h).ok) return back("Your freelancer hasn't finished preparing this delivery yet, so it can't be paid.");
    const owner = h.ownerId ? await db.user(h.ownerId) : null;
    const state = payoutState(env, owner);
    if (state !== 'ready' && !(state === 'test' && !env.STRIPE_SECRET_KEY))
      return back("Your freelancer hasn't connected payments yet, so this can't be paid. Let them know.");
    const f = await form(req);
    if (f.approve !== 'yes' || !/\p{L}.*\p{L}/u.test(f.name || '')) return back('Enter your real name and tick the approval box.');
    await db.update(h.id, (x) => {
      x.approval = { name: f.name.trim().slice(0, 120), at: new Date().toISOString(), ip: clientIp(req) };
      log(x, 'ok', `Work approved by ${x.approval.name}.`);
    });
    if (!env.STRIPE_SECRET_KEY) {
      if (!(await db.allow('pay:' + h.id, 20, 60 * 60e3))) return back('Too many payment attempts. Try again in a bit.');
      try {
        const session = await own.startCheckout(env, owner, await db.get(h.id), BASE_URL);
        await db.update(h.id, (x) => {
          x.checkouts = [...(x.checkouts || []), { id: session.id, at: new Date().toISOString() }].slice(-5);
        });
        return redirect(session.url);
      } catch (e) {
        return back('Payment could not start: ' + e.message);
      }
    }
    try {
      const cur = await db.get(h.id);
      const { fee } = feeFor(cur, await db.all(cur.ownerId));
      const session = await stripe.createCheckout(cur, BASE_URL, { destination: owner.stripe.account, fee });
      return redirect(session.url);
    } catch (e) {
      return back('Payment could not start: ' + e.message);
    }
  }

  if ((m = p.match(/^\/h\/([\w-]+)\/claim$/)) && POST) {
    const h = await db.byToken(m[1]);
    if (!h) return html(404, views.message('Link not found', 'This link is invalid.'));
    const back = (msg) => redirect(`/h/${h.token}?error=${encodeURIComponent(msg)}#pay`);
    if (h.status !== 'awaiting_payment') return redirect(`/h/${h.token}`);
    if (!readiness(h).ok) return back("Your freelancer hasn't finished preparing this delivery yet.");
    const owner = h.ownerId ? await db.user(h.ownerId) : null;
    if (!owner?.payMethods?.text) return back("Your freelancer hasn't added a way to pay yet. Let them know.");
    if (!(await db.allow('cl:' + clientIp(req), 10, 60 * 60e3))) return back('Too many tries. Wait a bit and try again.');
    const f = await form(req);
    if (f.approve !== 'yes' || !/\p{L}.*\p{L}/u.test(f.name || '')) return back('Enter your real name and tick the approval box.');
    const name = f.name.trim().slice(0, 120);
    const ref = String(f.ref || '').trim().slice(0, 160);
    await db.update(h.id, (x) => {
      x.approval = { name, at: new Date().toISOString(), ip: clientIp(req) };
      x.claim = { name, ref, at: new Date().toISOString() };
      delete x.claimRejected;
      log(x, 'ok', `Work approved by ${name}.`);
      log(x, 'info', `${name} says they've paid${ref ? ` (reference: ${ref})` : ''}. Waiting for your freelancer to confirm.`);
    });
    const DASH = env.DASHBOARD_URL.replace(/\/$/, '');
    ctx.waitUntil(
      sendClaim(env, owner.email, { client: name, project: h.project, amount: views.money(h.amount, h.currency), ref, link: `${DASH}/deliveries/${h.id}#payment` }).catch((e) => console.error('Claim email failed:', e.message))
    );
    return redirect(`/h/${h.token}#pay`);
  }

  if ((m = p.match(/^\/h\/([\w-]+)\/paid$/)) && GET) {
    const h = await db.byToken(m[1]);
    if (!h) return html(404, views.message('Link not found', 'This link is invalid.'));
    const sid = url.searchParams.get('session_id');
    if (!env.STRIPE_SECRET_KEY) {
      await settleFor(env, db, h);
      return redirect(`/h/${h.token}`);
    }
    if (sid && h.status === 'awaiting_payment') {
      try {
        const s = await stripe.getSession(sid);
        if (s.payment_status === 'paid' && s.metadata?.token === h.token)
          await markPaidAndHandOver(env, db, h.id, { method: 'stripe', ref: s.payment_intent || s.id, fee: Number(s.metadata?.fee || 0) });
      } catch (e) {
        console.error('Stripe verify failed:', e.message);
      }
    }
    return redirect(`/h/${h.token}`);
  }

  // ---- previews and final files: permission check, then a 2-minute private link ----
  if ((m = p.match(/^\/h\/([\w-]+)\/media\/(.+)$/)) && GET) {
    const h = await db.byToken(m[1]);
    const name = decodeURIComponent(m[2]);
    const fin = (h?.finals || []).find((x) => x.name === name && isMedia(x));
    const old = !fin && (h?.previews || []).find((x) => x.name === name);
    const f = fin || old;
    if (!f) return html(404, views.message('Not found', 'No such preview.'));
    const [slot, wmSlot] = fin ? ['final', 'final-wm'] : ['preview', 'preview-wm'];
    const st = storeOf(h);
    const key = h.status === 'awaiting_payment' ? (f.wm?.status === 'ready' ? st.keyOf(h.id, wmSlot, f.wm.file) : null) : st.keyOf(h.id, slot, name);
    if (!key) return new Response('The watermarked preview is not ready yet.', { status: 409, headers: { 'cache-control': 'no-store' } });
    const link = await st.downloadUrl(key);
    return link ? new Response(null, { status: 302, headers: { location: link, 'cache-control': 'no-store' } }) : html(404, views.message('Not found', 'File not found.'));
  }
  if ((m = p.match(/^\/h\/([\w-]+)\/files\/(.+)$/)) && GET) {
    const h = await db.byToken(m[1]);
    const name = decodeURIComponent(m[2]);
    if (!h || !(h.finals || []).some((x) => x.name === name)) return html(404, views.message('Not found', 'No such file.'));
    if (h.status === 'awaiting_payment') return html(402, views.message('Locked until payment', 'This file unlocks as soon as the payment clears.'));
    const link = await storeOf(h).downloadUrl(storeOf(h).keyOf(h.id, 'final', name), name);
    return link ? new Response(null, { status: 302, headers: { location: link, 'cache-control': 'no-store' } }) : html(404, views.message('Not found', 'File not found.'));
  }

  // ---- client feedback ----
  if ((m = p.match(/^\/h\/([\w-]+)\/comment$/)) && POST) {
    const h = await db.byToken(m[1]);
    if (!h) return html(404, views.message('Link not found', 'This link is invalid.'));
    const f = await form(req);
    const text = (f.text || '').trim().slice(0, 2000);
    if (text && (await db.allow('c:' + clientIp(req), 30, 10 * 60e3))) {
      const t = Number(f.t);
      await db.update(h.id, (x) => {
        x.comments = x.comments || [];
        x.comments.push({
          name: (f.name || '').trim().slice(0, 80) || x.clientName,
          text,
          t: Number.isFinite(t) && t >= 0 ? Math.round(t * 10) / 10 : null,
          file: safeName(f.file || ''),
          at: new Date().toISOString(),
        });
        log(x, 'info', `Feedback from ${x.comments.at(-1).name}.`, false);
      });
    }
    return redirect(`/h/${h.token}#feedback`);
  }

  // ---- Stripe webhook (backup if the client closes the tab before the redirect) ----
  if (p === '/webhooks/stripe' && POST) {
    const raw = await req.text();
    if (!(await verifyStripe(raw, req.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET))) return new Response('bad signature', { status: 400 });
    const event = JSON.parse(raw);
    if (event.type === 'checkout.session.completed' && event.data.object.payment_status === 'paid') {
      const s = event.data.object;
      const h = await db.byToken(s.metadata?.token || '');
      if (h) await markPaidAndHandOver(env, db, h.id, { method: 'stripe', ref: s.payment_intent || s.id, fee: Number(s.metadata?.fee || 0) });
    }
    return new Response('ok');
  }

  // ---- watermarked website preview ----
  if ((m = p.match(/^\/p\/([\w-]+)(\/.*)?$/))) {
    const h = await db.byToken(m[1]);
    if (!h || !h.stagingUrl) return html(404, views.message('Preview not found', 'Invalid preview link.'));
    const res = await proxy(req, h, m[2] || '/', url.search);
    const out = new Response(res.body, res);
    out.headers.append('set-cookie', `${PREVIEW_COOKIE}=${h.token}; Path=/; HttpOnly; SameSite=Lax${sec(url)}`);
    return out;
  }
  if (cookies(req)[PREVIEW_COOKIE]) return previewFallback(req, db, url);
  return html(404, views.message('Not found', 'Page not found.'));
}

// Sealed notes are encrypted in the database; pages get them decrypted.
function withNotes(db, env) {
  const open = async (h) => (h && h.lockedNotes ? { ...h, lockedNotes: await openNotes(h.lockedNotes, env.NOTES_KEY) } : h);
  return {
    ...db,
    get: async (id) => open(await db.get(id)),
    byToken: async (t) => open(await db.byToken(t)),
    all: async (o) => Promise.all((await db.all(o)).map(open)),
    // update() works on the stored (encrypted) record
  };
}

async function previewFallback(req, db, url) {
  const h = await db.byToken(cookies(req)[PREVIEW_COOKIE]);
  if (!h || !h.stagingUrl) return html(404, views.message('Not found', 'Page not found.'));
  return proxy(req, h, url.pathname, url.search);
}

// ---------- dashboard.haldo.app ----------
async function dashboard(req, env, ctx, { url, db, files, b2, storeOf, BASE_URL, DASH_URL }) {
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const GET = req.method === 'GET' || req.method === 'HEAD';
  const POST = req.method === 'POST';
  let m;

  // Forms and uploads only from our own pages (cookies are SameSite=Lax as well).
  if (POST) {
    const origin = req.headers.get('origin');
    if (origin && origin !== 'null' && new URL(origin).host !== url.host) return html(403, views.message('Blocked', 'That form came from another site.'));
  }

  const ADMIN_EMAIL = normEmail(env.ADMIN_EMAIL || '');
  const currentUser = async () => {
    const t = cookies(req)[SESSION_COOKIE];
    return t ? db.sessionUser(await sha256hex(t)) : null;
  };
  const emailVerify = async (u) => {
    const t = newToken();
    await db.addToken(await sha256hex(t), u.id, 'verify', 3 * 864e5);
    await sendVerify(env, u.email, u.name.split(' ')[0], `${DASH_URL}/verify?token=${t}`);
  };
  const startSession = async (userId) => {
    const t = newToken();
    await db.addSession(await sha256hex(t), userId, SESSION_DAYS);
    return sessionCookie(t, url);
  };

  const google = googleEnabled(env);
  // ---- Continue with Google ----
  if (GET && p === '/auth/google') {
    if (!google) return redirect('/login');
    const { location, cookie } = await googleStart(env, DASH_URL, safeNext(url.searchParams.get('next') || '/'), url.protocol === 'https:');
    return redirect(location, { 'set-cookie': cookie });
  }
  if (GET && p === '/auth/google/callback') {
    const clear = `haldo_oauth=; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${sec(url)}`;
    if (!google || !(await db.allow('g:' + clientIp(req), 20, 10 * 60e3))) return redirect('/login', { 'set-cookie': clear });
    let g;
    try {
      g = await googleFinish(env, DASH_URL, url, cookies(req).haldo_oauth);
    } catch (e) {
      return html(400, dash.authPage({ mode: 'login', google, error: e.message }), { 'set-cookie': clear });
    }
    let u = await db.userByEmail(g.email);
    const isNew = !u;
    if (!u) u = await db.createUser({ email: g.email, name: g.name, passwordHash: null });
    // Google has confirmed this person owns the email.
    if (!u.verified) await db.updateUser(u.id, (x) => (x.verified = true));
    const h = new Headers({ location: isNew ? '/?welcome=1' : safeNext(g.next) });
    h.append('set-cookie', await startSession(u.id));
    h.append('set-cookie', clear);
    return new Response(null, { status: 303, headers: h });
  }

  // ---- log in / sign up / log out ----
  if (p === '/login' || p === '/signup') {
    const mode = p.slice(1);
    if (GET) return (await currentUser()) ? redirect('/') : html(200, dash.authPage({ mode, google, next: url.searchParams.get('next') || '' }));
    if (!POST) return html(405, views.message('Not allowed', ''));
    const f = await form(req);
    const ip = clientIp(req);
    if (mode === 'login') {
      const email = normEmail(f.email);
      if (!(await db.allow('l:' + ip, 10, 10 * 60e3)) || !(await db.allow('e:' + email, 10, 10 * 60e3)))
        return html(429, dash.authPage({ mode, google, values: { email }, next: f.next, error: 'Too many attempts. Wait a few minutes and try again.' }));
      const u = await db.userWithHash(email);
      const ok = await verifyPassword(String(f.password || ''), u?.passwordHash);
      if (!u || !ok) return html(401, dash.authPage({ mode, google, values: { email }, next: f.next, error: u && !u.passwordHash ? 'This account uses Continue with Google. Use that button, or reset your password to add one.' : 'Wrong email or password.' }));
      return redirect(safeNext(f.next), { 'set-cookie': await startSession(u.id) });
    }
    const { values, errors } = checkSignup(f);
    if (!Object.keys(errors).length && (await db.userByEmail(values.email))) errors.email = 'There is already an account with this email. Log in instead.';
    if (Object.keys(errors).length) return html(422, dash.authPage({ mode, google, values, errors }));
    if (!(await db.allow('s:' + ip, 5, 60 * 60e3))) return html(429, dash.authPage({ mode, values, error: 'Too many sign-ups from this network. Try again in an hour.' }));
    const u = await db.createUser({ email: values.email, name: values.name, passwordHash: await hashPassword(String(f.password)) });
    if (!u) return html(422, dash.authPage({ mode, values, errors: { email: 'There is already an account with this email. Log in instead.' } }));
    ctx.waitUntil(emailVerify(u).catch((e) => console.error('Verify email failed:', e.message)));
    return redirect('/?welcome=1', { 'set-cookie': await startSession(u.id) });
  }

  // ---- email links ----
  // Confirm email: the link alone proves the person can read that inbox.
  if (GET && p === '/verify') {
    const uid = await db.useToken(await sha256hex(url.searchParams.get('token') || ''), 'verify');
    if (!uid) return html(400, dash.authPage({ mode: 'done', title: 'That link has expired', text: 'Log in and we will send you a fresh confirmation email.' }));
    await db.updateUser(uid, (x) => (x.verified = true));
    return redirect('/?welcome=1');
  }
  if (p === '/forgot') {
    if (GET) return html(200, dash.authPage({ mode: 'forgot' }));
    const f = await form(req);
    const email = normEmail(f.email);
    const sent = dash.authPage({ mode: 'done', title: 'Check your email', text: `If there's a Haldo account for <b>${views.esc(email)}</b>, we just sent it a link to set a new password. It works for 1 hour.` });
    if (!(await db.allow('f:' + clientIp(req), 5, 60 * 60e3)) || !(await db.allow('fe:' + email, 3, 60 * 60e3))) return html(200, sent);
    const u = await db.userByEmail(email);
    if (u) {
      const t = newToken();
      await db.addToken(await sha256hex(t), u.id, 'reset', 60 * 60e3);
      ctx.waitUntil(sendReset(env, u.email, `${DASH_URL}/reset?token=${t}`).catch((e) => console.error('Reset email failed:', e.message)));
    }
    return html(200, sent); // same answer either way, so nobody can test which emails have accounts
  }
  if (p === '/reset') {
    const expired = () => html(400, dash.authPage({ mode: 'done', title: 'That link has expired', text: 'Reset links work once, for 1 hour. <a href="/forgot">Send a new one</a>.' }));
    if (GET) {
      const t = url.searchParams.get('token') || '';
      return (await db.peekToken(await sha256hex(t), 'reset')) ? html(200, dash.authPage({ mode: 'reset', token: t })) : expired();
    }
    const f = await form(req);
    const pw = String(f.password || '');
    if (pw.length < 10 || pw.length > 200) return html(422, dash.authPage({ mode: 'reset', token: f.token, errors: { password: 'Use at least 10 characters.' } }));
    const uid = await db.useToken(await sha256hex(f.token || ''), 'reset');
    if (!uid) return expired();
    const hash = await hashPassword(pw);
    await db.updateUser(uid, (x) => {
      x.passwordHash = hash;
      x.verified = true; // they proved they can read this inbox
    });
    await db.removeUserSessions(uid); // log out everywhere else
    return redirect('/', { 'set-cookie': await startSession(uid) });
  }
  if (POST && p === '/logout') {
    const t = cookies(req)[SESSION_COOKIE];
    if (t) await db.removeSession(await sha256hex(t));
    return redirect('/login', { 'set-cookie': clearCookie(url) });
  }

  const user = await currentUser();
  if (!user) {
    if (GET) return redirect('/login' + (p !== '/' ? `?next=${encodeURIComponent(p + url.search)}` : ''));
    return json(401, { ok: false, error: 'Your session ended. Log in again.' });
  }
  // Until the email is confirmed, the account can only see the "confirm your email" screen.
  if (env.RESEND_API_KEY && !user.verified) {
    if (POST && p === '/verify/resend') {
      if (await db.allow('v:' + user.id, 3, 60 * 60e3)) ctx.waitUntil(emailVerify(user).catch((e) => console.error('Verify email failed:', e.message)));
      return html(200, dash.authPage({ mode: 'check', email: user.email, notice: 'Sent. It can take a minute to arrive.' }));
    }
    if (GET) return html(200, dash.authPage({ mode: 'check', email: user.email }));
    return json(403, { ok: false, error: 'Confirm your email first.' });
  }
  const mine = async (hid) => {
    const h = await db.get(hid);
    return h && h.ownerId === user.id ? h : null;
  };
  const ctxFor = async () => {
    const u = (await db.user(user.id)) || user;
    const all = await db.all(u.id);
    const isAdmin = Boolean(ADMIN_EMAIL) && u.email === ADMIN_EMAIL;
    let waitlist = [];
    if (isAdmin && env.WAITLIST) {
      const keys = await env.WAITLIST.list({ prefix: 'email:' });
      waitlist = (await Promise.all(keys.keys.map((k) => env.WAITLIST.get(k.name, 'json')))).filter(Boolean).map((w) => ({ email: w.email, at: w.at }));
      waitlist.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    }
    const key = env.STRIPE_SECRET_KEY || '';
    return {
      user: u,
      isAdmin,
      all,
      waitlist,
      payout: payoutState(env, u) === 'demo' && u.payMethods?.text ? 'manual' : payoutState(env, u),
      own: !env.STRIPE_SECRET_KEY,
      countries: countryOptions(),
      unpaid: { count: all.filter((h) => h.status === 'awaiting_payment').length, limit: unpaidLimit(env) },
      freeLeft: !all.some((h) => h.payment && h.payment.method !== 'demo'),
      env: {
        baseUrl: BASE_URL,
        baseHost: new URL(env.MARKETING_URL || BASE_URL).host,
        dashUrl: DASH_URL,
        stripe: !key ? 'demo' : key.startsWith('sk_live_') || key.startsWith('rk_live_') ? 'live' : 'test',
        storage: b2.enabled ? `Backblaze B2 · files up to ${fmtBytes(b2.maxBytes)}` : `Supabase · files up to ${fmtBytes(files.maxBytes)}`,
        used: isAdmin ? await storageUsed(env) : null,
        b2: b2.enabled,
        webhook: Boolean(env.STRIPE_WEBHOOK_SECRET),
        github: Boolean(env.GITHUB_TOKEN),
        ffmpeg: true, // previews are watermarked in the browser before upload
      },
    };
  };

  if (GET && p === '/') return html(200, dash.overview(await ctxFor(), { welcome: url.searchParams.has('welcome') }));
  if (GET && p === '/deliveries') return html(200, dash.deliveries(await ctxFor(), { filter: url.searchParams.get('status') || 'all', client: url.searchParams.get('client') || '' }));
  if (GET && p === '/deliveries/new') return html(200, dash.newDelivery(await ctxFor(), {}));
  if (GET && p === '/clients') return html(200, dash.clients(await ctxFor()));
  if (GET && p === '/payments') return html(200, dash.payments(await ctxFor()));
  if (GET && p === '/admin') {
    const c = await ctxFor();
    if (!c.isAdmin) return html(404, dash.notFound(c));
    return html(200, dash.adminPage(c, await adminData(env)));
  }
  if (GET && p === '/waitlist') {
    const c = await ctxFor();
    return c.isAdmin ? html(200, dash.waitlistPage(c)) : html(404, dash.notFound(c));
  }
  if (GET && p === '/settings') {
    if (user.stripe?.account && !user.stripe.ready) await syncAccount(db, user.id).catch((e) => console.error('Stripe account check failed:', e.message));
    return html(200, dash.settings(await ctxFor(), { error: url.searchParams.get('payout_error') || '', done: url.searchParams.has('payouts'), saved: url.searchParams.has('saved'), storage: url.searchParams.get('storage') || '' }));
  }

  // ---- admin: let Haldo's pages upload to the B2 bucket (one-time) ----
  // Admin: try a tiny upload + download from the server and report what storage answers (no secrets shown).
  if (GET && p === '/admin/storage-check') {
    const u = await db.user(user.id);
    if (!ADMIN_EMAIL || u.email !== ADMIN_EMAIL) return html(404, dash.notFound(await ctxFor()));
    const key = `_check/${Date.now()}.txt`;
    const out = {};
    try {
      const put = await fetch(await b2.uploadUrl(key), { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: 'ok' });
      out.put = `${put.status} ${(await put.text()).slice(0, 400)}`;
      const got = await b2.inspect(key, 8);
      out.inspect = got ? `size ${got.size}` : 'not found';
      await b2.remove([key]);
    } catch (e) {
      out.error = e.message;
    }
    return json(200, out);
  }
  if (POST && p === '/admin/storage-setup') {
    const u = await db.user(user.id);
    if (!ADMIN_EMAIL || u.email !== ADMIN_EMAIL) return html(404, dash.notFound(await ctxFor()));
    try {
      await setupB2Cors(env, [DASH_URL, BASE_URL]);
      return redirect('/settings?storage=ok#server');
    } catch (e) {
      return redirect('/settings?storage=' + encodeURIComponent(e.message) + '#server');
    }
  }

  // ---- how clients can pay this freelancer outside the app (bank, wallets, PayPal, any link) ----
  if (POST && p === '/payments/manual') {
    const f = await form(req);
    const text = String(f.text || '').replace(/\r/g, '').trim().slice(0, 1000);
    const link = String(f.link || '').trim();
    if (link && !/^https:\/\/[^\s<>"]{3,300}$/.test(link))
      return redirect('/settings?payout_error=' + encodeURIComponent('The payment link must start with https:// (like https://paypal.me/yourname).') + '#manual');
    await db.updateUser(user.id, (x) => {
      if (!text) delete x.payMethods;
      else x.payMethods = { text, link, at: new Date().toISOString() };
    });
    return redirect('/settings?saved=1#manual');
  }

  // ---- connect your own Stripe (when Haldo has no platform account) ----
  if (POST && p === '/payments/own') {
    if (env.STRIPE_SECRET_KEY) return redirect('/settings#payouts');
    const back = (msg) => redirect('/settings?payout_error=' + encodeURIComponent(msg) + '#payouts');
    if (!(await db.allow('k:' + user.id, 10, 60 * 60e3))) return back('Too many tries. Wait a bit and try again.');
    const key = String((await form(req)).key || '').trim();
    const bad = own.keyProblem(key);
    if (bad) return back(bad);
    try {
      await own.testKey(env, key);
    } catch (e) {
      return back(/permission|restricted/i.test(e.message) ? 'That key works, but it needs "Checkout Sessions: Write" turned on. Edit the key in Stripe and try again.' : 'Stripe said: ' + e.message);
    }
    const sealed = await own.sealKey(env, key);
    await db.updateUser(user.id, (x) => {
      if (x.ownStripe) x.ownStripeOld = [x.ownStripe, ...(x.ownStripeOld || [])].slice(0, 3);
      x.ownStripe = sealed;
    });
    return redirect('/settings?payouts=1#payouts');
  }
  if (POST && p === '/payments/own/disconnect') {
    await db.updateUser(user.id, (x) => {
      if (x.ownStripe) x.ownStripeOld = [x.ownStripe, ...(x.ownStripeOld || [])].slice(0, 3);
      delete x.ownStripe;
    });
    return redirect('/settings#payouts');
  }

  // ---- payouts (Stripe Connect) ----
  const payoutError = (e) => redirect('/settings?payout_error=' + encodeURIComponent('Stripe said: ' + e.message) + '#payouts');
  if (POST && p === '/payouts/connect') {
    if (!env.STRIPE_SECRET_KEY) return redirect('/settings');
    const f = await form(req);
    try {
      let acct = user.stripe?.account;
      if (!acct) {
        const country = String(f.country || '').toUpperCase();
        if (!COUNTRIES.includes(country)) return redirect('/settings?payout_error=' + encodeURIComponent('Pick the country you live in.') + '#payouts');
        const a = await stripe.createAccount({ email: user.email, country, recipient: country !== platformCountry(env), userId: user.id });
        acct = a.id;
        await db.updateUser(user.id, (x) => (x.stripe = { account: a.id, country, ready: false, createdAt: new Date().toISOString() }));
      }
      return redirect((await stripe.accountLink(acct, `${DASH_URL}/payouts/refresh`, `${DASH_URL}/payouts/return`)).url);
    } catch (e) {
      return payoutError(e);
    }
  }
  if (GET && p === '/payouts/refresh') {
    if (!user.stripe?.account) return redirect('/settings#payouts');
    try {
      return redirect((await stripe.accountLink(user.stripe.account, `${DASH_URL}/payouts/refresh`, `${DASH_URL}/payouts/return`)).url);
    } catch (e) {
      return payoutError(e);
    }
  }
  if (GET && p === '/payouts/return') {
    await syncAccount(db, user.id).catch((e) => console.error('Stripe account check failed:', e.message));
    return redirect('/settings?payouts=1#payouts');
  }
  if (POST && p === '/payouts/dashboard') {
    if (!user.stripe?.account) return redirect('/settings#payouts');
    try {
      return redirect((await stripe.loginLink(user.stripe.account)).url);
    } catch (e) {
      return payoutError(e);
    }
  }

  // ---- deliveries ----
  if (POST && p === '/deliveries/new') {
    const f = await form(req);
    const c = await ctxFor();
    if (c.unpaid.count >= c.unpaid.limit) return html(422, dash.newDelivery(c, { values: f, errors: {} }));
    const { values: v, errors } = await validateDelivery(f);
    if (Object.keys(errors).length) return html(422, dash.newDelivery(c, { values: { ...f, ...v, }, errors }));
    const h = await db.create({
      ownerId: user.id,
      store: b2.enabled ? 'b2' : 'supabase',
      project: v.project,
      clientName: v.clientName,
      role: v.role,
      kind: v.kind,
      stagingUrl: v.stagingUrl,
      previews: [],
      finals: [],
      comments: [],
      amount: v.amount,
      currency: v.currency,
      lockedNotes: v.lockedNotes ? await sealNotes(v.lockedNotes, env.NOTES_KEY) : '',
    });
    await db.update(h.id, (x) => log(x, 'info', 'Delivery created.', false));
    return redirect(`/deliveries/${h.id}`);
  }
  if (GET && (m = p.match(/^\/deliveries\/([a-f0-9]+)$/))) {
    const h = await settleFor(env, db, await mine(m[1]), await db.user(user.id));
    return h ? html(200, dash.detail({ ...(await ctxFor()), fileLimit: fmtBytes(storeOf(h).maxBytes) }, h)) : html(404, dash.notFound(await ctxFor()));
  }
  if (POST && (m = p.match(/^\/deliveries\/([a-f0-9]+)\/delete$/))) {
    const h = await mine(m[1]);
    if (!h) return html(404, dash.notFound(await ctxFor()));
    if (h.status !== 'awaiting_payment') return redirect(`/deliveries/${h.id}`); // the client keeps what they paid for
    await db.remove(m[1]);
    ctx.waitUntil(storeOf(h).removeDelivery(m[1]).catch((e) => console.error(e.message)));
    return redirect('/deliveries');
  }

  // The freelancer got the money (any way): unlock the files for the client.
  if (POST && (m = p.match(/^\/deliveries\/([a-f0-9]+)\/mark-paid$/))) {
    const h = await mine(m[1]);
    if (!h) return html(404, dash.notFound(await ctxFor()));
    if (h.status === 'awaiting_payment' && readiness(h).ok)
      await markPaidAndHandOver(env, db, h.id, { method: 'manual', ref: h.claim?.ref || '' });
    return redirect(`/deliveries/${h.id}`);
  }
  // The client said they paid, but the money isn't there.
  if (POST && (m = p.match(/^\/deliveries\/([a-f0-9]+)\/claim\/reject$/))) {
    const h = await mine(m[1]);
    if (!h) return html(404, dash.notFound(await ctxFor()));
    if (h.status === 'awaiting_payment' && h.claim)
      await db.update(h.id, (x) => {
        delete x.claim;
        x.claimRejected = new Date().toISOString();
        log(x, 'warn', "Your freelancer hasn't received the payment yet. Check you sent it to the right account, then tap \"I've paid\" again.");
      });
    return redirect(`/deliveries/${h.id}#payment`);
  }

  // Uploads, step 1: a one-time URL the browser uploads the file to directly.
  if (POST && (m = p.match(/^\/deliveries\/([a-f0-9]+)\/upload-url$/))) {
    const h = await mine(m[1]);
    if (!h) return json(404, { ok: false, error: 'No such delivery' });
    if (h.status !== 'awaiting_payment') return json(409, { ok: false, error: 'Your client has paid, so the files are locked.' });
    const st = storeOf(h);
    if (!st.enabled) return json(500, { ok: false, error: 'File storage is not set up on the server.' });
    const b = await req.json().catch(() => ({}));
    const slot = b.slot;
    const name = safeName(b.name);
    if (!['final', 'final-wm'].includes(slot)) return json(400, { ok: false, error: 'Unknown upload slot' });
    if (!(b.size > 0)) return json(400, { ok: false, error: 'This file is empty.' });
    if (b.size > st.maxBytes) return json(400, { ok: false, error: `${name} is over ${fmtBytes(st.maxBytes)}, the biggest file Haldo takes right now.` });
    if (slot === 'final-wm' && !/\.(jpg|webm|mp4)$/.test(name)) return json(400, { ok: false, error: 'Bad watermark file' });
    // Images and videos get a watermarked copy made from this exact file, which is what the client sees.
    const wm = slot === 'final' && PREVIEWABLE.has(typeOf(name)) ? kindOf(name) : null;
    try {
      return json(200, { ok: true, name, url: await st.uploadUrl(st.keyOf(h.id, slot, name)), watermark: wm });
    } catch (e) {
      return json(500, { ok: false, error: e.message });
    }
  }
  // Uploads, step 2: check what arrived and record it.
  if (POST && (m = p.match(/^\/deliveries\/([a-f0-9]+)\/uploaded$/))) {
    const h = await mine(m[1]);
    if (!h) return json(404, { ok: false, error: 'No such delivery' });
    if (h.status !== 'awaiting_payment') return json(409, { ok: false, error: 'Your client has paid, so the files are locked.' });
    const b = await req.json().catch(() => ({}));
    const name = safeName(b.name);
    const type = typeOf(name);
    const media = PREVIEWABLE.has(type);
    const st = storeOf(h);
    const key = st.keyOf(h.id, 'final', name);
    // Storage can take a few seconds to show a big file that just finished uploading, so look again before giving up.
    let got = null;
    for (let i = 0; i < 8 && !got; i++) {
      if (i) await new Promise((r) => setTimeout(r, 1500));
      got = await st.inspect(key, media ? 65536 : 32);
    }
    if (!got) return json(400, { ok: false, error: `${name} didn't finish uploading. Try again.` });
    const bad = async (msg, extra = []) => {
      await st.remove([key, ...extra]);
      return json(400, { ok: false, error: msg });
    };
    let wm = null;
    if (media) {
      if (!looksLike(got.bytes, type))
        return bad(`${name} isn't a real ${kindOf(name) === 'video' ? 'video' : 'image'} file, even though it's named like one. Export it again and re-upload.`);
      const wmName = safeName(b.wmFile);
      const wmKey = st.keyOf(h.id, 'final-wm', wmName);
      const w = wmName && wmName.startsWith(name + '.') && (await st.inspect(wmKey, 65536));
      if (!w || !w.size) return bad(`The watermarked copy of ${name} didn't upload. Try again.`);
      // The copy must have the same shape as the original, so it can't be a different picture.
      if (kindOf(name) === 'image') {
        const o = imageSize(got.bytes), c = imageSize(w.bytes);
        if (o && c && Math.abs(o.w / o.h - c.w / c.h) > 0.02) return bad(`The preview of ${name} doesn't match the file. Upload it again.`, [wmKey]);
      }
      wm = { status: 'ready', file: wmName };
    }
    const saved = { name, size: got.size, type, kind: kindOf(name), ...(wm ? { wm } : {}) };
    await db.update(h.id, (x) => {
      x.finals = (x.finals || []).filter((f) => f.name !== name).concat(saved);
      log(x, 'info', `File uploaded: ${name}.`, false);
    });
    return json(200, { ok: true, file: saved });
  }
  if (POST && (m = p.match(/^\/deliveries\/([a-f0-9]+)\/file\/delete$/))) {
    const h = await mine(m[1]);
    if (!h) return html(404, dash.notFound(await ctxFor()));
    if (h.status !== 'awaiting_payment') return redirect(`/deliveries/${h.id}#files`); // locked once paid
    const f = await form(req);
    const slot = f.slot === 'preview' ? 'preview' : 'final';
    const name = safeName(f.name);
    const st = storeOf(h);
    const keys = [st.keyOf(h.id, slot, name)];
    const entry = (slot === 'preview' ? h.previews : h.finals || []).find((y) => y.name === name);
    if (entry?.wm?.file) keys.push(st.keyOf(h.id, slot + '-wm', entry.wm.file));
    ctx.waitUntil(st.remove(keys).catch((e) => console.error(e.message)));
    await db.update(h.id, (x) => {
      const key = slot === 'preview' ? 'previews' : 'finals';
      x[key] = (x[key] || []).filter((y) => y.name !== name);
    });
    return redirect(`/deliveries/${h.id}#files`);
  }

  return html(404, dash.notFound(await ctxFor()));
}
