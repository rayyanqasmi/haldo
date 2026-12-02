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
  - Files in a private Backblaze B2 bucket (10 GB free, no card; files up to 2 GB each), through B2's S3 API with signed URLs (`edge/src/s3.js`). Deliveries made before B2 keep their files in the old Supabase bucket (50 MB per file); each delivery remembers which one it uses. The browser uploads straight to storage with one-time URLs; downloads go through a permission check and a 2-minute signed link.
  - Emails (confirm email, reset password) through Resend, from `hello@haldo.app`.
  - Pages and helpers shared in `lib/` (views, dashboard, roles, validation).
- Deploy the app with `npm run deploy`; run it locally with `npm run dev`.

## Configuration (Worker)

Plain settings are in `edge/wrangler.toml`. Secrets are set with `npx wrangler secret put NAME` (never committed):

| Secret | What it does |
|---|---|
| `B2_KEY_ID`, `B2_APP_KEY` | Backblaze B2 application key for the files bucket (settings `B2_ENDPOINT`, `B2_BUCKET` in `wrangler.toml`). After setting them, press **Set up uploads** in Settings (admin) once so browsers may upload to the bucket. |
| `SUPABASE_SERVICE_KEY` | The old file bucket, still used by deliveries made before B2. |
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

## Security

- Passwords: PBKDF2-SHA256 (100k iterations). Session and email-link tokens are stored only as hashes.
- New accounts must confirm their email. Reset links work once, for 1 hour, and log out every other session.
- Cross-site form posts are refused; HSTS, nosniff, frame and referrer headers on every response.
- Each freelancer only sees and changes their own deliveries.

## Known limits

- **Storage is 10 GB in total** on B2's free tier, and free downloads are up to 3× what's stored each month. Without a card on the B2 account, uploads and downloads stop when a cap is hit, rather than costing money.
- **Video previews are watermarked in the freelancer's browser** (Chrome or Edge on a computer; real time, so a 2-minute video takes about 2 minutes). The server checks image previews match their file's shape, but can't yet check videos frame by frame.
- **Website previews use a watermark overlay**, a deterrent rather than DRM. The client doesn't get the code until they pay.
- **Freelancers need a Stripe account**, which Stripe offers in about 46 countries (not Pakistan, for example). Other payment providers can be added the same way later.
- **GitHub repo transfer is not available yet**: it needs each freelancer to connect their own GitHub account. Developers upload the code as a ZIP instead.
