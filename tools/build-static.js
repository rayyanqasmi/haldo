// Builds the public website (haldo.app) as a static folder for Cloudflare Pages: out/
//   node tools/build-static.js
// - wraps landing.html in a full HTML document with favicons and share previews
// - generates favicons and the share image from brand/haldo-app-icon.png and brand/haldo-logo-dark.png (needs ffmpeg)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'out');
const SITE = 'https://haldo.app';
const DESC = 'Haldo (haldo.app) lets freelance video editors, designers and developers get paid before handing over the files. Clients review a watermarked preview of the real work, pay, and the originals unlock automatically.';

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

let page = fs.readFileSync(path.join(ROOT, 'landing.html'), 'utf8');

// The early-access form posts JSON to /waitlist, handled by functions/waitlist.js on Cloudflare Pages.
page = page.replace("'Signups only work on the live Haldo site. This page is a preview.'", "'That didn\\'t go through. Check your connection and try again.'");

const head = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="description" content="${DESC}">
<meta name="theme-color" content="#0b0b0d">
<link rel="icon" href="/favicon.ico?v=1" sizes="any">
<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png?v=1"><link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png?v=1"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=1">
<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=1">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}/">
<meta property="og:title" content="Haldo: get paid, then hand over">
<meta property="og:description" content="${DESC}">
<meta property="og:image" content="${SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${SITE}/">
<style>body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>
`;
page = head + page.replace('</style>', '</style>\n</head><body>') + '\n</body></html>\n';
fs.writeFileSync(path.join(OUT, 'index.html'), page);

// Icons and share image
const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const icon = path.join(ROOT, 'brand', 'haldo-app-icon.png');
const logo = path.join(ROOT, 'brand', 'haldo-logo-dark.png');
ff('-i', icon, '-vf', 'scale=32:32', path.join(OUT, 'favicon-32.png'));
// Google search results need a square icon of at least 48x48 (multiples of 48).
ff('-i', icon, '-vf', 'scale=48:48', path.join(OUT, 'favicon-48.png'));
ff('-i', icon, '-vf', 'scale=192:192', path.join(OUT, 'favicon-192.png'));
ff('-i', icon, '-vf', 'scale=180:180', path.join(OUT, 'apple-touch-icon.png'));
ff('-i', icon, '-vf', 'scale=48:48', path.join(OUT, 'favicon.ico'));
ff('-f', 'lavfi', '-i', 'color=c=0x0b0b0d:s=1200x630', '-i', logo,
  '-filter_complex', '[1]scale=760:-1[l];[0][l]overlay=(W-w)/2:(H-h)/2', '-frames:v', '1', path.join(OUT, 'og.png'));

fs.writeFileSync(path.join(OUT, '404.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found · Haldo</title>
<link rel="icon" href="/favicon.ico?v=1"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#f2f1ec;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:16px}a{color:#c6ff3d}</style></head>
<body><div><p style="font-size:22px;font-weight:700;margin:0 0 6px">This page doesn't exist.</p><p style="color:#8d8c95;margin:0 0 16px">The link may be old or mistyped.</p><a href="/">Go to haldo.app</a></div></body></html>
`);

