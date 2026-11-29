# Haldo: full project brief

Paste this whole file into a new chat to give it the full context. Last updated: Nov 21, 2026.

Project folder: `C:\Users\Lenovo\Offhand`

---

## 1. What Haldo is

**One-liner:** "Get paid, then hand over."

**Who it's for:** freelance **developers, designers and video editors**, plus small studios.

**How it works:** the freelancer sends the client one link.
- The client reviews the real work with a watermark on it: a live website, design boards or a video.
- The client approves by name and pays.
- Payment **automatically hands the project over**:
  - the GitHub repo transfers to the client
  - final files unlock (masters, source, logo packs)
  - sealed notes and logins are revealed
  - the watermark comes off

**The problem it solves:** the last invoice is the hardest to collect. Once the client has the repo, the Figma file or the master, the freelancer has lost their leverage.

**Goal:** a SaaS that makes money.

**Name history:**
- **Haldo** was chosen Nov 20, 2026. The target domain is **haldo.app**. It was free in the registry on Nov 20 but **hasn't been bought yet**.
- Working title was "Handoff". It was dropped because handoff.com, handoff.ai and handoff.studio are live products with that name, and every handoff.* domain is taken.
- Inside the code the old names stay (the `handoffs` array in db.json, variable names), so existing data keeps working.
- In the UI, one project is called a **"delivery"**.

---

## 2. Competition and positioning

**File pay-to-unlock is crowded:**
- FileDue, Reveald, Delivault, LinkVault, FileCheckout, PayUnlock and PaidPromise
- WeTransfer paid transfers (preview, pay, files release, via Stripe)
- Fiverr watermarking; Pixieset and Pic-Time for photographers
- **unseal.link**: puts a paywall on any URL, uses Stripe, "get paid before delivering"
- Client portals: Sonido, Plutio and Taskade (approve-then-pay)
- ScreenLight (video review plus invoicing)
- Escrow.com (domains)

**Haldo's gap:** the others lock **exported files**. Haldo hands over the **whole project**:
- a watermarked **live** site preview
- an automatic GitHub repo transfer
- timecoded video notes before sign-off
- signed approval and payment in one step
- sealed logins and source notes

Searches were reasonably thorough, but they don't prove nobody else does this.

**Never** build a "kill switch" that disables a delivered site, because of the legal and reputational risk. Haldo only holds things back *before* handover.

---

## 3. What's built (working MVP, zero npm dependencies, Node 18+)

### Flow
1. **Two addresses, one server:** `haldo.app` is the website plus client links (`/h/…`). `dashboard.haldo.app` is the freelancer dashboard; locally `http://dashboard.localhost:3000`. Old `/admin` URLs redirect there.
   - **Dashboard pages (`lib/dash.js`, `public/dash.css`):** a sidebar with Overview, Deliveries, Clients, Payments, Early access and Settings.
     - **Overview:** KPI strip, "Needs your attention", a 6-month collected bar chart, recent deliveries and an activity feed.
     - **Deliveries:** status tabs and search.
     - **Delivery detail:** main column plus a right rail with progress and details.
     - **Settings:** read-only integration status.
     - **Style:** plain neutral greys, hairlines, status shown as a dot plus a word, lime only for the primary button, the active nav icon and money in.
   - **New delivery (`/deliveries/new`):**
     - **Step 1 is a role:** Developer, Web designer, UI/UX, Brand/graphic, Photographer, Video editor, Motion designer or Something else (`lib/roles.js`). The form reshapes to fit the role.
     - **`lib/validate.js` checks everything before creating the delivery:** links actually load (dead domains, 404 and password-protected pages are rejected), the GitHub repo and client account exist, Figma links are real Figma file URLs, and names and prices make sense. Errors show inline and keep what was typed.
2. **Delivery detail (`/deliveries/:id`):**
   - **Two upload boxes:** "Before payment: watermarked previews" and "After payment: what your client downloads" (up to 4 GB per file).
   - **Upload checks:** previews must really be images or video (a file renamed to .mp4 is rejected), and empty files are rejected.
   - **Readiness gate:** clients can't pay until the delivery is ready, meaning a staging site, or a ready preview plus finals or a source link. Until then they see "Almost ready".
3. **Client link (`/h/<token>`):**
   - **Website:** an iframe through the watermark proxy.
   - **Design:** a gallery.
   - **Video:** a player. Notes pin to a timecode, and clicking a note seeks the player.
   - The client enters a name, ticks "I approve this work" and clicks "Approve & pay".
4. **Payment:**
   - **With `STRIPE_SECRET_KEY`:** Stripe Checkout. The payment is verified on return at `/h/<token>/paid?session_id=…`. The webhook `/webhooks/stripe` checks its signature and acts as a backup.
   - **Without the key (demo mode):** the button marks the delivery paid without charging anything.
