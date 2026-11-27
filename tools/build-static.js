// Builds the public website (haldo.app) as a static folder for Netlify: out/
//   node tools/build-static.js
// - wraps landing.html in a full HTML document with favicons and share previews
// - switches the early-access form to Netlify Forms (no server needed)
// - generates favicons and the share image from brand/haldo-app-icon.png and brand/haldo-logo-dark.png (needs ffmpeg)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'out');
const SITE = 'https://haldo.app';
const DESC = 'Get paid, then hand over. Your client reviews the work with a watermark, approves and pays. Then the repo, files and logins unlock.';

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

let page = fs.readFileSync(path.join(ROOT, 'landing.html'), 'utf8');

// Netlify Forms: the form must be in the HTML with data-netlify and a form-name field.
const formBefore = '<form class="wl" id="wl" novalidate>';
if (!page.includes(formBefore)) throw new Error('early-access form not found in landing.html');
page = page.replace(
  formBefore,
  '<form class="wl" id="wl" name="early-access" method="POST" data-netlify="true" netlify-honeypot="company" novalidate>' +
    '<input type="hidden" name="form-name" value="early-access">' +
    '<p hidden><label>Leave this empty <input name="company"></label></p>'
);
page = page.replace('<input id="wl-email" type="email"', '<input id="wl-email" name="email" type="email"');

const fetchBefore = "const r = await fetch('/waitlist', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({email: email.value.trim(), source: 'landing'})});";
if (!page.includes(fetchBefore)) throw new Error('waitlist fetch not found in landing.html');
page = page.replace(
  fetchBefore,
  "const r = await fetch('/', {method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'}, body: new URLSearchParams({'form-name':'early-access', email: email.value.trim(), company: ''}).toString()});"
);
page = page.replace("'Signups only work on the live Haldo site. This page is a preview.'", "'That didn\\'t go through. Check your connection and try again.'");

const head = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="description" content="${DESC}">
<meta name="theme-color" content="#0b0b0d">
<link rel="icon" href="/favicon.ico?v=1" sizes="any">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=1">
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
ff('-i', icon, '-vf', 'scale=180:180', path.join(OUT, 'apple-touch-icon.png'));
ff('-i', icon, '-vf', 'scale=48:48', path.join(OUT, 'favicon.ico'));
ff('-f', 'lavfi', '-i', 'color=c=0x0b0b0d:s=1200x630', '-i', logo,
  '-filter_complex', '[1]scale=760:-1[l];[0][l]overlay=(W-w)/2:(H-h)/2', '-frames:v', '1', path.join(OUT, 'og.png'));

fs.writeFileSync(path.join(OUT, '404.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found · Haldo</title>
<link rel="icon" href="/favicon.ico?v=1"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#f2f1ec;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:16px}a{color:#c6ff3d}</style></head>
<body><div><p style="font-size:22px;font-weight:700;margin:0 0 6px">This page doesn't exist.</p><p style="color:#8d8c95;margin:0 0 16px">The link may be old or mistyped.</p><a href="/">Go to haldo.app</a></div></body></html>
`);

for (const f of fs.readdirSync(OUT)) console.log(`out/${f}  ${fs.statSync(path.join(OUT, f)).size} B`);
