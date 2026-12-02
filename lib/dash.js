// The freelancer dashboard (dashboard.haldo.app): sidebar shell + pages.
// Plain on purpose: neutral greys, hairlines, lime only for the primary action and money that came in.
const v = require('./views');
const { esc, money, fmtTime, bytes } = v;
const { roleOf, readiness } = require('./roles');

// ---------- small helpers ----------
const DAY = 864e5;
const ago = (iso) => {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!Number.isFinite(d)) return '';
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  if (d < 86400 * 30) return `${Math.floor(d / 86400)}d ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};
const lastAt = (h) => h.log?.at(-1)?.at || h.createdAt;
const paidAt = (h) => h.payment?.at || null;
const unpaid = (h) => h.status === 'awaiting_payment';

// One status per delivery, including "not ready" (the client can't pay yet).
function statusOf(h) {
  if (h.status === 'handed_over') return { key: 'done', label: 'Handed over', tone: 'ok' };
  if (h.status === 'paid') return { key: 'paid', label: 'Paid · handing over', tone: 'info' };
  if (!readiness(h).ok) return { key: 'draft', label: 'Not ready', tone: 'mute' };
  return { key: 'waiting', label: 'Awaiting payment', tone: 'warn' };
}
const status = (h) => {
  const s = statusOf(h);
  return `<span class="st st-${s.tone}">${s.label}</span>`;
};

// Totals in the currency most deliveries use; others are counted separately.
function mainCurrency(list) {
  const n = {};
  for (const h of list) n[h.currency] = (n[h.currency] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || 'usd';
}
const sum = (list) => list.reduce((a, h) => a + (h.amount || 0), 0);

// Log lines were written for the client page. Reword the ones that address "your freelancer".
function forYou(msg) {
  return String(msg)
    .replace(/^(\d+) manual step\(s\) listed below for your freelancer to complete\.$/, (_, n) => `${n} handover step${n === '1' ? '' : 's'} left for you to do by hand.`)
    .replace(/ Your freelancer can see this and needs to finish it by hand\./, ' Finish it by hand.')
    .replace(/^Figma file link unlocked\. Your freelancer moves ownership.*$/, 'Figma link unlocked for the client. Move the file to their team in Figma.')
    .replace(/^Payment received \(demo\)\.$/, 'Payment received (demo mode, no money moved).')
    .replace(/^Payment received \(stripe\)\.$/, 'Payment received through Stripe.')
    .replace(/^Payment received \(stripe-test\)\.$/, 'Test payment through Stripe (test mode, no real money).')
    .replace(/^Payment confirmed by your freelancer\.$/, 'You confirmed the payment.')
    .replace(/^Watermark removed from the preview\.$/, 'Watermark removed. The client now sees the clean work.');
}
const important = (l) => /^(Delivery created|Work approved|Payment received|Payment confirmed)|says they've paid/.test(l.msg) || l.level === 'error' || /transfer/i.test(l.msg);

// ---------- icons (16px line icons) ----------
const I = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  overview: I('<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>'),
  deliveries: I('<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>'),
  clients: I('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.4 3.4-5.5 6.5-5.5s5.7 2.1 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.8c1.6.8 2.7 2.6 3 5.2"/>'),
  payments: I('<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 10h19M6.5 15h4"/>'),
  admin: I('<path d="M12 3l8 4v5c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V7l8-4z"/>'),
  waitlist: I('<path d="M4 6h16M4 12h10M4 18h7"/><circle cx="18" cy="17" r="3"/>'),
  settings: I('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  ext: I('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
  menu: I('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  copy: I('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/>'),
  search: I('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>'),
  back: I('<path d="M15 18l-6-6 6-6"/>'),
  logout: I('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/>'),
};

const PAYOUT_LABEL = { manual: 'Payments on', demo: 'Payments: add a way to get paid', test: 'Payments: Stripe test mode', none: 'Payouts not set up', pending: 'Payouts: finish setup', ready: 'Payments on' };
const methodName = (m) => (m === 'demo' ? 'Simulated (test mode)' : m === 'stripe-test' ? 'Stripe test payment' : m === 'manual' ? 'Confirmed by you' : 'Stripe');
function payoutBanner(ctx) {
  if (ctx.own && ctx.payout === 'demo')
    return `<div class="notice"><b>Add how clients can pay you.</b> Bank account, JazzCash, Easypaisa, PayPal, Wise, Payoneer, any link: whatever you already use. Until you do, clients can review your work but can't pay. <a href="/settings#manual">Add a way to get paid →</a></div>`;
  if (ctx.own && ctx.payout === 'test')
    return `<div class="notice bad"><b>Your Stripe is connected in test mode.</b> Clients can "pay" with Stripe's test card (4242 4242 4242 4242), which unlocks the files for free. Great for trying it out; connect a live key before sending a link to a real client. <a href="/settings#payouts">Switch to live →</a></div>`;
  if (ctx.payout === 'demo')
    return `<div class="notice bad"><b>Test mode: payments aren't live yet.</b> Client links work and clients can review the work, but they can't pay, and nothing unlocks for them. Don't use Haldo for a real client payment yet. On a delivery, use <b>Simulate payment</b> to see exactly what your client would get.</div>`;
  if (ctx.payout === 'none')
    return `<div class="notice"><b>Set up payouts so clients can pay you.</b> It takes about 5 minutes with Stripe. Until then, client links can't take payment. <a href="/settings#payouts">Set up payouts →</a></div>`;
  if (ctx.payout === 'pending')
    return `<div class="notice"><b>Stripe still needs a few details</b> before you can get paid. <a href="/settings#payouts">Finish payout setup →</a></div>`;
  return '';
}