5. **Handover (idempotent):** status goes `awaiting_payment → paid → handed_over`. Then:
   - The GitHub repo transfers via `POST /repos/{owner}/{repo}/transfer`. This needs `GITHUB_TOKEN` and is simulated without it. Personal accounts must accept the transfer from a GitHub email.
   - Final files unlock. Before payment they return 402.
   - Sealed notes and the Figma link are revealed.
   - The checklist is shown.
   - The watermark is removed.
   - Every step is logged with a timestamp.

### Burned-in watermark (`lib/watermark.js`, needs ffmpeg)
- Each preview upload is queued and processed one at a time.
- The job overlays `assets/watermark-tile.png` (diagonal "PREVIEW · UNPAID") and `assets/watermark-bar.png` ("PREVIEW ONLY · FULL FILES UNLOCK AFTER PAYMENT · HALDO"). Both are pre-rendered PNGs, so the server needs no fonts.
- Images are downscaled to 2000px wide. Video goes to 720p H.264 (crf 26). Metadata is stripped.
- Unpaid clients only ever get the watermarked copy. While it's processing, `/h/:token/media/:name` returns 409. After payment, the original is served.
- SVG and audio previews are never shown unpaid.
- If ffmpeg is missing, the app falls back to a CSS overlay and shows a notice on the dashboard.
- Jobs still pending are re-queued when the server starts.

### Production hardening (done, tested locally in production mode)
- Freelancers sign up and log in (scrypt-hashed passwords, 30-day session cookies). Each sees only their own deliveries. `ADMIN_EMAIL` marks the Haldo owner's account (early-access list, server status).
- Cookies get the Secure flag.
- The client IP comes from X-Forwarded-For.
- `/healthz` endpoint.
- `DATA_DIR` sets where db.json and uploads live.
- `BASE_URL` falls back to `RENDER_EXTERNAL_URL`.
- `/waitlist` (the early-access form) is limited to 5 signups per IP every 10 minutes. Signups are listed on `/admin`.

### Files
```
server.js            routes, .env loader, admin auth, watermark queue
lib/store.js         JSON-file DB (data/db.json or $DATA_DIR), waitlist
lib/views.js         shared templates: new-delivery form, uploads, client page
lib/dash.js          dashboard shell (sidebar) and pages
lib/roles.js         the 8 roles, what each asks for, readiness check
lib/validate.js      real link / GitHub / input checks for new deliveries
public/dash.css      dashboard styles
start-haldo.cmd      double-click to run locally
lib/proxy.js         watermarked website preview proxy
lib/files.js         uploads, Range serving, safe names, paid-only downloads
lib/watermark.js     ffmpeg burn-in queue
lib/stripe.js        Stripe Checkout + webhook signature check (via fetch)
lib/handover.js      markPaidAndHandOver(): payment, GitHub transfer, logs
public/style.css     app styles (dark/lime, matches the landing page)
assets/*.png         watermark tile + bar
landing.html         landing page, served at "/"
demo/staging-site.js fake client site "Brewline Coffee" on :4000
Dockerfile           node:22-slim + ffmpeg, DATA_DIR=/var/data
render.yaml          Render Blueprint (see section 5)
.env.example, README.md, .gitignore, .gitattributes, .dockerignore
```

### Run locally
Double-click `start-haldo.cmd`. It opens two windows and the dashboard. Or run:
```
node demo/staging-site.js   # fake client site on :4000
node server.js              # website on localhost:3000, dashboard on dashboard.localhost:3000
```
On Windows, ffmpeg is installed via winget, which puts it on PATH.

### Tested
- All three kinds were tested end to end in demo mode, in the browser and with curl.
- Unpaid clients get the watermarked copy, which differs from the original.
- The media route returns 409 while a preview is processing.
- SVG previews fail closed.
- Final downloads return 402 before payment and 200 after.
- Range requests return 206, so seeking works.
- Path traversal attempts return 404.
- Production mode: admin returns 401 without the password and 200 with it, and the waitlist returns 429 on the 6th signup.
- After the rename to Haldo, the dashboard, client page, landing page and watermark burn were checked again.
- **Never tested:** real Stripe payments, real GitHub transfers, and running on Render.

### Known limits
- The website watermark is a deterrent, not DRM. The real leverage is that the client doesn't own the source until they pay.
- Vercel, Netlify, domain, CMS and Figma ownership transfers are manual checklist items.
- The proxy suits normal sites. Apps with hard-coded absolute API URLs or login cookies may break in the preview.
- Single freelancer, no user accounts, JSON file database, and sealed notes stored in plain text.

