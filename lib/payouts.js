// Pricing and payout rules.
//   - A freelancer's first paid delivery is free.
//   - After that Haldo keeps 3% of each payment, capped at about $25 (per-currency caps below).
//   - At most UNPAID_LIMIT unpaid deliveries per freelancer at a time.
const store = require('./store');
const stripe = require('./stripe');

const FEE_RATE = 0.03;
// Cap of roughly US$25 in each currency Haldo accepts, in minor units (cents, paise...).
const FEE_CAP = { usd: 2500, eur: 2300, gbp: 2000, cad: 3500, aud: 3900, inr: 210000, pkr: 700000 };
const UNPAID_LIMIT = Number(process.env.UNPAID_LIMIT || 5);
// Country of Haldo's own Stripe account. Freelancers elsewhere get a payout-only ("recipient") account.
const PLATFORM_COUNTRY = String(process.env.STRIPE_PLATFORM_COUNTRY || 'US').toUpperCase();

// Paid through real payments (demo "payments" don't use up the free delivery).
const realPaid = (ownerId) => store.all(ownerId).filter((h) => h.payment && h.payment.method !== 'demo');

function feeFor(h) {
  const free = realPaid(h.ownerId).filter((x) => x.id !== h.id).length === 0;
  if (free) return { fee: 0, free: true };
  const cap = FEE_CAP[h.currency] ?? 2500;
  return { fee: Math.min(Math.round(h.amount * FEE_RATE), cap), free: false };
}

const unpaidCount = (ownerId) => store.all(ownerId).filter((h) => h.status === 'awaiting_payment').length;
const atUnpaidLimit = (ownerId) => unpaidCount(ownerId) >= UNPAID_LIMIT;

// Where the freelancer's payout setup stands.
//   'demo'    no Stripe key on the server: payments are simulated
//   'none'    not started
//   'pending' started but Stripe still needs details
//   'ready'   can receive money
function payoutState(user) {
  if (!stripe.enabled()) return 'demo';
  const s = user?.stripe;
  if (!s?.account) return 'none';
  return s.ready ? 'ready' : 'pending';
}

// Refresh our copy of the connected account's status from Stripe.
async function syncAccount(userId) {
  const u = store.user(userId);
  if (!u?.stripe?.account) return u;
  const a = await stripe.getAccount(u.stripe.account);
  const ready = a.capabilities?.transfers === 'active' && Boolean(a.payouts_enabled);
  return store.updateUser(userId, (x) => {
    x.stripe = { ...x.stripe, ready, detailsSubmitted: Boolean(a.details_submitted), checkedAt: new Date().toISOString() };
  });
}

// Countries offered in the payout form. Stripe has the final say: if a country isn't supported
// for payouts it rejects the account and we show its message.
const COUNTRIES = 'AE AL AR AT AU BA BD BE BG BH BJ BN BO BR BS BT BW CA CH CI CL CO CR CY CZ DE DK DO DZ EC EE EG ES ET FI FR GA GB GH GM GR GT GY HK HR HU ID IE IL IN IS IT JM JO JP KE KH KR KW KZ LC LI LK LT LU LV MA MC MD MG MK MN MO MT MU MX MY MZ NA NE NG NL NO NZ OM PA PE PH PK PL PT PY QA RO RS RW SA SE SG SI SK SN SV TH TN TR TT TW TZ US UY UZ VN ZA'
  .split(' ');
const countryName = (() => {
  let dn;
  try {
    dn = new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {}
  return (c) => (dn ? dn.of(c) : c);
})();
const countryOptions = () => COUNTRIES.map((c) => ({ code: c, name: countryName(c) })).sort((a, b) => a.name.localeCompare(b.name));

module.exports = { FEE_RATE, FEE_CAP, UNPAID_LIMIT, PLATFORM_COUNTRY, feeFor, unpaidCount, atUnpaidLimit, payoutState, syncAccount, countryOptions, COUNTRIES };