// ---------- shell ----------
function shell(ctx, { title, active, crumbs = [], actions = '', body }) {
  const { env } = ctx;
  const item = (key, href, label) =>
    `<a href="${href}" class="${active === key ? 'on' : ''}" ${active === key ? 'aria-current="page"' : ''}>${ICON[key]}<span>${label}</span></a>`;
  const crumbHtml = crumbs.length > 1
    ?`<nav class="crumbs" aria-label="Breadcrumb">${crumbs
        .map((c, i) => (c.href && i < crumbs.length - 1 ? `<a href="${c.href}">${esc(c.label)}</a>` : `<span>${esc(c.label)}</span>`))
        .join('<i>/</i>')}</nav>`
    : '';
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="https://haldo.app/favicon.ico?v=1" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="https://haldo.app/favicon-32.png?v=1"><link rel="apple-touch-icon" href="https://haldo.app/apple-touch-icon.png?v=1">
<title>${esc(title)} · Haldo</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/static/style.css?v=6"><link rel="stylesheet" href="/static/dash.css?v=6">
</head><body class="dash">
<aside class="side" id="side">
  <a class="side-brand" href="/">${v.LOGO}<span>Haldo</span></a>
  <a class="btn side-new" href="/deliveries/new">${ICON.plus}New delivery</a>
  <nav class="side-nav" aria-label="Main">
    ${item('overview', '/', 'Overview')}
    ${item('deliveries', '/deliveries', 'Deliveries')}
    ${item('clients', '/clients', 'Clients')}
    ${item('payments', '/payments', 'Payments')}
    ${item('settings', '/settings', 'Settings')}
    ${ctx.isAdmin ? item('admin', '/admin', 'Admin') : ''}
    <a href="mailto:hello@haldo.app">Help: hello@haldo.app</a>
  </nav>
  <div class="side-foot">
    <a href="/settings#payouts" class="mode"><span class="dot ${['ready', 'manual'].includes(ctx.payout) ? 'ok' : 'warn'}"></span>${PAYOUT_LABEL[ctx.payout]}</a>
    <div class="who"><span class="av">${esc((ctx.user?.name || '?').trim().charAt(0).toUpperCase())}</span><span class="who-t"><b>${esc(ctx.user?.name || '')}</b><small>${esc(ctx.user?.email || '')}</small></span>
      <form method="post" action="/logout"><button class="linkbtn" type="submit" title="Log out" aria-label="Log out">${ICON.logout}</button></form></div>
  </div>
</aside>
<div class="scrim" data-close></div>
<div class="dwrap">
  <header class="dbar ${crumbs.length > 1 || actions ? '' : 'bare'}">
    <button class="menu-btn" type="button" aria-label="Open menu" aria-controls="side" data-open>${ICON.menu}</button>
    ${crumbHtml}
    <div class="dbar-r">${actions}</div>
  </header>
  <main class="dmain">${active !== 'settings' || (!ctx.own && ctx.payout === 'demo') ? payoutBanner(ctx) : ''}${body}</main>
</div>
<script>
document.addEventListener('click',function(e){
  if(e.target.closest('[data-open]'))document.body.classList.add('nav-open');
  if(e.target.closest('[data-close]'))document.body.classList.remove('nav-open');
  var c=e.target.closest('[data-copy]');if(c){var i=document.getElementById(c.dataset.copy);i.select();
    var done=function(){var t=c.querySelector('span')||c;var o=t.textContent;t.textContent='Copied';setTimeout(function(){t.textContent=o},1400)};
    (navigator.clipboard?navigator.clipboard.writeText(i.value):Promise.reject()).then(done,function(){document.execCommand('copy');done()})}
});
</script>
</body></html>`;
}

const pageHead = (title, sub, right = '') =>
  `<div class="ph"><div><h1>${esc(title)}</h1>${sub ? `<p class="ph-sub">${sub}</p>` : ''}</div>${right ? `<div class="ph-r">${right}</div>` : ''}</div>`;

const emptyState = (title, text, cta = '') => `<div class="empty-box"><b>${esc(title)}</b><p>${text}</p>${cta}</div>`;

// ---------- overview ----------
function monthlyBars(all, cur) {
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
    return { y: d.getFullYear(), m: d.getMonth(), label: d.toLocaleDateString('en-US', { month: 'short' }), total: 0 };
  });
  for (const h of all) {
    if (!paidAt(h) || h.currency !== cur) continue;
    const d = new Date(paidAt(h));
    const b = months.find((x) => x.y === d.getFullYear() && x.m === d.getMonth());
    if (b) b.total += h.amount || 0;
  }
  const max = Math.max(...months.map((x) => x.total), 1);
  const W = 520, H = 150, pad = 22, bw = 40, gap = (W - bw * 6) / 6;
  const bars = months
    .map((b, i) => {
      const x = gap / 2 + i * (bw + gap);
      const hgt = b.total ? Math.max(3, Math.round(((H - pad - 18) * b.total) / max)) : 0;
      const last = i === 5;
      return `<g><title>${b.label}: ${money(b.total, cur)}</title>
        <rect x="${x}" y="${H - pad - hgt}" width="${bw}" height="${hgt}" rx="2" class="${last ? 'bar-cur' : 'bar'}"/>
        ${b.total ? `<text x="${x + bw / 2}" y="${H - pad - hgt - 6}" text-anchor="middle" class="bar-v">${money(b.total, cur).replace(/\.00$/, '')}</text>` : ''}
        <text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" class="bar-l">${b.label}</text></g>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="bars" role="img" aria-label="Collected per month, last 6 months">
    <line x1="0" y1="${H - pad}" x2="${W}" y2="${H - pad}" class="axis"/>${bars}</svg>`;
}

function attention(all) {
  const out = [];
  for (const h of all) {
    const link = `/deliveries/${esc(h.id)}`;
    if (unpaid(h) && !readiness(h).ok) {
      const miss = readiness(h).items.find((i) => !i.ok);
      out.push({ tone: 'mute', at: h.createdAt, html: `<a href="${link}">${esc(h.project)}</a> can't be paid yet: ${esc(miss.label.charAt(0).toLowerCase() + miss.label.slice(1))}.` });
      continue;
    }
    if (unpaid(h)) {
      const days = Math.floor((Date.now() - new Date(h.createdAt).getTime()) / DAY);
      if (days >= 7) out.push({ tone: 'warn', at: h.createdAt, html: `<a href="${link}">${esc(h.project)}</a> has been waiting for payment for ${days} days. ${money(h.amount, h.currency)} from ${esc(h.clientName)}.` });
      const notes = (h.comments || []).length;
      if (notes) out.push({ tone: 'info', at: h.comments.at(-1).at, html: `${esc(h.clientName)} left ${notes} note${notes === 1 ? '' : 's'} on <a href="${link}">${esc(h.project)}</a>.` });
    }
    const failed = (h.log || []).find((l) => l.level === 'error');
    if (failed && h.status !== 'awaiting_payment')
      out.push({ tone: 'bad', at: failed.at, html: `<a href="${link}">${esc(h.project)}</a>: ${esc(failed.msg)}` });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

