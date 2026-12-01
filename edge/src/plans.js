// Haldo's own plans (what freelancers pay Haldo), billed through Lemon Squeezy.
// Clients' payments to freelancers are separate: they go straight into the freelancer's own Stripe.
import { MAX_BYTES } from './storage.js';

const MB = 1024 ** 2;
export const PLANS = {
  free: { id: 'free', name: 'Free', price: 0, deliveries: 2, fileBytes: 50 * MB },
  plus: { id: 'plus', name: 'Plus', price: 9, deliveries: 10, fileBytes: 100 * MB },
  pro: { id: 'pro', name: 'Pro', price: 19, deliveries: 30, fileBytes: 1024 * MB },
};

// Plans are enforced only once billing is switched on; until then everyone is on the free beta.
export const billingOn = (env) => Boolean(env.LEMON_API_KEY && env.LEMON_STORE_ID && env.LEMON_VARIANT_PLUS && env.LEMON_VARIANT_PRO);

// The plan a user has right now. A cancelled subscription keeps working until the paid month ends.
export function planOf(user, now = Date.now()) {
  const s = user?.sub;
  if (!s || !PLANS[s.plan]) return PLANS.free;
  const live = ['active', 'on_trial', 'past_due'].includes(s.status);
  const paidUntil = s.endsAt ? Date.parse(s.endsAt) : 0;
  return live || (s.status === 'cancelled' && paidUntil > now) ? PLANS[s.plan] : PLANS.free;
}

export const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
// Deliveries created this calendar month (deleting one doesn't give the slot back).
export const usedThisMonth = (user) => (user?.usage?.month === monthKey() ? user.usage.count : 0);

// Largest file this user may upload: their plan, but never more than the storage can take.
export const fileLimit = (env, user) => {
  const storageMax = Number(env.STORAGE_MAX_MB || 0) * MB || MAX_BYTES;
  return Math.min(billingOn(env) ? planOf(user).fileBytes : MAX_BYTES, storageMax);
};
export const fmtSize = (b) => (b >= 1024 * MB ? `${Math.round(b / (1024 * MB))} GB` : `${Math.round(b / MB)} MB`);

// ---------- Lemon Squeezy ----------
const API = (env) => env.LEMON_API_BASE || 'https://api.lemonsqueezy.com/v1';
const variantFor = (env, plan) => (plan === 'plus' ? env.LEMON_VARIANT_PLUS : plan === 'pro' ? env.LEMON_VARIANT_PRO : '');
const planForVariant = (env, v) => (String(v) === String(env.LEMON_VARIANT_PLUS) ? 'plus' : String(v) === String(env.LEMON_VARIANT_PRO) ? 'pro' : null);

async function ls(env, method, path, body) {
  const r = await fetch(API(env) + path, {
    method,
    headers: { authorization: `Bearer ${env.LEMON_API_KEY}`, accept: 'application/vnd.api+json', 'content-type': 'application/vnd.api+json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.errors?.[0]?.detail || `Lemon Squeezy error ${r.status}`);
  return j;
}

// A checkout page for this user and plan. The user id rides along so the webhook knows who paid.
export async function checkoutUrl(env, user, plan, returnUrl) {
  const variant = variantFor(env, plan);
  if (!variant) throw new Error('Unknown plan');
  const j = await ls(env, 'POST', '/checkouts', {
    data: {
      type: 'checkouts',
      attributes: {
        checkout_data: { email: user.email, name: user.name, custom: { user_id: user.id } },
        product_options: { redirect_url: returnUrl, enabled_variants: [Number(variant)] },
      },
      relationships: { store: { data: { type: 'stores', id: String(env.LEMON_STORE_ID) } }, variant: { data: { type: 'variants', id: String(variant) } } },
    },
  });
  return j.data.attributes.url;
}

// Customer portal (change card, switch plan, cancel) for an existing subscription.
export async function portalUrl(env, subId) {
  const j = await ls(env, 'GET', `/subscriptions/${encodeURIComponent(subId)}`);
  return j.data.attributes.urls?.customer_portal || null;
}

// Webhook signature: hex HMAC-SHA256 of the raw body with the signing secret (X-Signature header).
export async function verifyLemon(raw, sig, secret) {
  if (!sig || !secret) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (mac.length !== sig.length) return false;
  let d = 0;
  for (let i = 0; i < mac.length; i++) d |= mac.charCodeAt(i) ^ sig.charCodeAt(i);
  return d === 0;
}

// Turns a subscription_* webhook into what we store on the user. Returns { userId, sub } or null.
export function subFromEvent(env, ev) {
  const name = ev?.meta?.event_name || '';
  if (!name.startsWith('subscription_') || ev.data?.type !== 'subscriptions') return null;
  const a = ev.data.attributes || {};
  const plan = planForVariant(env, a.variant_id);
  const userId = ev.meta?.custom_data?.user_id;
  if (!plan || !userId) return null;
  return {
    userId: String(userId),
    sub: { id: String(ev.data.id), plan, status: a.status, renewsAt: a.renews_at || null, endsAt: a.ends_at || null, updatedAt: a.updated_at || new Date().toISOString() },
  };
}
