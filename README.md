# Haldo

Get paid, then hand over. For freelance developers, designers, photographers and video editors.

## How it works

1. The freelancer creates a delivery and uploads **the final files**: the code as a ZIP, the design files, the photos, the video.
2. Haldo makes the client's preview **from those same files**: images and videos get a watermark burned in (in the freelancer's browser at upload; the server checks the copy matches the file). Other files (ZIP, PDF, .fig…) are listed by name and size. Websites are reviewed on their live staging URL.
3. The client opens one link, reviews exactly what they'll get, approves by name and pays.
4. Payment unlocks the original files and the sealed notes. From then on the files are locked: the freelancer can't change or delete them, or delete the delivery.

Nothing that Haldo can't enforce counts as part of a delivery: no "I'll transfer it later" checklists and no external links.

## Live setup (free, no card)

- **haldo.app**: the website, a static site on Cloudflare Pages. `npm run site` builds `out/` from `landing.html` and deploys it. Early-access signups are saved by `functions/waitlist.js` in a KV store.
- **dashboard.haldo.app + pay.haldo.app**: the app, one Cloudflare Worker in `edge/`.
  - D1 database (`edge/schema.sql`): deliveries, accounts, sessions, one-time email links, rate limits.
  - Files in a private Supabase Storage bucket. The browser uploads straight to it with one-time URLs; downloads go through a permission check and a 2-minute signed link.
  - Emails (confirm email, reset password) through Resend, from `hello@haldo.app`.
  - Pages and helpers shared in `lib/` (views, dashboard, roles, validation).
- Deploy the app with `npm run deploy`; run it locally with `npm run dev`.

## Configuration (Worker)

Plain settings are in `edge/wrangler.toml`. Secrets are set with `npx wrangler secret put NAME` (never committed):

| Secret | What it does |
|---|---|
| `SUPABASE_SERVICE_KEY` | Access to the file storage bucket. |
| `RESEND_API_KEY` | Sends the confirmation and password-reset emails. Without it, sign-ups aren't asked to confirm their email. |
| `NOTES_KEY` | Encrypts sealed notes (32 random bytes, base64). |
| `ADMIN_EMAIL` | The Haldo owner's account: sees the early-access list and server status. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Optional, for later: Haldo's own Stripe platform account (Stripe Connect, with Haldo's fee). Without them each freelancer connects their own Stripe (see below). |

## Payments (no Haldo Stripe account needed)

Each freelancer connects **their own Stripe** in Settings by pasting a restricted key (Checkout Sessions: Write, nothing else). Full live secret keys are refused.

- The client approves by name and pays on Stripe Checkout, straight into the freelancer's Stripe. Haldo never holds the money and takes no fee in this mode (beta).
- Haldo unlocks a delivery only after asking Stripe, with that freelancer's key, that a checkout **started from this delivery** was paid for the exact amount and currency. Checked when the client returns from Stripe and whenever the client or freelancer opens the delivery, so a closed tab still unlocks.
- Keys are encrypted with `NOTES_KEY`; only the last 4 characters are ever shown. Old keys are kept (encrypted) so a payment started before a key swap still registers.
- Test keys (`rk_test_` / `sk_test_`) work for trying it out: clients pay with Stripe's test card, and both sides see clear "test mode" notes.
- Without a connected Stripe, clients can review but can't pay, and the freelancer can simulate a payment.

## Haldo plans (what freelancers pay Haldo)

| Plan | Price | Deliveries a month | File size |
|---|---|---|---|
| Free | $0 | 2 | 50 MB |
| Plus | $9/month | 10 | 100 MB |
| Pro | $19/month | 30 | 1 GB |

Billed through Creem (merchant of record: it runs the checkout, handles sales tax and VAT, and pays out to Haldo). Plans switch on only when all of these are set; until then everyone is on the free beta.

- Secrets: `CREEM_API_KEY` (`creem_test_...` uses Creem's sandbox), `CREEM_WEBHOOK_SECRET`
- Settings (`wrangler.toml`): `CREEM_PRODUCT_PLUS`, `CREEM_PRODUCT_PRO` (product ids)
- Webhook URL: `https://pay.haldo.app/webhooks/creem` (subscription events)
- `STORAGE_MAX_MB`: the biggest file the storage accepts. Supabase's free plan stops at 50 MB, so Plus/Pro file sizes above that need a bigger storage plan first.

Deliveries are counted when created (deleting one doesn't give the slot back) and reset on the 1st of each month. A cancelled plan keeps working until the paid month ends.

## Security

- Passwords: PBKDF2-SHA256 (100k iterations). Session and email-link tokens are stored only as hashes.
- New accounts must confirm their email. Reset links work once, for 1 hour, and log out every other session.
- Cross-site form posts are refused; HSTS, nosniff, frame and referrer headers on every response.
- Each freelancer only sees and changes their own deliveries.

## Known limits

- **Files are limited to 50 MB each** (Supabase free plan). Big masters need a bigger storage plan.
- **Video previews are watermarked in the freelancer's browser** (Chrome or Edge on a computer; real time, so a 2-minute video takes about 2 minutes). The server checks image previews match their file's shape, but can't yet check videos frame by frame.
- **Website previews use a watermark overlay**, a deterrent rather than DRM. The client doesn't get the code until they pay.
- **Freelancers need a Stripe account**, which Stripe offers in about 46 countries (not Pakistan, for example). Other payment providers can be added the same way later.
- **GitHub repo transfer is not available yet**: it needs each freelancer to connect their own GitHub account. Developers upload the code as a ZIP instead.