function overview(ctx, { welcome = false } = {}) {
  const { all } = ctx;
  const cur = mainCurrency(all);
  const inCur = all.filter((h) => h.currency === cur);
  const open = inCur.filter(unpaid);
  const paid = inCur.filter((h) => paidAt(h));
  const now = new Date();
  const thisMonth = paid.filter((h) => {
    const d = new Date(paidAt(h));
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });
  const waits = paid.map((h) => (new Date(paidAt(h)) - new Date(h.createdAt)) / DAY).filter((d) => d >= 0);
  const avgWait = waits.length ? waits.reduce((a, b) => a + b, 0) / waits.length : null;
  const others = all.length - inCur.length;

  const items = attention(all);
  // Only the moments that matter: created, approved, paid, handed over, problems. No upload chatter.
  const feed = all
    .flatMap((h) => (h.log || []).filter((l) => important(l)).map((l) => ({ ...l, h })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 7);

  const body = `
${welcome ? `<div class="notice ok"><b>Welcome to Haldo, ${esc((ctx.user?.name || '').split(' ')[0])}.</b> Next: ${['none', 'demo'].includes(ctx.payout) ? `<a href="/settings#payouts">${ctx.own ? 'connect your Stripe' : 'set up payouts'}</a> so clients can pay you, then ` : ''}<a href="/deliveries/new">create your first delivery</a>. ${ctx.own ? 'Haldo is free while in beta.' : "It's free: no Haldo fee on your first paid one."}</div>` : ''}
${pageHead('Overview', now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))}
<div class="kpis three">
  <div class="kpi"><span>Waiting to be paid</span><b>${money(sum(open), cur)}</b><small>${open.length} deliver${open.length === 1 ? 'y' : 'ies'}</small></div>
  <div class="kpi"><span>Collected this month</span><b class="pos">${money(sum(thisMonth), cur)}</b><small>${thisMonth.length} payment${thisMonth.length === 1 ? '' : 's'}</small></div>
  <div class="kpi"><span>Average time to get paid</span><b>${avgWait == null ? '—' : avgWait < 1 ? 'Same day' : `${avgWait.toFixed(1)} days`}</b><small>from creating the link to payment</small></div>
</div>
${others ? `<p class="fine">Totals are in ${cur.toUpperCase()}. ${others} deliver${others === 1 ? 'y is' : 'ies are'} in other currencies.</p>` : ''}

<div class="cols">
  <section class="panel">
    <div class="panel-h"><h2>Needs your attention</h2>${items.length ? `<span class="count">${items.length}</span>` : ''}</div>
    ${
      items.length
        ? `<ul class="attn">${items
            .slice(0, 8)
            .map((i) => `<li><span class="dot ${i.tone}"></span><p>${i.html}</p><time>${ago(i.at)}</time></li>`)
            .join('')}</ul>`
        : `<p class="quiet">Nothing needs you right now. Unpaid links older than a week, client notes and failed transfers show up here.</p>`
    }
  </section>
  <section class="panel">
    <div class="panel-h"><h2>Collected</h2><span class="count">last 6 months · ${cur.toUpperCase()}</span></div>
    ${monthlyBars(all, cur)}
  </section>
</div>

<div class="cols">
  <section class="panel">
    <div class="panel-h"><h2>Recent deliveries</h2><a class="more" href="/deliveries">View all</a></div>
    ${
      all.length
        ? `<table class="dt compact"><tbody>${all
            .slice(0, 6)
            .map(
              (h) => `<tr data-href="/deliveries/${esc(h.id)}"><td><a class="rowlink" href="/deliveries/${esc(h.id)}">${esc(h.project)}</a><div class="sub">${esc(h.clientName)}</div></td><td>${status(h)}</td><td class="num">${money(h.amount, h.currency)}</td></tr>`
            )
            .join('')}</tbody></table>`
        : emptyState('No deliveries yet', 'Create one, send the link to your client, and get paid before you hand anything over.', `<a class="btn" href="/deliveries/new">${ICON.plus}Create your first delivery</a>`)
    }
  </section>
  <section class="panel">
    <div class="panel-h"><h2>Activity</h2></div>
    ${
      feed.length
        ? `<ul class="feed">${feed
            .map((l) => `<li><span class="fd fd-${esc(l.level)}"></span><div><p>${esc(forYou(l.msg))}</p><a href="/deliveries/${esc(l.h.id)}">${esc(l.h.project)}</a></div><time>${ago(l.at)}</time></li>`)
            .join('')}</ul>`
        : '<p class="quiet">Approvals, payments and handovers appear here as they happen.</p>'
    }
  </section>
</div>`;
  return shell(ctx, { title: 'Overview', active: 'overview', crumbs: [{ label: 'Overview' }], body: body + rowLinkScript });
}

// Clicking anywhere on a row opens it (the real link stays for keyboard and middle-click).
const rowLinkScript = `<script>
document.addEventListener('click',function(e){var r=e.target.closest('tr[data-href]');if(!r||e.target.closest('a,button,input'))return;location.href=r.dataset.href});
</script>`;

// ---------- deliveries ----------
const FILTERS = [
  ['all', 'All', () => true],
  ['waiting', 'Awaiting payment', (h) => statusOf(h).key === 'waiting'],
  ['draft', 'Not ready', (h) => statusOf(h).key === 'draft'],
  ['done', 'Handed over', (h) => h.status !== 'awaiting_payment'],
];

function deliveries(ctx, { filter = 'all', client = '' } = {}) {
  const base = client ? ctx.all.filter((h) => h.clientName === client) : ctx.all;
  const f = FILTERS.find((x) => x[0] === filter) || FILTERS[0];
  const list = base.filter(f[2]);
  const q = (k) => `/deliveries?status=${k}${client ? `&client=${encodeURIComponent(client)}` : ''}`;
  const tabs = `<div class="tabs" role="tablist">${FILTERS.map(
    ([k, label, fn]) => `<a href="${q(k)}" role="tab" class="${k === f[0] ? 'on' : ''}" ${k === f[0] ? 'aria-selected="true"' : ''}>${label}<em>${base.filter(fn).length}</em></a>`
  ).join('')}</div>`;

  const rows = list
    .map(
      (h) => `<tr data-href="/deliveries/${esc(h.id)}" data-q="${esc(`${h.project} ${h.clientName} ${roleOf(h).label}`.toLowerCase())}">
  <td><a class="rowlink" href="/deliveries/${esc(h.id)}">${esc(h.project)}</a><div class="sub">${esc(h.clientName)}</div></td>
  <td class="hide-sm"><span class="role">${esc(roleOf(h).label)}</span></td>
  <td>${status(h)}</td>
  <td class="num">${money(h.amount, h.currency)}</td>
  <td class="num muted hide-sm" title="${esc(fmtTime(lastAt(h)))}">${ago(lastAt(h))}</td>
</tr>`
    )
    .join('');

  const body = `
${pageHead(client ? client : 'Deliveries', client ? `Deliveries for this client · <a href="/deliveries">show all clients</a>` : 'Every link you have sent, and where each one stands.')}
<section class="panel flush">
  <div class="toolbar">${tabs}<label class="search">${ICON.search}<input type="search" placeholder="Search project or client" aria-label="Search deliveries" id="q"></label></div>
  ${
    list.length
      ? `<div class="tablewrap"><table class="dt"><thead><tr><th>Project</th><th class="hide-sm">Type</th><th>Status</th><th class="num">Amount</th><th class="num hide-sm">Last activity</th></tr></thead><tbody>${rows}</tbody></table></div>
         <p class="quiet nomatch" hidden>No deliveries match that search.</p>`
      : `<div class="pad">${
          base.length
            ? emptyState('Nothing here', 'No deliveries are in this state right now.')
            : emptyState('No deliveries yet', 'A delivery is one project for one client: the preview they review, the price, and what unlocks when they pay.', `<a class="btn" href="/deliveries/new">${ICON.plus}Create your first delivery</a>`)
        }</div>`
  }
</section>
<script>
(function(){var q=document.getElementById('q');if(!q)return;var rows=[].slice.call(document.querySelectorAll('tr[data-q]')),none=document.querySelector('.nomatch');
q.addEventListener('input',function(){var s=q.value.trim().toLowerCase(),n=0;rows.forEach(function(r){var on=!s||r.dataset.q.indexOf(s)>-1;r.hidden=!on;if(on)n++});if(none)none.hidden=n>0})})();
</script>${rowLinkScript}`;
  return shell(ctx, { title: 'Deliveries', active: 'deliveries', crumbs: client ? [{ label: 'Clients', href: '/clients' }, { label: client }] : [{ label: 'Deliveries' }], body });
}

function newDelivery(ctx, form) {
  const full = ctx.unpaid.count >= ctx.unpaid.limit;
  const body = `
${pageHead('New delivery', 'One project for one client.')}
<div class="narrow">${
    full
      ? `<div class="notice"><b>You have ${ctx.unpaid.count} unpaid deliveries, the most you can have open at once.</b> Once a client pays, or you delete one you no longer need, you can add a new one. <a href="/deliveries?status=waiting">See unpaid deliveries →</a></div>`
      : `${ctx.freeLeft && !ctx.own ? `<p class="freebie">Your first paid delivery is free: Haldo takes no fee on it.</p>` : ''}${v.newDeliveryForm(form)}`
  }</div>`;
  return shell(ctx, { title: 'New delivery', active: 'deliveries', crumbs: [{ label: 'Deliveries', href: '/deliveries' }, { label: 'New' }], body });
}

// ---------- delivery detail ----------
function detail(ctx, h) {
  const R = roleOf(h);
  const kind = h.kind || R.kind;
  const clientUrl = `${ctx.env.baseUrl}/h/${h.token}`;
  const r = readiness(h);
  const st = statusOf(h);
  const steps = [
    ['Created', h.createdAt],
    ['Ready to pay', r.ok ? null : false],
    ['Approved', h.approval?.at],
    ['Paid', paidAt(h)],
    ['Handed over', h.status === 'handed_over' ? lastAt(h) : null],
  ];
  const doneIdx = h.status === 'handed_over' ? 4 : h.status === 'paid' ? 3 : h.approval ? 2 : r.ok ? 1 : 0;

  const filesPanel = `<section class="panel" id="files">
  <div class="panel-h"><h2>${esc(R.finals.title)}</h2><span class="count">${(h.finals || []).length} file${(h.finals || []).length === 1 ? '' : 's'}</span></div>
  <p class="quiet">${esc(R.finals.hint)}</p>
  <p class="quiet">${kind === 'website' ? 'Your client reviews the live staging site and gets these files after paying.' : 'Images and videos are shown to your client with the watermark burned in, made from these exact files. Other files are listed by name and size. Everything unlocks the moment they pay.'}</p>
  ${v.uploader(h, 'final', '', '', '', ctx.fileLimit || '50 MB')}
</section>
<script src="/static/upload.js"></script>`;

  // Client, type and amount are already in the page header.
  const facts = [
    kind === 'website' ? ['Staging', `<a href="${esc(h.stagingUrl)}" target="_blank" rel="noopener">${esc(h.stagingUrl.replace(/^https?:\/\//, ''))}</a>`] : null,
    ['Approved', h.approval ? `${esc(h.approval.name)}<div class="sub">${fmtTime(h.approval.at)}</div>` : '<span class="muted">Not yet</span>'],
    ['Payment', h.payment ? `${esc(methodName(h.payment.method))}<div class="sub mono">${esc(h.payment.method === 'demo' ? '' : h.payment.ref || '')}</div>` : '<span class="muted">Not yet</span>'],
    ['Created', fmtTime(h.createdAt)],
  ].filter(Boolean);

  const simulate = !unpaid(h)
    ? ''
    : h.claim
    ? `<section class="panel" id="payment"><div class="notice ok"><b>${esc(h.claim.name)} says they paid ${money(h.amount, h.currency)}</b> (${fmtTime(h.claim.at)})${h.claim.ref ? `. Their reference: <b>${esc(h.claim.ref)}</b>` : ''}. Check that the money is in your account, then confirm: their files unlock right away.</div>
      <div class="row-btns"><form method="post" action="/deliveries/${esc(h.id)}/mark-paid"><button class="btn">Yes, I got it: unlock the files</button></form>
      <form method="post" action="/deliveries/${esc(h.id)}/claim/reject"><button class="btn btn-ghost">Not received yet</button></form></div></section>`
    : `<section class="panel" id="payment"><div class="panel-h"><h2>Got paid another way?</h2></div>
      <p class="quiet">If your client paid you outside Haldo (bank transfer, wallet, cash, anything), mark it as paid and their files unlock right away. Only do this once the money is in your account.</p>
      ${r.ok ? `<form method="post" action="/deliveries/${esc(h.id)}/mark-paid"><button class="btn btn-ghost">Mark as paid and unlock</button></form>` : '<p class="quiet">Finish the steps above first.</p>'}</section>`;

  const body = `
<div class="ph">
  <div><h1>${esc(h.project)}</h1><p class="ph-sub">${status(h)} <span class="sep">·</span> ${esc(R.label)} for ${esc(h.clientName)} <span class="sep">·</span> <span class="mono">${money(h.amount, h.currency)}</span></p></div>
</div>

<div class="detail">
  <div class="d-main">
    <section class="panel">
      <div class="panel-h"><h2>Client link</h2><span class="count">${unpaid(h) ? (r.ok ? 'ready to send' : 'opens now, payable once ready') : 'paid'}</span></div>
      <div class="copy"><input id="clientlink" readonly value="${esc(clientUrl)}" onclick="this.select()" aria-label="Client link">
        <button type="button" class="btn btn-ghost" data-copy="clientlink">${ICON.copy}<span>Copy</span></button>
        <a class="btn btn-ghost" href="${esc(clientUrl)}" target="_blank" rel="noopener" title="See exactly what your client sees">${ICON.ext}Open</a></div>
      <p class="quiet">Send this to ${esc(h.clientName)}. They review, approve by name and pay. Your files unlock for them the moment the payment clears.</p>
    </section>
    ${v.readyCard(h).replace('class="card readycard"', 'class="panel readycard"')}
    ${filesPanel}
    <section class="panel"><div class="panel-h"><h2>Client feedback</h2><span class="count">${(h.comments || []).length}</span></div>${v.commentList(h)}</section>
    <section class="panel"><div class="panel-h"><h2>Activity</h2></div>${v.logList((h.log || []).map((l) => ({ ...l, msg: forYou(l.msg) })))}</section>
  </div>
  <aside class="d-rail">
    <section class="panel">
      <div class="panel-h"><h2>Progress</h2></div>
      <ol class="vtrack">${steps
        .map(([label, at], i) => `<li class="${i <= doneIdx ? 'on' : ''} ${i === doneIdx ? 'cur' : ''}"><b>${label}</b>${at ? `<span>${fmtTime(at)}</span>` : i === 1 && at === false ? '<span>waiting on you</span>' : ''}</li>`)
        .join('')}</ol>
    </section>
    <section class="panel">
      <div class="panel-h"><h2>Details</h2></div>
      <dl class="kv">${facts.map(([k, val]) => `<dt>${esc(k)}</dt><dd>${val}</dd>`).join('')}</dl>
    </section>
    ${simulate}
    ${h.lockedNotes ? `<section class="panel"><div class="panel-h"><h2>Sealed notes</h2></div><p class="quiet">Encrypted. Your client sees them after paying.</p><pre class="notes">${esc(h.lockedNotes)}</pre></section>` : ''}
    ${
      unpaid(h)
        ? `<details class="panel danger">
      <summary>Delete delivery</summary>
      <form method="post" action="/deliveries/${esc(h.id)}/delete">
        <p class="quiet">The client link stops working and the uploaded files are deleted. This can't be undone.</p>
        <button class="btn btn-danger">Delete for good</button>
      </form>
    </details>`
        : `<p class="quiet small">Paid deliveries can't be deleted, so your client always keeps access to what they paid for.</p>`
    }
  </aside>
</div>`;
  return shell(ctx, {
    title: h.project,
    active: 'deliveries',
    crumbs: [{ label: 'Deliveries', href: '/deliveries' }, { label: h.project }],
    body,
  });
}

// ---------- clients ----------
function clients(ctx) {
  const map = new Map();
  for (const h of ctx.all) {
    const c = map.get(h.clientName) || { name: h.clientName, list: [] };
    c.list.push(h);
    map.set(h.clientName, c);
  }
  const rows = [...map.values()]
    .map((c) => {
      const cur = mainCurrency(c.list);
      const inCur = c.list.filter((h) => h.currency === cur);
      return {
        ...c,
        cur,
        billed: sum(inCur),
        paid: sum(inCur.filter((h) => paidAt(h))),
        owed: sum(inCur.filter(unpaid)),
        last: c.list.map((h) => h.createdAt).sort().at(-1),
      };
    })
    .sort((a, b) => b.owed - a.owed || b.last.localeCompare(a.last));
  const body = `
${pageHead('Clients', 'Everyone you have sent a delivery to, and what they still owe.')}
<section class="panel flush">
  ${
    rows.length
      ? `<div class="tablewrap"><table class="dt"><thead><tr><th>Client</th><th class="num">Deliveries</th><th class="num">Paid</th><th class="num">Outstanding</th><th class="num hide-sm">Last delivery</th></tr></thead><tbody>${rows
          .map(
            (c) => `<tr data-href="/deliveries?client=${encodeURIComponent(c.name)}"><td><a class="rowlink" href="/deliveries?client=${encodeURIComponent(c.name)}">${esc(c.name)}</a></td>
  <td class="num">${c.list.length}</td><td class="num ${c.paid ? 'pos' : 'muted'}">${money(c.paid, c.cur)}</td>
  <td class="num ${c.owed ? 'warn' : 'muted'}">${money(c.owed, c.cur)}</td><td class="num muted hide-sm">${ago(c.last)}</td></tr>`
          )
          .join('')}</tbody></table></div>`
      : `<div class="pad">${emptyState('No clients yet', 'Clients appear here once you create a delivery for them.')}</div>`
  }
</section>${rowLinkScript}`;
  return shell(ctx, { title: 'Clients', active: 'clients', crumbs: [{ label: 'Clients' }], body });
}

// ---------- payments ----------
function payments(ctx) {
  const all = ctx.all;
  const cur = mainCurrency(all);
  const paid = all.filter((h) => paidAt(h)).sort((a, b) => paidAt(b).localeCompare(paidAt(a)));
  const open = all.filter(unpaid);
  const row = (h, when) => `<tr data-href="/deliveries/${esc(h.id)}">
    <td class="num muted">${esc(new Date(when).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }))}</td>
    <td><a class="rowlink" href="/deliveries/${esc(h.id)}">${esc(h.project)}</a><div class="sub">${esc(h.clientName)}</div></td>
    <td class="hide-sm">${h.payment ? (h.payment.method === 'stripe' ? 'Stripe' : `<span class="muted">${methodName(h.payment.method)}</span>`) : status(h)}</td>
    <td class="hide-sm num muted">${h.payment && h.payment.method === 'stripe' ? (h.payment.fee ? money(h.payment.fee, h.currency) : 'Free') : '—'}</td>
    <td class="hide-sm mono small muted">${esc(h.payment?.ref && h.payment.method !== 'demo' ? h.payment.ref : '—')}</td>
    <td class="num ${h.payment ? 'pos' : ''}">${money(h.amount, h.currency)}</td></tr>`;
  const body = `
