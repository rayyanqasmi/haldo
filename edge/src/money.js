// Payouts (Stripe Connect), Haldo's fee and the unpaid-delivery limit, for the Worker.
import stripeLib from '../../lib/stripe.js';
export const stripe = stripeLib;

const FEE_RATE = 0.03;
const FEE_CAP = { usd: 2500, eur: 2300, gbp: 2000, cad: 3500, aud: 3900, inr: 210000, pkr: 700000 };

export const unpaidLimit = (env) => Number(env.UNPAID_LIMIT || 5);
export const platformCountry = (env) => String(env.STRIPE_PLATFORM_COUNTRY || 'US').toUpperCase();

const realPaid = (list) => list.filter((h) => h.payment && h.payment.method === 'stripe');

// First paid delivery free, then 3% capped at about $25.
export function feeFor(h, ownerDeliveries) {
  if (realPaid(ownerDeliveries).filter((x) => x.id !== h.id).length === 0) return { fee: 0, free: true };
  return { fee: Math.min(Math.round(h.amount * FEE_RATE), FEE_CAP[h.currency] ?? 2500), free: false };
}

// With Haldo's own platform key: Stripe Connect (none / pending / ready).
// Without it: each freelancer connects their own Stripe (demo = not connected, test = test key, ready = live key).
export function payoutState(env, user) {
  if (!env.STRIPE_SECRET_KEY) return !user?.ownStripe ? 'demo' : user.ownStripe.mode === 'live' ? 'ready' : 'test';
  if (!user?.stripe?.account) return 'none';
  return user.stripe.ready ? 'ready' : 'pending';
}

export async function syncAccount(db, userId) {
  const u = await db.user(userId);
  if (!u?.stripe?.account) return u;
  const a = await stripe.getAccount(u.stripe.account);
  const ready = a.capabilities?.transfers === 'active' && Boolean(a.payouts_enabled);
  return db.updateUser(userId, (x) => {
    x.stripe = { ...x.stripe, ready, detailsSubmitted: Boolean(a.details_submitted), checkedAt: new Date().toISOString() };
  });
}

export const COUNTRIES = 'AE AL AR AT AU BA BD BE BG BH BJ BN BO BR BS BT BW CA CH CI CL CO CR CY CZ DE DK DO DZ EC EE EG ES ET FI FR GA GB GH GM GR GT GY HK HR HU ID IE IL IN IS IT JM JO JP KE KH KR KW KZ LC LI LK LT LU LV MA MC MD MG MK MN MO MT MU MX MY MZ NA NE NG NL NO NZ OM PA PE PH PK PL PT PY QA RO RS RW SA SE SG SI SK SN SV TH TN TR TT TW TZ US UY UZ VN ZA'.split(' ');
let dn;
try {
  dn = new Intl.DisplayNames(['en'], { type: 'region' });
} catch {}
export const countryOptions = () => COUNTRIES.map((c) => ({ code: c, name: dn ? dn.of(c) : c })).sort((a, b) => a.name.localeCompare(b.name));
