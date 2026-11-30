// "Connect your own Stripe": each freelancer pastes a restricted Stripe key from their own account.
// The client pays on Stripe Checkout straight into the freelancer's Stripe; Haldo never touches the money.
// Haldo then asks Stripe (with that key) whether the session was paid, for the right amount, before unlocking.
import { sealNotes, openNotes } from './crypto.js';

const api = (env) => env.STRIPE_API_BASE || 'https://api.stripe.com/v1';

function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v !== null && typeof v === 'object') form(v, key, out);
    else if (v !== undefined) out.append(key, String(v));
  }
  return out;
}

async function call(env, key, method, path, body) {
  const res = await fetch(api(env) + path, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: body ? form(body) : undefined,
  });
  let j = {};
  try {
    j = await res.json();
  } catch {}
  if (!res.ok) throw new Error(j.error?.message || `Stripe error ${res.status}`);
  return j;
}

export const keyMode = (k) => (/^(sk|rk)_live_/.test(k) ? 'live' : 'test');

// Returns an error message, or '' if the key looks usable.
export function keyProblem(k) {
  if (!/^(sk|rk)_(live|test)_[A-Za-z0-9]{16,}$/.test(k)) return "That doesn't look like a Stripe key. It starts with rk_live_ (or rk_test_ / sk_test_ for testing).";
  if (k.startsWith('sk_live_')) return "That's your full secret key. For safety, create a restricted key instead (the steps are right here) and paste that.";
  return '';
}

// Checks the key works and can make checkouts (a restricted key needs Checkout Sessions: Write).
export async function testKey(env, key) {
  await call(env, key, 'GET', '/checkout/sessions?limit=1');
}

export async function sealKey(env, key) {
  return { key: await sealNotes(key, env.NOTES_KEY), mode: keyMode(key), last4: key.slice(-4), at: new Date().toISOString() };
}
const openKey = (env, s) => openNotes(s?.key || '', env.NOTES_KEY);

export function createCheckout(env, key, h, baseUrl) {
  return call(env, key, 'POST', '/checkout/sessions', {
    mode: 'payment',
    line_items: { 0: { quantity: 1, price_data: { currency: h.currency, unit_amount: h.amount, product_data: { name: `${h.project}: delivery` } } } },
    metadata: { haldo_delivery: h.id, token: h.token },
    success_url: `${baseUrl}/h/${h.token}/paid?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/h/${h.token}`,
  });
}

export async function startCheckout(env, owner, h, baseUrl) {
  const key = await openKey(env, owner.ownStripe);
  if (!key) throw new Error("your freelancer's Stripe connection needs to be redone");
  return createCheckout(env, key, h, baseUrl);
}

// Was any checkout started for this delivery paid in full? Tries the current key, then older ones
// (in case the freelancer swapped keys while a payment was in flight). Returns the payment or null.
export async function findPayment(env, owner, h) {
  const ids = (h.checkouts || []).map((c) => c.id).slice(-5);
  if (!ids.length || !owner?.ownStripe) return null;
  const keys = [owner.ownStripe, ...(owner.ownStripeOld || [])];
  for (const s of keys) {
    const key = await openKey(env, s);
    if (!key) continue;
    for (const id of ids) {
      let cs;
      try {
        cs = await call(env, key, 'GET', `/checkout/sessions/${encodeURIComponent(id)}`);
      } catch {
        continue;
      }
      const ok =
        cs.id === id &&
        cs.payment_status === 'paid' &&
        cs.metadata?.token === h.token &&
        Number(cs.amount_total) === Number(h.amount) &&
        String(cs.currency).toLowerCase() === String(h.currency).toLowerCase();
      if (ok) return { method: keyMode(key) === 'live' ? 'stripe' : 'stripe-test', ref: cs.payment_intent || cs.id, fee: 0 };
    }
  }
  return null;
}