${pageHead('Payments', ctx.payout === 'demo' ? "Clients can't pay yet. Connect Stripe in Settings." : 'Money that came in through your client links.')}
<div class="kpis three">
  <div class="kpi"><span>Collected all time</span><b class="pos">${money(sum(paid.filter((h) => h.currency === cur)), cur)}</b><small>${paid.length} payment${paid.length === 1 ? '' : 's'}</small></div>
  <div class="kpi"><span>This month</span><b>${money(sum(paid.filter((h) => h.currency === cur && new Date(paidAt(h)).getMonth() === new Date().getMonth() && new Date(paidAt(h)).getFullYear() === new Date().getFullYear())), cur)}</b><small>${new Date().toLocaleDateString('en-US', { month: 'long' })}</small></div>
  <div class="kpi"><span>Still waiting</span><b>${money(sum(open.filter((h) => h.currency === cur)), cur)}</b><small><a href="/deliveries?status=waiting">${open.length} unpaid deliver${open.length === 1 ? 'y' : 'ies'} →</a></small></div>
</div>
<section class="panel flush">
  ${paid.length ? `<div class="tablewrap"><table class="dt"><thead><tr><th class="num">Date</th><th>Delivery</th><th class="hide-sm">Method</th><th class="hide-sm num">Haldo fee</th><th class="hide-sm">Stripe reference</th><th class="num">Amount</th></tr></thead><tbody>${paid.map((h) => row(h, paidAt(h))).join('')}</tbody></table></div>` : `<div class="pad">${emptyState('No payments yet', 'When a client pays through their link, the payment shows up here.')}</div>`}
