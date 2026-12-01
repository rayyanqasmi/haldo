// Haldo's own plans (what freelancers pay Haldo), billed through Creem (merchant of record:
// it runs the checkout, handles sales tax/VAT and pays out to Haldo).
// Clients' payments to freelancers are separate: they go straight into the freelancer's own Stripe.
import { MAX_BYTES } from './storage.js';

const MB = 1024 ** 2;
export const PLANS = {
  free: { id: 'free', name: 'Free', price: 0, deliveries: 2, fileBytes: 50 * MB },
  plus: { id: 'plus', name: 'Plus', price: 9, deliveries: 10, fileBytes: 100 * MB },
  pro: { id: 'pro', name: 'Pro', price: 19, deliveries: 30, fileBytes: 1024 * MB },
};

// Plans are enforced only once billing is switched on; until then everyone is on the free beta.
// With a test key (creem_test_...) plans apply only to the admin account, so nobody can 'upgrade' with a test card.
export const billingOn = (env, user) =>
  Boolean(env.CREEM_API_KEY && env.CREEM_PRODUCT_PLUS && env.CREEM_PRODUCT_PRO) &&
  (!String(env.CREEM_API_KEY).startsWith('creem_test_') || (Boolean(env.ADMIN_EMAIL) && user?.email === String(env.ADMIN_EMAIL).toLowerCase()));

// The plan a user has right now. A cancelled subscription keeps working until the paid period ends.
export function planOf(user, now = Date.now()) {
  const s = user?.sub;
  if (!s || !PLANS[s.plan]) return PLANS.free;
  const paidUntil = s.endsAt ? Date.parse(s.endsAt) : 0;
  if (['active', 'trialing', 'past_due'].includes(s.status)) return PLANS[s.plan];
  if (['scheduled_cancel', 'canceled'].includes(s.status) && paidUntil > now) return PLANS[s.plan];
  return PLANS.free;
}
export const isEnding = (s) => s && ['scheduled_cancel', 'canceled'].includes(s.status);

export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
// Deliveries created this calendar month (deleting one doesn't give the slot back).
export const usedThisMonth = (user) => (user?.usage?.month === monthKey() ? user.usage.count : 0);

// Largest file this user may upload: their plan, but never more than the storage can take.
export const fileLimit = (env, user) => {
  const storageMax = Number(env.STORAGE_MAX_MB || 0) * MB || MAX_BYTES;
  return Math.min(billingOn(env, user) ? planOf(user).fileBytes : MAX_BYTES, storageMax);
};
export const fmtSize = (b) => (b >= 1024 * MB ? `${Math.round(b / (1024 * MB))} GB` : `${Math.round(b / MB)} MB`);

// ---------- Creem ----------
// Test keys (creem_test_...) talk to the sandbox, live keys to production.
const API = (env) => env.CREEM_API_BASE || (String(env.CREEM_API_KEY).startsWith('creem_test_') ? 'https://test-api.creem.io' : 'https://api.creem.io');
const productFor = (env, plan) => (plan === 'plus' ? env.CREEM_PRODUCT_PLUS : plan === 'pro' ? env.CREEM_PRODUCT_PRO : '');
const planForProduct = (env, id) => (id && id === env.CREEM_PRODUCT_PLUS ? 'plus' : id && id === env.CREEM_PRODUCT_PRO ? 'pro' : null);

async function creem(env, path, body) {
  const r = await fetch(API(env) + path, {
    method: 'POST',
    headers: { 'x-api-key': env.CREEM_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error([].concat(j.message || j.error || `Creem error ${r.status}`).join(' '));
  return j;
}

// A checkout page for this user and plan. The user id rides along so the webhook knows who paid.
export async function checkoutUrl(env, user, plan, returnUrl) {
  const product = productFor(env, plan);
  if (!product) throw new Error('Unknown plan');
  const j = await creem(env, '/v1/checkouts', {
    product_id: product,
    request_id: `${user.id}-${plan}-${Date.now()}`,
    customer: { email: user.email },
    success_url: returnUrl,
    metadata: { user_id: user.id, plan },
  });
  if (!j.checkout_url) throw new Error('Creem did not return a checkout page');
  return j.checkout_url;
}

// Customer portal (change card, download invoices, cancel) for this subscriber.
export async function portalUrl(env, customerId) {
  const j = await creem(env, '/v1/customers/billing', { customer_id: customerId });
  return j.customer_portal_link || null;
}

// Webhook signature: hex HMAC-SHA256 of the raw body with the webhook secret (creem-signature header).
export async function verifyCreem(raw, sig, secret) {
  if (!sig || !secret) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (mac.length !== sig.length) return false;
  let d = 0;
  for (let i = 0; i < mac.length; i++) d |= mac.charCodeAt(i) ^ sig.charCodeAt(i);
  return d === 0;
}

// Turns a subscription.* webhook into what we store on the user. Returns { userId, sub } or null.
export function subFromEvent(env, ev) {
  const type = String(ev?.eventType || '');
  const o = ev?.object;
  if (!type.startsWith('subscription.') || o?.object !== 'subscription') return null;
  const productId = typeof o.product === 'string' ? o.product : o.product?.id;
  const plan = planForProduct(env, productId);
  const userId = o.metadata?.user_id;
  if (!plan || !userId) return null;
  return {
    userId: String(userId),
    sub: {
      id: String(o.id),
      plan,
      status: String(o.status || ''),
      customer: typeof o.customer === 'string' ? o.customer : o.customer?.id || null,
      endsAt: o.current_period_end_date || null,
      updatedAt: o.updated_at || new Date(ev.created_at || Date.now()).toISOString(),
    },
  };
}
