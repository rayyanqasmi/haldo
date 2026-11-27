// Minimal Stripe client using fetch (no SDK dependency).
const crypto = require('crypto');

const API = 'https://api.stripe.com/v1';

function form(obj, prefix, out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v !== null && typeof v === 'object') form(v, key, out);
    else if (v !== undefined) out.append(key, String(v));
  }
  return out;
}

async function call(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: {
      authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: body ? form(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || `Stripe error ${res.status}`);
  return json;
}

const enabled = () => Boolean(process.env.STRIPE_SECRET_KEY);

function createCheckout(handoff, baseUrl) {
  return call('POST', '/checkout/sessions', {
    mode: 'payment',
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
    metadata: { handoff_id: handoff.id, token: handoff.token },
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

module.exports = { enabled, createCheckout, getSession, verifyWebhook };