</section>${rowLinkScript}`;
  return shell(ctx, { title: 'Payments', active: 'payments', crumbs: [{ label: 'Payments' }], body });
}

// ---------- early access ----------
function adminPage(ctx, a) {
  const t = a.totals;
  const kpi = (label, big, small) => `<div class="kpi"><span>${label}</span><b>${big}</b><small>${small}</small></div>`;
  const when = (x) => (x ? `<span title="${esc(fmtTime(x))}">${ago(x)}</span>` : '<span class="muted">—</span>');
  const vol = Object.entries(a.volume).map(([c, v]) => money(v, c)).join(' · ') || '$0';
  const STATUS = { awaiting_payment: 'Waiting', paid: 'Paid', handed_over: 'Paid' };
  const body = `
${pageHead('Admin', 'Only you see this page. Everyone using Haldo, newest first.')}
<div class="kpis">
  ${kpi('Freelancers', t.users, `+${t.new7} this week · +${t.new30} this month`)}
  ${kpi('Active this week', t.active7, 'made a delivery in the last 7 days')}
  ${kpi('Deliveries', t.deliveries, `+${t.deliveries7} this week · ${t.waiting} waiting for payment`)}
  ${kpi('Paid deliveries', t.paid, `${vol} paid to freelancers`)}
</div>
<div class="kpis">
  ${kpi('Email confirmed', `${t.verified} of ${t.users}`, 'signed up and confirmed their email')}
  ${kpi('Can get paid', `${t.withPayments} of ${t.users}`, 'added payment details or Stripe')}
  ${ctx.env.used ? kpi('Storage used', `${((ctx.env.used.b2 || 0) / 1024 ** 3).toFixed(2)} GB`, 'of 10 GB free on Backblaze B2') : ''}
  ${kpi('Early access list', ctx.waitlist.length, '<a href="/waitlist">open the list →</a>')}
