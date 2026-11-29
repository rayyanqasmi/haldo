// Minimal Stripe client using fetch (no SDK dependency).
const crypto = require('crypto');

// STRIPE_API_BASE only for tests against a local fake.
const API = process.env.STRIPE_API_BASE || 'https://api.stripe.com/v1';

function form(obj, prefix, out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v !== null && typeof v === 'object') form(v, key, out);
    else if (v !== undefined) out.append(key, String(v));
  }
  return out;
}

async function call(method, path, body, idempotencyKey) {
  const res = await fetch(API + path, {
    method,
    headers: {
      authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      'content-type': 'application/x-www-form-urlencoded',
      ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
    },
    body: body ? form(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || `Stripe error ${res.status}`);
  return json;
}

const enabled = () => Boolean(process.env.STRIPE_SECRET_KEY);

// The client pays on Stripe Checkout. With Connect, the money goes to the freelancer's
// connected account (destination) and Haldo keeps `fee` (in minor units) as its application fee.
function createCheckout(handoff, baseUrl, { destination, fee } = {}) {
  return call('POST', '/checkout/sessions', {
    mode: 'payment',
    ...(destination
      ? { payment_intent_data: { transfer_data: { destination }, ...(fee > 0 ? { application_fee_amount: fee } : {}) } }
      : {}),
    line_items: {
      0: {
        quantity: 1,
        price_data: {
          currency: handoff.currency,
          unit_amount: handoff.amount,
          product_data: { name: `${handoff.project} — project handover` },
        },
      },
    },
    metadata: { handoff_id: handoff.id, token: handoff.token, fee: String(fee || 0) },
    success_url: `${baseUrl}/h/${handoff.token}/paid?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/h/${handoff.token}`,
  });
}

const getSession = (sessionId) => call('GET', `/checkout/sessions/${encodeURIComponent(sessionId)}`);

// Verify the Stripe-Signature header (https://docs.stripe.com/webhooks#verify-manually)
function verifyWebhook(rawBody, header, secret, toleranceSec = 300) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i), p.slice(i + 1)];
    })
  );
  const sigs = header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .map((p) => p.slice(3));
  if (!parts.t || !sigs.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest('hex');
  return sigs.some(
    (s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected))
  );
}

// ---------- Connect (freelancer payout accounts) ----------
// Same country as Haldo's own Stripe account: full account (card payments + transfers).
// Any other country: a "recipient" account that only receives transfers (Stripe cross-border payouts).
function createAccount({ email, country, recipient, userId }) {
  return call('POST', '/accounts', {
    type: 'express',
    country,
    email,
    capabilities: recipient ? { transfers: { requested: true } } : { card_payments: { requested: true }, transfers: { requested: true } },
    ...(recipient ? { tos_acceptance: { service_agreement: 'recipient' } } : {}),
    business_profile: { product_description: 'Freelance work delivered and paid through Haldo' },
    metadata: { haldo_user: userId },
  }, `acct-${userId}-${country}`);
}
const accountLink = (account, refreshUrl, returnUrl) =>
  call('POST', '/account_links', { account, refresh_url: refreshUrl, return_url: returnUrl, type: 'account_onboarding' });
const getAccount = (id) => call('GET', `/accounts/${encodeURIComponent(id)}`);
const loginLink = (id) => call('POST', `/accounts/${encodeURIComponent(id)}/login_links`);

module.exports = { enabled, createCheckout, getSession, verifyWebhook, createAccount, accountLink, getAccount, loginLink };
