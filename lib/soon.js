// "Coming soon" page, shown on haldo.app (site build with HALDO_SOON=1) and on the app's addresses
// (Worker with MAINTENANCE = "on"). The form posts to /waitlist on the same address, which saves to the early-access list.
const KEY = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#c6ff3d" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="7.5" cy="12" r="4.5"/><path d="M12 12h10M18 12v4M21.5 12v3"/></svg>`;

function comingSoonPage({ icons = '' } = {}) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Haldo · Coming soon</title>
<meta name="description" content="Haldo is coming soon: the safest way for freelancers to get paid before they hand over their files.">
<meta name="theme-color" content="#0b0b0d">
${icons}
<style>
:root{color-scheme:dark;--bg:#0b0b0d;--card:#151519;--line:#25252c;--text:#f2f1ec;--muted:#8d8c95;--lime:#c6ff3d}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:var(--bg);color:var(--text);font:16px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
body{min-height:100vh;display:grid;place-items:center;padding:24px 16px;overflow-x:hidden;
  background:radial-gradient(600px 300px at 50% -60px,rgba(198,255,61,.10),transparent 70%),var(--bg)}
main{width:100%;max-width:520px;text-align:center;animation:up .7s cubic-bezier(.2,.8,.2,1) both}
@keyframes up{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
.brand{display:inline-flex;align-items:center;gap:10px;font-weight:700;font-size:22px;letter-spacing:-.01em;margin-bottom:34px}
.pill{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:999px;padding:5px 12px;font:500 12px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--muted);margin-bottom:18px}
.dot{width:7px;height:7px;border-radius:50%;background:var(--lime);box-shadow:0 0 0 0 rgba(198,255,61,.6);animation:pulse 2s infinite}
@keyframes pulse{70%{box-shadow:0 0 0 8px rgba(198,255,61,0)}100%{box-shadow:0 0 0 0 rgba(198,255,61,0)}}
h1{font-size:clamp(34px,8vw,52px);line-height:1.05;letter-spacing:-.03em;margin:0 0 14px}
h1 span{color:var(--lime)}
p.lead{color:var(--muted);font-size:17px;margin:0 auto 30px;max-width:440px}
form{display:flex;gap:8px;max-width:420px;margin:0 auto}
input{flex:1;min-width:0;background:var(--card);border:1px solid var(--line);border-radius:8px;color:var(--text);font:inherit;padding:12px 14px;caret-color:var(--lime)}
input:focus{outline:none;border-color:var(--lime)}
button{background:var(--lime);color:#0b0b0d;border:0;border-radius:8px;font-family:inherit;font-size:15px;font-weight:600;padding:12px 18px;cursor:pointer;white-space:nowrap}
button:hover{filter:brightness(1.05)}
.msg{min-height:1.6em;margin:12px 0 0;font:13px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--muted)}
.msg.ok{color:var(--lime)}.msg.bad{color:#ff5c8a}
footer{margin-top:44px;color:var(--muted);font-size:13px}
footer a{color:var(--text)}
@media(max-width:420px){form{flex-direction:column}button{width:100%}}
</style>
</head>
<body>
<main>
  <div class="brand">${KEY}<span>Haldo</span></div>
  <div><span class="pill"><span class="dot"></span>Coming soon</span></div>
  <h1>Get paid, <span>then</span> hand over.</h1>
  <p class="lead">We're putting the finishing touches on a safer way for freelancers to deliver work: clients review a watermarked preview, pay, and the files unlock. Leave your email and we'll tell you when it's ready.</p>
  <form id="f" novalidate>
    <input id="e" type="email" required placeholder="you@studio.com" autocomplete="email" aria-label="Email address">
    <input type="text" name="company" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px">
    <button type="submit">Notify me</button>
  </form>
  <p class="msg" id="m" aria-live="polite"></p>
  <footer>Questions? <a href="mailto:hello@haldo.app">hello@haldo.app</a></footer>
</main>
<script>
document.getElementById('f').addEventListener('submit', async function (ev) {
  ev.preventDefault();
  var e = document.getElementById('e'), m = document.getElementById('m');
  m.className = 'msg';
  if (!e.checkValidity() || !e.value.trim()) { m.className = 'msg bad'; m.textContent = 'Enter a valid email, like you@studio.com.'; e.focus(); return; }
  m.textContent = 'Adding you...';
  try {
    var r = await fetch('/waitlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: e.value.trim(), company: this.company.value }) });
    if (!r.ok) throw new Error();
    m.className = 'msg ok'; m.textContent = "You're on the list. We'll email you when Haldo opens."; e.value = '';
  } catch (_) { m.className = 'msg bad'; m.textContent = "That didn't go through. Try again in a moment."; }
});
</script>
</body></html>
`;
}

module.exports = { comingSoonPage };