</div>
<section class="panel flush">
  <div class="panel-h pad"><h2>Recent sign-ups</h2><span class="count">${a.people.length}</span></div>
  ${a.people.length ? `<div class="tablewrap"><table class="dt"><thead><tr><th>Freelancer</th><th class="num">Signed up</th><th class="hide-sm">Email</th><th class="hide-sm">Gets paid by</th><th class="num">Deliveries</th><th class="num hide-sm">Last delivery</th></tr></thead><tbody>${a.people
    .map((u) => `<tr><td>${esc(u.name || '—')}<div class="sub mono">${esc(u.email)}</div></td><td class="num muted">${when(u.createdAt)}</td>
      <td class="hide-sm">${u.verified ? '<span class="st st-ok">Confirmed</span>' : '<span class="st st-warn">Not confirmed</span>'}</td>
      <td class="hide-sm">${u.payments ? esc(u.payments) : '<span class="muted">Not set up</span>'}</td>
      <td class="num">${u.deliveries}${u.paid ? ` <span class="muted small">(${u.paid} paid)</span>` : ''}</td><td class="num muted hide-sm">${when(u.lastDelivery)}</td></tr>`)
    .join('')}</tbody></table></div>` : `<div class="pad">${emptyState('No sign-ups yet', 'New freelancers show up here the moment they sign up.')}</div>`}
</section>
<section class="panel flush">
  <div class="panel-h pad"><h2>Latest deliveries</h2><span class="count">${a.recent.length}</span></div>
  ${a.recent.length ? `<div class="tablewrap"><table class="dt"><thead><tr><th>Project</th><th class="hide-sm">Freelancer</th><th>Status</th><th class="num hide-sm">Files</th><th class="num">Amount</th><th class="num hide-sm">Created</th></tr></thead><tbody>${a.recent
    .map((h) => `<tr><td>${esc(h.project)}<div class="sub">for ${esc(h.client)}</div></td><td class="hide-sm">${esc(h.freelancer)}</td>
      <td>${esc(STATUS[h.status] || h.status)}${h.method === 'demo' || h.method === 'stripe-test' ? ' <span class="muted small">(test)</span>' : ''}</td>
      <td class="num hide-sm">${h.files}</td><td class="num">${money(h.amount, h.currency)}</td><td class="num muted hide-sm">${when(h.createdAt)}</td></tr>`)
    .join('')}</tbody></table></div>` : `<div class="pad">${emptyState('No deliveries yet', 'Deliveries from every freelancer show up here.')}</div>`}
</section>`;
  return shell(ctx, { title: 'Admin', active: 'admin', crumbs: [{ label: 'Admin' }], body });
}

function waitlistPage(ctx) {
  const wl = ctx.waitlist;
  const body = `
${pageHead('Early access', `People who signed up on ${esc(ctx.env.baseHost)}.`)}
<section class="panel flush">
  ${
    wl.length
      ? `<div class="tablewrap"><table class="dt"><thead><tr><th>Email</th><th class="num">Signed up</th></tr></thead><tbody>${wl
          .map((w) => `<tr><td class="mono">${esc(w.email)}</td><td class="num muted" title="${esc(fmtTime(w.at))}">${ago(w.at)}</td></tr>`)
          .join('')}</tbody></table></div>`
      : `<div class="pad">${emptyState('No signups yet', `The early-access form on ${esc(ctx.env.baseHost)} adds people here.`)}</div>`
  }