// Privacy policy and terms (plain pages, same look as the site).
const legalPage = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Haldo</title><meta name="description" content="${title} for Haldo.">
<link rel="icon" href="/favicon.ico?v=1" sizes="any"><link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png?v=1"><link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png?v=1"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=1"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=1">
<style>body{margin:0;background:#0b0b0d;color:#f2f1ec;font:16px/1.65 system-ui,-apple-system,'Segoe UI',sans-serif}main{max-width:720px;margin:0 auto;padding:40px 16px 80px}
a{color:#c6ff3d}h1{font-size:34px;letter-spacing:-.02em;margin:24px 0 4px}h2{font-size:19px;margin:32px 0 6px}p,li{color:#c9c8cf}.muted{color:#8d8c95;font-size:14px}.brand{color:#f2f1ec;text-decoration:none;font-weight:700}</style></head>
<body><main><a class="brand" href="/">Haldo</a><h1>${title}</h1><p class="muted">Last updated: 2 December 2026</p>${body}</main></body></html>
`;
fs.writeFileSync(path.join(OUT, 'privacy.html'), legalPage('Privacy policy', `
<p>Haldo (haldo.app) helps freelancers deliver work to clients: the client reviews a watermarked preview and the files unlock after payment. This page explains what we store and why.</p>
<h2>What we collect</h2>
<ul>
<li><b>Freelancer accounts:</b> your name, email address and a one-way hash of your password. If you use "Continue with Google", we receive your name and email address from Google. We don't receive your Google password or access to anything else in your Google account.</li>
<li><b>Deliveries:</b> project and client names, prices, the files you upload, notes you add (stored encrypted) and the activity on each delivery.</li>
<li><b>Clients:</b> the name a client types when approving work, the time, their IP address, and any feedback notes they leave.</li>
<li><b>Early-access list:</b> the email address you enter on haldo.app.</li>
<li><b>Client payments:</b> handled by the freelancer's own Stripe account. We never see or store card numbers; we keep the payment reference and amount.</li>
<li><b>Plan subscriptions:</b> billed by Creem, our merchant of record. Creem collects your payment details and billing address; we only receive your subscription status, plan and a customer reference.</li>
</ul>
<h2>Why we use it</h2>
<p>Only to run Haldo: to log you in, show your client the work, unlock files after payment, send account emails (confirming your email address, resetting your password) and keep the service secure, for example by limiting repeated login attempts. We don't sell your data and don't use it for advertising.</p>
<h2>Who processes it for us</h2>
<ul><li>Cloudflare (hosting and database)</li><li>Supabase (file storage)</li><li>Resend (account emails)</li><li>Stripe (clients' payments to freelancers)</li><li>Creem (plan subscriptions, taxes and invoices)</li><li>Google (only if you choose "Continue with Google")</li></ul>
<h2>Cookies</h2>
<p>We use one cookie to keep you logged in, and a short-lived one during Google sign-in. No tracking or advertising cookies.</p>
<h2>How long we keep it</h2>
<p>Account data stays while your account exists. Paid deliveries stay available to the client who paid for them. To delete your account and data, email us.</p>
<h2>Contact</h2>
<p>Questions or requests about your data: <a href="mailto:hello@haldo.app">hello@haldo.app</a></p>`));
fs.writeFileSync(path.join(OUT, 'terms.html'), legalPage('Terms of service', `
<p>By using Haldo (haldo.app) you agree to these terms.</p>
<h2>What Haldo does</h2>
<p>Haldo lets freelancers share watermarked previews of their work and release the original files to a client once the client pays. Haldo is a tool between a freelancer and their client; it isn't a party to the agreement between them.</p>
<h2>Your account</h2>
<p>Keep your login details safe. You're responsible for what happens in your account and for the files you upload: only upload work you have the right to deliver, and nothing illegal or harmful.</p>
<h2>Plans and billing</h2>
<p>Haldo has a Free plan (2 deliveries a month, files up to 50 MB each), Plus ($9 a month: 10 deliveries, files up to 100 MB each) and Pro ($19 a month: 30 deliveries, files up to 1 GB each). Deliveries are counted when you create them and reset on the 1st of each month. Prices are in US dollars; sales tax or VAT may be added at checkout depending on where you live.</p>
<p>Paid plans are sold and billed by Creem, our merchant of record, and renew every month until you cancel. You can cancel anytime from Settings → Manage billing; your plan stays on until the end of the month you've paid for and then returns to Free. Payments are non-refundable: cancelling stops future charges but doesn't refund the current month, except where the law requires a refund. Use the Free plan to try Haldo before you pay. If you were charged by mistake, email <a href="mailto:hello@haldo.app">hello@haldo.app</a>.</p>
<h2>Client payments</h2>
<p>Freelancers connect their own Stripe account. Clients pay through Stripe Checkout directly into that account; Haldo never receives or holds that money, takes no cut of it, and only checks with Stripe that a payment was made before unlocking the files. Refunds and disputes about the work are between the client and the freelancer, through Stripe.</p>
<h2>Files</h2>
<p>Once a client has paid, the delivered files are locked so the client keeps what they paid for. File size limits depend on your plan.</p>
<h2>Not allowed</h2>
<p>Don't use Haldo for anything illegal, for work you don't have the rights to, for malware, or to mislead or defraud anyone. We may suspend accounts that do.</p>
<h2>Availability</h2>
<p>Haldo is a young product and provided as it is. We work to keep it running and your data safe, but can't promise it will always be available or error-free.</p>
<h2>Changes and contact</h2>
<p>We may update these terms and will change the date above when we do. Questions: <a href="mailto:hello@haldo.app">hello@haldo.app</a></p>`));

// Search engines: allow everything on haldo.app and point them at the sitemap.
fs.writeFileSync(path.join(OUT, 'robots.txt'), 'User-agent: *\nAllow: /\n\nSitemap: https://haldo.app/sitemap.xml\n');
const today = new Date().toISOString().slice(0, 10);
fs.writeFileSync(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${['/', '/privacy', '/terms'].map((u) => `  <url><loc>https://haldo.app${u}</loc><lastmod>${today}</lastmod></url>`).join('\n')}
</urlset>
`);
for (const f of fs.readdirSync(OUT)) console.log(`out/${f}  ${fs.statSync(path.join(OUT, f)).size} B`);