---

## 4. Landing page (`landing.html`)

**Published (private) at** https://claude.ai/artifact/DsGBQpRwPvd8979D141qij (version 5). It's private until shared via the page's Share menu, and the signup form only saves emails when the page is served by the live app.

**Current state (v4/v5, Nov 20–21):** the user said the earlier version was "way too much text" and that they couldn't find the part that actually works. So the page was cut down:
- **Hero:** short. Headline: "Stop ~~sending the repo~~ and hoping. Get paid, then hand over." The struck-out text cycles through "the Figma file" and "the 4K master". The subline is one sentence.
- **Live demo directly under the hero:**
  - a "LIVE DEMO · You're the client. Try it." label
  - Website / Design / Video tabs
  - a 1-2-3 guide (Look around → Approve & pay → Watch it unlock) that lights up as you go; the pay button pulses at step 2
  - a mock browser at `haldo.app/h/brewline-website`
  - paying removes the watermark, unlocks the sealed rows, ticks the steps and drops confetti
- **Client chat:** a fake conversation that ends on "Seen".
- **Pricing:** first paid delivery free, then 3% per paid delivery capped at $25 (Stripe fee separate). Fee calculator under the plans.
- **FAQ:** 4 one-line answers.
- **Signup:** an early-access form that POSTs to `/waitlist`.

**Removed:** the invoice card, the "how it works" pipeline, the terminal log, the comparison table, the fee calculator, and long FAQ answers.

**Design rules:**
- Dark background (#0b0b0d), lime (#c6ff3d), pink (#ff5c8a) for warnings, fonts Space Grotesk and JetBrains Mono.
- The user **loves this dark/lime look**.
- They **hated a full redesign** (a light "paper" style) and called the first version "AI slop" (glowing blobs, emoji icons, centered layout, pill buttons).
- **Only make targeted changes. Don't redesign.**

---

## 5. Deployment status (in progress)

- **Target host:** Render. `render.yaml` defines:
  - one Docker web service, `haldo`, on the `starter` plan (about $7/mo)
  - health check at `/healthz`
  - a 10 GB disk, `haldo-data`, mounted at `/var/data`
  - env vars: `NODE_ENV=production`, `DATA_DIR=/var/data`, `ADMIN_EMAIL`, and `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `GITHUB_TOKEN` (`sync: false`, left empty for demo mode)
- **Git:** the repo is initialized on `main` and all files are staged, but **nothing is committed yet**. This machine has no git identity. The user needs to supply a name and email; suggest their GitHub noreply address (`username@users.noreply.github.com`). The commit should end with the attribution line Claude Code provides.
- **Steps left (the user creates accounts and enters keys themselves; Claude never does):**
  1. The user creates an empty **private** GitHub repo. Claude commits and pushes, with the user's OK.
  2. The user signs up at Render, clicks New → Blueprint, picks the repo, and leaves the keys empty for demo mode. They create their account on the dashboard and set `ADMIN_EMAIL` to it.
  3. The user buys haldo.app (Cloudflare Registrar or Porkbun, roughly $12–20/yr). Then they add **both** `haldo.app` and `dashboard.haldo.app` in Render under Settings → Custom Domains, plus the DNS records Render shows. `render.yaml` sets `BASE_URL=https://haldo.app`. The dashboard only works on the subdomain, so it needs the domain.
  4. Add a Stripe **test** key and a webhook to `/webhooks/stripe` for `checkout.session.completed`. Do one test payment, then switch to live keys.
  5. Get 5–10 real freelancers to use it with a client who owes them money. That's the real test.
- **Right now:** the user wants to **test the actual working app**. It runs locally (`node server.js` and `node demo/staging-site.js`), and both were running on :3000 and :4000 when this was written. A public URL needs step 1 and 2.

---

## 6. Working with this user

- Direct, casual and impatient ("sucks", "cringe", "stop"). When they say stop, stop immediately.
- Wants strong, specific results and **short answers**. They hate walls of text and long option lists.
- Search before claiming something is new.
- Keep their approved design direction and change only what they point at.
- **Naming:** they rejected many lists as "cringe". Generating names backwards from free domains produced leftovers. If naming comes up again, ask for names or vibes they like and check those, rather than dumping lists. They picked Haldo "for now".
- Their email and personal details are private. Never put them in requests to outside services.

---

## 7. Later ideas
1. Automate Vercel/Netlify project transfers and domain transfers (registrar APIs) after payment.
2. A real database and user accounts, so multiple freelancers can sign up.
3. Encrypt sealed notes.
4. Milestone payments (e.g. 50% upfront, 50% at handover).
5. Email the freelancer when the client approves or pays.
6. Payment options for countries Stripe doesn't support.