</section>`;
  return shell(ctx, { title: 'Early access', active: 'waitlist', crumbs: [{ label: 'Early access' }], body });
}

// ---------- settings ----------
function settings(ctx, { error = '', done = false, saved = false, storage = '' } = {}) {
  const e = ctx.env;
  const u = ctx.user;
  const row = (name, state, tone, text, right = '') =>
    `<div class="set"><div><b>${name}</b><p>${text}</p></div>${right || `<span class="st st-${tone}">${state}</span>`}</div>`;

  const countrySelect = `<select name="country" required aria-label="Country you live in"><option value="">Country you live in…</option>${ctx.countries
    .map((c) => `<option value="${c.code}">${esc(c.name)}</option>`)
    .join('')}</select>`;
  let payout;
  const stripeSteps = `<ol class="steps-mini">
      <li>Have a Stripe account. <a href="https://dashboard.stripe.com/register" target="_blank" rel="noopener">Sign up free</a> if you don't (Stripe works in <a href="https://stripe.com/global" target="_blank" rel="noopener">these countries</a>).</li>
      <li>In Stripe, open <a href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noopener">Developers → API keys</a> and click <b>Create restricted key</b>. Name it "Haldo".</li>
      <li>Set <b>Checkout Sessions</b> to <b>Write</b>. Leave everything else as None. Create the key and copy it (starts with <code>rk_live_</code>).</li>
      <li>Paste it below. To try Haldo first, use a test key (<code>rk_test_</code> or <code>sk_test_</code>) from Stripe's test mode.</li>
    </ol>`;
  const keyForm = (label) => `<form method="post" action="/payments/own" class="payout-form"><input name="key" required autocomplete="off" spellcheck="false" placeholder="rk_live_…" aria-label="Stripe restricted key"><button class="btn" type="submit">${label}</button></form>`;
  const os = u.ownStripe;
  const pm = u.payMethods || {};
  const manualBlock = `<div class="set set-col" id="manual"><div><b>How clients pay you</b><p>Write how your client can send you the money: bank account (IBAN), JazzCash or Easypaisa number, PayPal, Wise, Payoneer, anything you already use. Clients see this on their link, pay you directly, and tap "I've paid". You get an email, check your account, and confirm: their files unlock right away. Haldo never touches the money.</p></div>
      <form method="post" action="/payments/manual" class="manual-form">
        <textarea name="text" rows="5" maxlength="1000" placeholder="e.g.\nBank: Meezan Bank · Account title: Your Name · IBAN: PK00 MEZN 0000 0000 0000 0000\nJazzCash: 0300 0000000\nPayPal: you@example.com">${esc(pm.text || '')}</textarea>
        <input name="link" type="url" placeholder="Optional payment link, like https://paypal.me/yourname" value="${esc(pm.link || '')}">
        <button class="btn" type="submit">${pm.text ? 'Save changes' : 'Save'}</button>
      </form></div>`;
  if (ctx.own && !os)
    payout = `<div class="set set-col"><div><b>Connect your Stripe</b><p>Clients pay by card into <b>your own</b> Stripe account, and Stripe pays out to your bank. Haldo never holds your money. The moment a payment clears, Haldo unlocks the files for your client.</p>${stripeSteps}</div>${keyForm('Connect Stripe')}</div>`;
  else if (ctx.own)
    payout = `<div class="set set-col"><div><b>Stripe ${os.mode === 'live' ? 'connected' : 'connected (test mode)'}</b><p>Key ending <span class="mono">••••${esc(os.last4)}</span>. ${os.mode === 'live' ? "Clients pay into your Stripe account; payouts to your bank follow Stripe's usual schedule." : "Clients can only pay with Stripe's test card, so no real money moves and the files unlock for free. Paste a live key (<code>rk_live_</code>) before using Haldo with a real client."} <a href="https://dashboard.stripe.com/${os.mode === 'live' ? '' : 'test/'}payments" target="_blank" rel="noopener">Open Stripe ${ICON.ext}</a></p>${os.mode === 'live' ? '' : stripeSteps}</div>
      ${keyForm(os.mode === 'live' ? 'Replace key' : 'Connect live key')}
      <form method="post" action="/payments/own/disconnect"><button class="btn btn-ghost btn-sm" type="submit">Disconnect</button></form></div>`;
  else if (ctx.payout === 'demo')
    payout = row('Payouts', 'Not live yet', 'warn', "Haldo's payments aren't switched on yet. Clients can review your work but can't pay through Haldo, so don't use it for a real client payment yet.");
  else if (ctx.payout === 'none')
    payout = `<div class="set set-col"><div><b>Payouts</b><p>Clients pay by card on Stripe, and the money goes straight to your bank account. Haldo never holds it. Setup takes about 5 minutes: Stripe asks for your details and your bank account.</p></div>
      <form method="post" action="/payouts/connect" class="payout-form">${countrySelect}<button class="btn" type="submit">Set up payouts with Stripe</button></form></div>`;
  else if (ctx.payout === 'pending')
    payout = row('Payouts', '', '', `Stripe still needs a few details before you can get paid${u.stripe?.country ? ` (${esc(u.stripe.country)})` : ''}.`,
      `<form method="post" action="/payouts/connect"><button class="btn" type="submit">Finish setup</button></form>`);
  else
    payout = row('Payouts', '', '', `Clients' payments go to your Stripe account and on to your bank. Stripe usually pays out within a few days.`,
      `<form method="post" action="/payouts/dashboard"><button class="btn btn-ghost" type="submit">Open Stripe ${ICON.ext}</button></form>`);

  const body = `
${pageHead('Settings', 'Your account, how you get paid, and what Haldo costs.')}
${error ? `<div class="notice bad"><b>${ctx.own ? "Stripe didn't connect." : "Payout setup didn't finish."}</b> ${esc(error)}</div>` : ''}
${done && ctx.payout === 'ready' ? `<div class="notice ok"><b>${ctx.own ? 'Stripe connected.' : 'Payouts are on.'}</b> Clients can now pay you through your links.</div>` : ''}
${saved ? `<div class="notice ok"><b>Saved.</b> Clients now see how to pay you on their links.</div>` : ''}
${done && ctx.payout === 'test' ? `<div class="notice ok"><b>Stripe connected in test mode.</b> Open one of your client links and pay with card 4242 4242 4242 4242, any future date, any CVC.</div>` : ''}
<section class="panel">
  <h2 class="ph2">Account</h2>
  ${row(esc(u.name), '', '', esc(u.email), `<form method="post" action="/logout"><button class="btn btn-ghost" type="submit">Log out</button></form>`)}
  ${row('Help and support', '', '', 'Questions or a problem with a delivery: email <a href="mailto:hello@haldo.app">hello@haldo.app</a>. We reply within 2 business days.', `<a class="btn btn-ghost" href="mailto:hello@haldo.app">Email us</a>`)}
</section>
<section class="panel" id="payouts">
  <h2 class="ph2">Getting paid</h2>
  ${ctx.own ? manualBlock : ''}
  ${ctx.own ? `<p class="quiet small" style="margin:14px 0 6px">Optional: if you have a Stripe account, connect it too and clients can also pay by card with the files unlocking automatically.</p>` : ''}
  ${payout}
  ${ctx.own
    ? row('Haldo fee', 'Free (beta)', 'ok', "Haldo takes nothing while it's in beta. Stripe's own card fee comes out of your Stripe balance as usual.")
    : row('Haldo fee', ctx.freeLeft ? 'First delivery free' : '3%', ctx.freeLeft ? 'ok' : 'mute',
    `${ctx.freeLeft ? 'Your first paid delivery is free. After that, ' : ''}Haldo takes 3% of each payment, never more than $25, and nothing if the client doesn't pay. Stripe's card fee is separate.`)}
  ${row('Unpaid deliveries', `${ctx.unpaid.count} of ${ctx.unpaid.limit}`, ctx.unpaid.count >= ctx.unpaid.limit ? 'warn' : 'mute',
    `You can have up to ${ctx.unpaid.limit} deliveries waiting for payment at once.`)}
</section>
${
  ctx.isAdmin
    ? `<section class="panel" id="server">
  <h2 class="ph2">Server (only you see this)</h2>
  ${storage ? `<div class="notice ${storage === 'ok' ? 'ok' : 'bad'}">${storage === 'ok' ? '<b>Storage is ready.</b> Browsers can now upload to Backblaze B2.' : `<b>Storage setup failed.</b> ${esc(storage)}`}</div>` : ''}
  ${e.used ? row('Storage used', `${((e.used.b2 || 0) / 1024 ** 3).toFixed(2)} GB of 10 GB`, (e.used.b2 || 0) > 8 * 1024 ** 3 ? 'warn' : 'mute', `Backblaze B2 (free up to 10 GB): ${((e.used.b2 || 0) / 1024 ** 2).toFixed(0)} MB of original files across ${e.used.deliveries} deliveries, plus small watermarked preview copies. Old Supabase files: ${((e.used.supabase || 0) / 1024 ** 2).toFixed(0)} MB. Exact numbers: <a href="https://secure.backblaze.com/b2_buckets.htm" target="_blank" rel="noopener">Backblaze dashboard</a>.`) : ''}
  ${row('File storage', '', '', esc(e.storage || ''), e.b2 ? `<form method="post" action="/admin/storage-setup"><button class="btn btn-ghost" type="submit">Set up uploads</button></form>` : '<span class="st st-warn">Supabase</span>')}
  ${row('Stripe', e.stripe === 'live' ? 'Live' : e.stripe === 'test' ? 'Test mode' : 'Own accounts', e.stripe === 'live' ? 'ok' : 'mute',
    e.stripe === 'demo' ? 'No Haldo platform key, so each freelancer connects their own Stripe and is paid directly. Haldo takes no fee in this mode.' : e.webhook ? 'Checkout and the payment webhook are both set up.' : 'Checkout works. Add <code>STRIPE_WEBHOOK_SECRET</code> so payments still register if a client closes the tab early.')}
  ${row('GitHub transfers', e.github ? 'Connected' : 'Simulated', e.github ? 'ok' : 'warn',
    e.github ? 'Repos transfer for real when a client pays.' : 'Add <code>GITHUB_TOKEN</code> so repos transfer for real.')}
  ${row('Burned-in watermarks', e.ffmpeg ? 'On' : 'Overlay only', e.ffmpeg ? 'ok' : 'warn',
    e.ffmpeg ? 'Design and video previews get the watermark burned into the file.' : 'Install ffmpeg (or set <code>FFMPEG_PATH</code>). Until then previews are covered with an overlay only.')}
  ${row('Early access list', `${ctx.waitlist.length}`, 'mute', `People who signed up on ${esc(e.baseHost)}. <a href="/waitlist">Open the list →</a>`)}
