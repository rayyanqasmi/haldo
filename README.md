# Haldo

Get paid before you hand over the work. For freelance developers, designers and video editors.

1. You create a delivery and pick what you're delivering:
   - **Website or app:** a staging URL, plus the GitHub repo to transfer.
   - **Design:** upload preview boards, the final files, and optionally a Figma link.
   - **Video:** upload the preview cut and the final files (master, project, captions).
2. Your client opens one link and reviews the real work with a watermark on it. On video they can leave notes pinned to a timecode.
3. They type their name, tick "I approve this work" and pay.
4. Payment triggers the handover automatically:
   - the GitHub repo is transferred,
   - final files unlock for download,
   - sealed notes (logins, how-to-edit guide…) are revealed,
   - the manual checklist (Vercel, domain, Figma ownership…) is shown,
   - the watermark disappears.

There are no npm packages: it needs Node 18 or later. ffmpeg is optional but recommended, because it burns the watermark into design and video previews.

## Live setup (free, no card)

- **haldo.app**: static site on Cloudflare Pages (`node tools/build-static.js && npx wrangler pages deploy` from the repo root).
- **dashboard.haldo.app + pay.haldo.app**: the app as a Cloudflare Worker in `edge/` (D1 database, files in a private Supabase Storage bucket, watermarks burned in the browser by `public/upload.js`). Deploy with `cd edge && npx wrangler deploy`. Secrets: `SUPABASE_SERVICE_KEY`, `ADMIN_EMAIL` (and later `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `GITHUB_TOKEN`) via `npx wrangler secret put`.
- `server.js` is the same app for running locally on your own machine.

## Run it locally

On Windows, double-click `start-haldo.cmd`. Or run:

```bash
node demo/staging-site.js   # optional: a fake client site on http://localhost:4000
node server.js              # website on http://localhost:3000, dashboard on http://dashboard.localhost:3000
```

One server answers on two addresses:

| Address | What it is |
|---|---|
| `haldo.app` (`localhost:3000`) | The website, plus the client links (`/h/…`) |
| `dashboard.haldo.app` (`dashboard.localhost:3000`) | The freelancer dashboard: overview, deliveries, clients, payments, settings |

Old `/admin` links redirect to the dashboard.

With no `.env` it runs in **demo mode**: the pay button doesn't charge anything, and the GitHub transfer is only simulated.

## Deploy (Render)

`render.yaml` sets up one Docker web service (ffmpeg included) with a 10 GB persistent disk at `/var/data` for the database and uploads.

1. Push this repo to GitHub. Keep the repo private.
2. In Render, click **New → Blueprint** and pick the repo. Render reads `render.yaml`.
3. When it asks for `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `GITHUB_TOKEN`, leave them empty to stay in demo mode, or paste test keys.
4. Under **Settings → Custom Domains**, add both `haldo.app` and `dashboard.haldo.app`, then create the DNS records Render shows at your registrar. The dashboard only works on the `dashboard.` subdomain, so it needs the domain in place.
5. Open `https://dashboard.haldo.app`, create your account, and set `ADMIN_EMAIL` to that email so you also see the early-access list.
6. For Stripe, turn on **Connect** in the Stripe dashboard (freelancers get paid through it), add a webhook to `https://pay.haldo.app/webhooks/stripe` for `checkout.session.completed`, then put its `whsec_…` secret in `STRIPE_WEBHOOK_SECRET`.

The disk needs a paid instance (Starter or above). Without a disk, every redeploy wipes the data.

## Configuration

Copy `.env.example` to `.env` for local runs.

| Variable | What it does |
|---|---|
| `STRIPE_SECRET_KEY` | Real Stripe Checkout. Start with a `sk_test_` key. |
| `STRIPE_WEBHOOK_SECRET` | Backup confirmation if the client closes the tab after paying. |
| `GITHUB_TOKEN` | Real repo transfers. The token needs admin rights on the repo. |
| `ADMIN_EMAIL` | The Haldo owner's account. It also sees the early-access list and server status. |
| `STRIPE_PLATFORM_COUNTRY` | Country of Haldo's Stripe account (default `US`). Freelancers in other countries get payout-only accounts. |
| `UNPAID_LIMIT` | Most unpaid deliveries per freelancer at once (default 5). |
| `BASE_URL` | The website, e.g. `https://haldo.app`. Client links use it. Defaults to `RENDER_EXTERNAL_URL`. |
| `DASHBOARD_URL` | The dashboard. Defaults to the `dashboard.` subdomain of `BASE_URL`. |
| `DATA_DIR` | Where `db.json` and uploads live (a persistent disk in production). |
| `FFMPEG_PATH`, `FFPROBE_PATH` | Paths to ffmpeg, if it isn't on `PATH`. |

## Known limits (MVP)

- **Website previews use a watermark overlay, which is a deterrent, not DRM.** The real leverage is that the client doesn't own the repo, hosting or domain until they pay. Design and video previews have the watermark burned in, and unpaid clients only ever get that copy.
- **GitHub transfers to personal accounts** have to be accepted by the recipient via a GitHub email.
- **Vercel, Netlify, domains, CMS and Figma ownership are manual checklist items for now.**
- **The preview proxy suits normal websites.** Apps that hard-code absolute API URLs, or rely on login cookies, may not work fully in the preview.
- **Data is a JSON file** (`db.json`), and sealed notes are stored there in plain text. It's a single instance with one freelancer and no accounts yet.