</section>`
    : ''
}`;
  return shell(ctx, { title: 'Settings', active: 'settings', crumbs: [{ label: 'Settings' }], body });
}

// ---------- log in / sign up / email screens ----------
// mode: login | signup | forgot | reset | check (confirm your email) | done (a short message)
function authPage({ mode = 'login', values = {}, errors = {}, error = '', next = '', token = '', email = '', notice = '', title = '', text = '', google = false } = {}) {
  const field = (name, label, type, extra = '') => `<label>${label}
      <input name="${name}" type="${type}" value="${type === 'password' ? '' : esc(values[name] || '')}" ${errors[name] ? 'aria-invalid="true"' : ''} ${extra}>
      ${errors[name] ? `<span class="field-err">${esc(errors[name])}</span>` : ''}</label>`;
  const H = {
    login: ['Welcome back', 'Log in to your deliveries.'],
    signup: ['Create your account', 'Free to start. Your first paid delivery has no Haldo fee.'],
    forgot: ['Reset your password', "Enter your account's email and we'll send you a link to set a new password."],
    reset: ['Set a new password', 'Pick a new password for your Haldo account.'],
    check: ['Confirm your email', `We sent a link to <b>${esc(email)}</b>. Click it to open your dashboard. Check spam if you don't see it within a minute.`],
    done: [title, text],
  }[mode] || ['Haldo', ''];
  let body = '';
  const gbtn = google && (mode === 'login' || mode === 'signup')
    ? `<a class="btn btn-big btn-google" href="/auth/google${next ? `?next=${encodeURIComponent(next)}` : ''}"><svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.5z"/></svg>Continue with Google</a><div class="or"><span>or ${mode === 'login' ? 'log in' : 'sign up'} with email</span></div>`
    : '';
  if (mode === 'login' || mode === 'signup')
    body = `${gbtn}<form method="post" action="/${mode}" novalidate>
      ${mode === 'signup' ? field('name', 'Your name', 'text', 'autocomplete="name" required maxlength="80"') : ''}
      ${field('email', 'Email', 'email', 'autocomplete="email" required')}
      ${field('password', 'Password', 'password', `autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required ${mode === 'login' ? '' : 'minlength="10"'}`)}
      ${mode === 'signup' ? '<p class="hint-line">At least 10 characters.</p>' : '<p class="hint-line"><a href="/forgot">Forgot your password?</a></p>'}
      ${next ? `<input type="hidden" name="next" value="${esc(next)}">` : ''}
      <button class="btn btn-big" type="submit">${mode === 'login' ? 'Log in' : 'Create account'}</button>
    </form>`;
  else if (mode === 'forgot')
    body = `<form method="post" action="/forgot" novalidate>${field('email', 'Email', 'email', 'autocomplete="email" required')}<button class="btn btn-big" type="submit">Send reset link</button></form>`;
  else if (mode === 'reset')
    body = `<form method="post" action="/reset" novalidate><input type="hidden" name="token" value="${esc(token)}">
      ${field('password', 'New password', 'password', 'autocomplete="new-password" required minlength="10"')}<p class="hint-line">At least 10 characters.</p>
      <button class="btn btn-big" type="submit">Save new password</button></form>`;
  else if (mode === 'check')
    body = `<form method="post" action="/verify/resend"><button class="btn btn-big btn-ghost" type="submit">Send the email again</button></form>
      <form method="post" action="/logout" class="auth-alt"><button class="linkbtn" type="submit">Use a different account</button></form>`;
  const sw = {
    login: `New to Haldo? <a href="/signup">Create an account</a>`,
    signup: `Already have an account? <a href="/login">Log in</a>`,
    forgot: `Remembered it? <a href="/login">Log in</a>`,
    reset: `<a href="/login">Back to log in</a>`,
    done: `<a href="/login">Go to log in</a>`,
  }[mode] || '';
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="https://haldo.app/favicon.ico?v=1" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="https://haldo.app/favicon-32.png?v=1"><link rel="apple-touch-icon" href="https://haldo.app/apple-touch-icon.png?v=1">
<title>${esc(H[0])} · Haldo</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/static/style.css?v=6"><link rel="stylesheet" href="/static/dash.css?v=6">
</head><body class="authbody">
<main class="auth">
  <a class="auth-brand" href="https://haldo.app">${v.LOGO}<span>Haldo</span></a>
  <div class="auth-card">
    <h1>${esc(H[0])}</h1>
    <p class="muted">${H[1]}</p>
    ${notice ? `<p class="auth-ok" role="status">${esc(notice)}</p>` : ''}
    ${error ? `<p class="auth-err" role="alert">${esc(error)}</p>` : ''}
    ${body}
  </div>
  ${sw ? `<p class="auth-switch">${sw}</p>` : ''}
</main>
</body></html>`;
}

function notFound(ctx) {
  return shell(ctx, {
    title: 'Not found',
    active: '',
    crumbs: [{ label: 'Not found' }],
    body: `${pageHead('Page not found', 'That page or delivery does not exist. It may have been deleted.')}<a class="btn btn-ghost" href="/">Back to overview</a>`,
  });
}

module.exports = { overview, deliveries, newDelivery, detail, clients, payments, adminPage, waitlistPage, settings, notFound, authPage };
