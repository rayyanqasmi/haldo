// HTML templates. Plain template strings, everything user-supplied goes through esc().
const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const money = (cents, currency) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: (currency || 'usd').toUpperCase() }).format(
    (cents || 0) / 100
  );

const STATUS = {
  awaiting_payment: ['awaiting payment', 'pill-wait'],
  paid: ['paid · handing over', 'pill-paid'],
  handed_over: ['handed over', 'pill-done'],
};
const pill = (s) => {
  const [label, cls] = STATUS[s] || [s, ''];
  return `<span class="pill ${cls}">${esc(label)}</span>`;
};

const LOGO = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="7.5" cy="12" r="4.5"/><path d="M12 12h10M18 12v4M21.5 12v3"/></svg>`;
const DL = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>`;
const LOCK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;

const fmtTime = (iso) => esc(String(iso || '').replace('T', ' ').slice(0, 16));
const kindOf = (h) => h.kind || 'website';
const bytes = (n) => {
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) (n /= 1024), i++;
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
};
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const enc = (s) => encodeURIComponent(s);

const { ROLES, roleOf, readiness, shownFiles, isMedia } = require('./roles');
const sourceOf = (h) => h.sourceUrl || h.figmaUrl || '';
const sourceLabel = (h) => roleOf(h).source?.label || (h.figmaUrl ? 'Figma file' : 'Source files link');

function commentList(h, { seekable = false } = {}) {
  const cs = h.comments || [];
  if (!cs.length) return '<p class="muted small">No feedback yet.</p>';
  return `<ul class="comments">${cs
    .map(
      (c) => `<li>
  <div class="c-h">${c.t != null ? (seekable ? `<button type="button" class="ts" data-seek="${c.t}" data-file="${esc(c.file)}">${clock(c.t)}</button>` : `<span class="ts">${clock(c.t)}</span>`) : ''}<b>${esc(c.name)}</b>${c.file ? `<span class="muted small">on ${esc(c.file)}</span>` : ''}<span class="muted small mono">${fmtTime(c.at)}</span></div>
  <p>${esc(c.text)}</p></li>`
    )
    .join('')}</ul>`;
}

function layout(title, body, { wide = false, nav = '' } = {}) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="https://haldo.app/favicon.ico?v=1" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="https://haldo.app/favicon-32.png?v=1"><link rel="apple-touch-icon" href="https://haldo.app/apple-touch-icon.png?v=1">
<title>${esc(title)} · Haldo</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/static/style.css?v=6">
</head><body>
<header class="top"><a class="brand" href="/">${LOGO}Haldo</a>${nav}</header>
<main class="${wide ? 'wide' : ''}">${body}</main>
<script>
document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){
  var i=document.getElementById(b.dataset.copy);i.select();
  (navigator.clipboard?navigator.clipboard.writeText(i.value):Promise.reject()).then(function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy'},1500)},function(){document.execCommand('copy')});
})});
</script>
</body></html>`;
}


// The "New delivery" form. Step 1 picks the role; the rest of the form follows it.
// `form` carries the submitted values and per-field errors when the server rejects a submission.
function newDeliveryForm(form = {}) {
  const V = form.values || {};
  const E = form.errors || {};
  const val = (k) => esc(V[k] ?? '');
  const err = (k) => (E[k] ? `<span class="ferr-msg" id="e-${k}">${esc(E[k])}</span>` : '');
  const inv = (k) => (E[k] ? `aria-invalid="true" aria-describedby="e-${k}"` : '');
  const role = ROLES[V.role] ? V.role : '';
  const R = ROLES[role];
  const n = Object.keys(E).length;
  // Only what the browser needs to reshape the form.
  const cfg = Object.fromEntries(
    Object.entries(ROLES).map(([k, r]) => [k, { kind: r.kind, project: r.project, staging: r.staging || null, finals: r.finals, notes: r.notes }])
  );

  return `<section class="card" id="new">
  <h2>New delivery</h2>
  ${n ? `<div class="formerr" role="alert"><b>${n === 1 ? 'One thing needs' : `${n} things need`} fixing before this can be created.</b> They're marked below.</div>` : ''}
  <form method="post" action="/deliveries/new" class="form" novalidate>
    <fieldset>
      <legend><span>1</span>What do you do?</legend>
      <div class="roles" role="radiogroup" aria-label="What do you do?">
        ${Object.entries(ROLES)
          .map(
            ([k, r]) => `<label class="kindopt"><input type="radio" name="role" value="${k}" ${k === role ? 'checked' : ''} required><b>${esc(r.label)}</b><span>${esc(r.blurb)}</span></label>`
          )
          .join('')}
      </div>
      ${err('role')}
      <p class="muted small pick-first" ${role ? 'hidden' : ''}>Pick one and the rest of the form adapts to what you deliver.</p>
    </fieldset>

    <div class="after-role" ${role ? '' : 'hidden'}>
    <fieldset>
      <legend><span>2</span>The project</legend>
      <div class="grid2">
        <label>Project name<input name="project" required maxlength="120" value="${val('project')}" placeholder="${esc(R?.project || 'Acme project')}" ${inv('project')}>${err('project')}</label>
        <label>Client name<input name="clientName" required maxlength="120" value="${val('clientName')}" placeholder="Acme Inc." ${inv('clientName')}>${err('clientName')}</label>
      </div>
      <div class="grid2">
        <label>Price<input name="price" type="number" min="1" max="1000000" step="0.01" required value="${val('price')}" placeholder="1500" ${inv('price')}>${err('price')}</label>
        <label>Currency<select name="currency">${['usd', 'eur', 'gbp', 'cad', 'aud', 'inr', 'pkr']
          .map((c) => `<option value="${c}" ${V.currency === c ? 'selected' : ''}>${c.toUpperCase()}</option>`)
          .join('')}</select></label>
      </div>
    </fieldset>

    <fieldset>
      <legend><span>3</span>What your client reviews, and what they get</legend>
      <label data-role="staging"><span class="lbl">${esc(R?.staging?.label || 'Staging URL')}</span> <span class="hint">${esc(R?.staging?.hint || '')}</span>
        <input name="stagingUrl" type="url" inputmode="url" value="${val('stagingUrl')}" placeholder="${esc(R?.staging?.placeholder || 'https://')}" ${inv('stagingUrl')}>${err('stagingUrl')}</label>
      <div class="how">
        <p><b class="fh-t">${esc(R?.finals.title || 'The files')}</b> <span class="fh">${esc(R?.finals.hint || '')}</span></p>
        <p class="muted small">You upload them on the next screen. Haldo keeps them locked: your client <span data-role="previews">sees the images and videos with a watermark burned in, so they know exactly what they're paying for, and </span>downloads everything the moment they pay. Once paid, the files can't be changed or deleted.</p>
      </div>
    </fieldset>

    <fieldset>
      <legend><span>4</span>Notes for after payment (optional)</legend>
      <label>Sealed notes <span class="hint">shown to your client only after they pay</span>
      <textarea name="lockedNotes" rows="3" placeholder="${esc(R?.notes || '')}" ${inv('lockedNotes')}>${val('lockedNotes')}</textarea>${err('lockedNotes')}</label>
      <p class="muted small">Encrypted on Haldo's servers.</p>
    </fieldset>

    <button class="btn" type="submit">Create delivery</button>
    <span class="muted small checking" hidden>Checking…</span>
    </div>
  </form>
</section>
<script>
(function(){
  var ROLES=${JSON.stringify(cfg).replace(/</g, '\\u003c')};
  var form=document.querySelector('form.form');if(!form)return;
  function show(sel,on){form.querySelectorAll(sel).forEach(function(el){el.hidden=!on;el.querySelectorAll('input,textarea').forEach(function(i){i.disabled=!on})})}
  function sync(){
    var k=(form.querySelector('input[name=role]:checked')||{}).value, r=ROLES[k];
    form.querySelector('.after-role').hidden=!r; form.querySelector('.pick-first').hidden=!!r;
    if(!r)return;
    show('[data-role=staging]',!!r.staging); show('[data-role=previews]',!r.staging);
    form.stagingUrl.required=!!r.staging;
    if(r.staging){var s=form.querySelector('[data-role=staging]');s.querySelector('.lbl').textContent=r.staging.label;s.querySelector('.hint').textContent=r.staging.hint;form.stagingUrl.placeholder=r.staging.placeholder}
    form.querySelector('.fh-t').textContent=r.finals.title;form.querySelector('.fh').textContent=r.finals.hint;
    form.project.placeholder=r.project;form.lockedNotes.placeholder=r.notes;
  }
  form.addEventListener('change',function(e){if(e.target.name==='role')sync()});
  form.addEventListener('submit',function(e){
    if(!form.checkValidity()){e.preventDefault();form.reportValidity();return}
    form.querySelector('button[type=submit]').disabled=true;form.querySelector('.checking').hidden=false;
  });
  var first=form.querySelector('[aria-invalid=true]');
  sync(); if(first){first.focus();}
})();
</script>`;
}

function logList(log) {
  if (!log?.length) return '<p class="muted">Nothing yet.</p>';
  return `<ul class="log">${log
    .map(
      (l) =>
        `<li class="log-${esc(l.level)}"><span class="t">${esc(l.at.replace('T', ' ').slice(5, 19))}</span><span>${esc(l.msg)}</span></li>`
    )
    .join('')}</ul>`;
}

// The four states from the landing page, as a progress track.
function track(h) {
  const n = h.status === 'awaiting_payment' ? 2 : h.status === 'paid' ? 3 : 4;
  const steps = ['created', 'preview', 'approved + paid', 'released'];
  return `<ol class="track">${steps
    .map((s, i) => `<li class="${i < n ? 'on' : ''} ${i === n - 1 ? 'cur' : ''}">${s}</li>`)
    .join('')}</ol>`;
}

const WM_CHIP = {
  processing: ['watermarking…', 'pill-paid'],
  ready: ['watermark burned in', 'pill-done'],
  overlay: ['overlay only', 'pill-wait'],
  failed: ['not shown to client', 'pill-bad'],
};
function wmChip(f) {
  const [label, cls] = WM_CHIP[f.wm?.status] || WM_CHIP.processing;
  return `<span class="pill ${cls}" ${f.wm?.error ? `title="${esc(f.wm.error)}"` : ''}>${label}</span>${f.wm?.error ? `<span class="ferr">${esc(f.wm.error)}</span>` : ''}`;
}

function fileRows(h, slot) {
  const list = (slot === 'preview' ? h.previews : h.finals) || [];
  const locked = h.status !== 'awaiting_payment';
  if (!list.length) return `<p class="muted small">No files yet.</p>`;
  return `<ul class="files">${list
    .map(
      (f) => `<li${f.wm?.error ? ' class="has-err"' : ''}><span class="ftype">${esc(f.kind)}</span><a href="/h/${esc(h.token)}/${slot === 'preview' ? 'media' : 'files'}/${enc(f.name)}" target="_blank">${esc(f.name)}</a>${isMedia(f) ? wmChip(f) : '<span class="pill">listed by name</span>'}<span class="muted small mono">${bytes(f.size)}</span>
  ${locked ? '' : `<form method="post" action="/deliveries/${esc(h.id)}/file/delete"><input type="hidden" name="slot" value="${slot}"><input type="hidden" name="name" value="${esc(f.name)}"><button class="x" aria-label="Remove ${esc(f.name)}">✕</button></form>`}</li>`
    )
    .join('')}</ul>`;
}

function uploader(h, slot, title, hint, accept, limit = '50 MB') {
  const head = title ? `<div class="row"><h3>${title}</h3><span class="hint">${hint}</span></div>` : '';
  if (h.status !== 'awaiting_payment')
    return `<div class="up"><p class="quiet">Locked: your client has paid, so these files can't be changed.</p>${fileRows(h, slot)}</div>`;
  return `<div class="up">
  ${head}
  ${fileRows(h, slot)}
  <label class="drop" data-slot="${slot}" data-id="${esc(h.id)}">
    <input type="file" multiple ${accept ? `accept="${accept}"` : ''}>
    <span>Drop files here or <u>browse</u> · up to ${esc(limit)} each</span>
    <span class="prog" aria-live="polite"></span>
  </label>
</div>`;
}

function readyCard(h) {
  if (h.status !== 'awaiting_payment') return '';
  const r = readiness(h);
  if (r.ok) return '';
  return `<section class="card readycard">
  <h2>Before you send the link</h2>
  <p class="muted small">Your client can open the link now, but can't pay until these are done.</p>
  <ul class="ready">${r.items
    .map((i) => `<li class="${i.ok ? 'ok' : 'todo'}"><span class="mk">${i.ok ? '✓' : '○'}</span>${esc(i.label)}${i.note ? ` <span class="muted small">${esc(i.note)}</span>` : ''}</li>`)
    .join('')}</ul>
</section>`;
}

// Design and video previews: one stage, a thumbnail strip, watermark on top while unpaid.
function mediaPreview(h, paid) {
  const list = paid ? [...(h.finals || []).filter(isMedia), ...(h.previews || [])] : shownFiles(h);
  if (!list.length)
    return `<div class="stage empty"><p>Your freelancer hasn't uploaded the work yet.</p><p class="muted small">Refresh this page in a bit.</p></div>`;
  // While unpaid the server only sends the burned-in copy (wm.status "ready").
  // "overlay" means ffmpeg isn't installed: the original is sent and covered with a CSS watermark instead.
  const st = (f) => (paid ? 'paid' : f.wm?.status || 'processing');
  const overlay = !paid && list.some((f) => st(f) === 'overlay');
  const preparing = !paid && list.some((f) => st(f) === 'processing');
  const src = (f) => `/h/${esc(h.token)}/media/${enc(f.name)}${f.wm?.file && !paid ? `?v=${enc(f.wm.status)}` : ''}`;
  const attrs = (f, i) => `data-i="${i}" data-name="${esc(f.name)}" ${i ? 'hidden' : ''}`;
  const item = (f, i) => {
    const s = st(f);
    if (s === 'processing')
      return `<div class="prep" ${attrs(f, i)}><span class="spin"></span><p>Preparing the watermarked preview of <b>${esc(f.name)}</b>…</p><p class="muted small">Videos take about a minute. This page refreshes by itself.</p></div>`;
    if (s === 'failed')
      return `<div class="prep" ${attrs(f, i)}><p>The preview of <b>${esc(f.name)}</b> isn't available yet.</p><p class="muted small">Your freelancer can see why on their dashboard.</p></div>`;
    const locked = s === 'overlay'; // CSS-only watermark: block the ways around it
    if (f.kind === 'video')
      return `<video ${attrs(f, i)} src="${src(f)}" controls playsinline preload="metadata" ${paid ? '' : `controlslist="${locked ? 'nodownload nofullscreen noremoteplayback' : 'nodownload'}"`} ${locked ? 'disablepictureinpicture disableremoteplayback' : ''}></video>`;
    if (f.kind === 'audio') return `<audio ${attrs(f, i)} src="${src(f)}" controls ${paid ? '' : 'controlslist="nodownload"'}></audio>`;
    return `<img ${attrs(f, i)} src="${src(f)}" alt="${esc(f.name)}" draggable="false">`;
  };
  const wm = overlay
    ? `<div class="wmk" aria-hidden="true">${'<span>PREVIEW · UNPAID</span>'.repeat(120)}</div><div class="wm-bar"><span class="lk"></span>Preview only · full files unlock after payment</div>`
    : '';
  return `${preparing ? '<script>setTimeout(function(){location.reload()},5000)</script>' : ''}<div class="stage ${paid ? 'paid' : ''}" oncontextmenu="return false">${list.map(item).join('')}${wm}</div>
  ${list.length > 1 ? `<div class="thumbs">${list.map((f, i) => `<button type="button" data-show="${i}" class="${i ? '' : 'on'}"><span class="ftype">${esc(f.kind)}</span>${esc(f.name)}</button>`).join('')}</div>` : ''}`;
}

function clientPage(h, { demoPayment, testPayment, manual, freelancer = '', error }) {
  const paid = h.status !== 'awaiting_payment';
  const kind = kindOf(h);
  const finals = h.finals || [];
  const shown = new Set(shownFiles(h).map((f) => f.name));

  // Exactly what the client gets, file by file, before they pay.
  const sealedList = `<ul class="sealed">
    ${finals
      .map(
        (f) => `<li>${LOCK}<span>${esc(f.name)} <span class="muted mono small">${bytes(f.size)}</span>
          <span class="seal-note">${shown.has(f.name) ? (f.kind === 'video' ? 'the video you can watch here' : 'the image you can see here') + ', without the watermark' : 'listed by name: this kind of file can’t be previewed'}</span></span></li>`
      )
      .join('')}
    ${h.lockedNotes ? `<li>${LOCK}<span>Notes from your freelancer</span></li>` : ''}
  </ul>`;

  const dlUrl = (f) => `/h/${esc(h.token)}/files/${enc(f.name)}`;
  const downloads = finals.length
    ? `${finals.length === 1 ? `<a class="btn btn-big dl-main" href="${dlUrl(finals[0])}">${DL}Download ${finals[0].kind === 'video' ? 'the video' : 'your file'} · ${bytes(finals[0].size)}</a>` : ''}
      <h3>Your files</h3><ul class="dl-list">${finals
        .map((f) => `<li><div class="dl-name"><span class="ftype">${esc(f.kind)}</span><span>${esc(f.name)}</span><span class="muted small mono">${bytes(f.size)}</span></div><a class="btn btn-sm" href="${dlUrl(f)}">${DL}Download</a></li>`)
        .join('')}</ul>`
    : '';

  const ready = readiness(h).ok;
  const payBox = paid
    ? `<div class="paidbox">
        <div class="paid-h"><span class="dot"></span>${['demo', 'stripe-test'].includes(h.payment?.method) ? 'Unlocked (test payment)' : 'Paid · thank you'}</div>
        <p>Everything is yours. Download your files here; this page keeps working, so you can come back for them.</p>
        ${downloads}
        ${h.lockedNotes ? `<h3>Notes from your freelancer</h3><pre class="notes">${esc(h.lockedNotes)}</pre>` : ''}
        <details class="what"><summary>What happened</summary>${logList(h.log.filter((l) => l.client))}</details>
      </div>`
    : !ready
    ? `<div class="notready">
        <b>Almost ready</b>
        <p class="muted small">Your freelancer is still adding files. You can look around; you'll be able to pay once everything is in. Refresh this page in a bit.</p>
        <div class="after"><div class="after-h">what you get after paying</div>${sealedList}</div>
      </div>`
    : manual?.text && demoPayment
    ? h.claim
      ? `<div class="paybox" id="pay">
        <b>Payment sent · waiting for ${esc(freelancer || 'your freelancer')} to confirm</b>
        <p class="muted small">You told ${esc(freelancer || 'your freelancer')} you paid ${money(h.amount, h.currency)}${h.claim.ref ? ` (reference: ${esc(h.claim.ref)})` : ''}. As soon as they see it in their account and confirm, your files unlock right here. Keep this link.</p>
        <div class="after"><div class="after-h">what you get after paying</div>${sealedList}</div>
      </div>`
      : `<form method="post" action="/h/${esc(h.token)}/claim" class="paybox" id="pay">
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        ${h.claimRejected ? `<p class="notice small">${esc(freelancer || 'Your freelancer')} hasn't received your payment yet. Check you sent it to the right account below, then tap "I've paid" again.</p>` : ''}
        <div class="payto"><div class="after-h">pay ${esc(freelancer || 'your freelancer')} ${money(h.amount, h.currency)}</div>
          <pre class="notes">${esc(manual.text)}</pre>
          ${manual.link ? `<a class="btn btn-ghost" href="${esc(manual.link)}" target="_blank" rel="noopener nofollow">Open payment link</a>` : ''}</div>
        <label>Your name<input name="name" required placeholder="Full name" autocomplete="name"></label>
        <label>Transaction ID or note <span class="muted">(optional)</span><input name="ref" maxlength="160" placeholder="e.g. bank reference, last 4 digits, wallet ID"></label>
        <label class="checkbox"><input type="checkbox" name="approve" value="yes" required>
          <span>I've reviewed the work, I approve it, and I've sent the payment.</span></label>
        <button class="btn btn-big">I've paid ${money(h.amount, h.currency)}</button>
        <p class="muted small center">You pay ${esc(freelancer || 'your freelancer')} directly; Haldo never touches the money. They confirm it arrived, and the files below unlock.</p>
        <div class="after"><div class="after-h">what you get after paying</div>${sealedList}</div>
      </form>`
    : demoPayment
    ? `<div class="notready">
        <b>Payment isn't set up yet</b>
        <p class="muted small">Your freelancer hasn't connected payments yet, so this link can't take a payment. Review the work and leave notes; your freelancer will tell you when you can pay.</p>
        <div class="after"><div class="after-h">what you get after paying</div>${sealedList}</div>
      </div>`
    : `<form method="post" action="/h/${esc(h.token)}/pay" class="paybox">
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        ${testPayment ? `<p class="notice small">Test mode: no real money. Pay with card 4242 4242 4242 4242, any future date, any CVC.</p>` : ''}
        <label>Your name<input name="name" required placeholder="Full name" autocomplete="name"></label>
        <label class="checkbox"><input type="checkbox" name="approve" value="yes" required>
          <span>I've reviewed the work and approve it.</span></label>
        <button class="btn btn-big">Approve &amp; pay ${money(h.amount, h.currency)}</button>
        <p class="muted small center">Secure checkout by Stripe. The money goes straight to your freelancer, and the files below unlock the moment it clears.</p>
        <div class="after">
          <div class="after-h">what you get after paying</div>
          ${sealedList}
        </div>
      </form>`;

  const bar = {
    website: paid ? 'Live preview · watermark removed' : 'Watermarked preview · click around, this is the real site',
    design: paid ? 'Full resolution · watermark removed' : 'Watermarked copies of the actual files · leave notes below before you approve',
    video: paid ? 'Full quality · watermark removed' : 'Watermarked copy of the actual video · pause anywhere and leave a timestamped note',
  }[kind];

  const feedback =
    kind === 'website'
      ? ''
      : `<section class="feedback" id="feedback">
    <div class="row"><h2>Feedback</h2><span class="muted small">${kind === 'video' ? 'notes are pinned to the current time' : 'notes are pinned to the file you are viewing'}</span></div>
    ${commentList(h, { seekable: true })}
    ${
      paid
        ? ''
        : `<form method="post" action="/h/${esc(h.token)}/comment" class="cform">
      <input type="hidden" name="t"><input type="hidden" name="file" value="${esc(shownFiles(h)[0]?.name || '')}">
      <div class="cform-row"><input name="name" placeholder="Your name" aria-label="Your name" autocomplete="name">
      <span class="at" aria-live="polite">${kind === 'video' ? 'at 0:00' : ''}</span></div>
      <textarea name="text" rows="2" required placeholder="${kind === 'video' ? 'e.g. trim the pause before the logo sting' : 'e.g. try the wordmark a little heavier'}" aria-label="Your note"></textarea>
      <button class="btn btn-ghost">Add note</button>
    </form>`
    }
  </section>`;

  const previewPane =
    kind === 'website'
      ? `<iframe src="/p/${esc(h.token)}/" title="Project preview"></iframe>`
      : `<div class="media">${mediaPreview(h, paid)}${feedback}</div>
<script>
(function(){
  var stage=document.querySelector('.stage');if(!stage)return;
  var items=[].slice.call(stage.querySelectorAll('[data-i]')),cur=items[0];
  var form=document.querySelector('.cform'),at=form&&form.querySelector('.at');
  var fmt=function(t){t=Math.floor(t||0);return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')};
  function show(i){items.forEach(function(el,j){el.hidden=j!==i;if(j!==i&&el.pause)el.pause()});cur=items[i];
    document.querySelectorAll('[data-show]').forEach(function(b){b.classList.toggle('on',+b.dataset.show===i)});
    if(form){form.file.value=cur.dataset.name;tick()}}
  function tick(){if(!at)return;at.textContent=cur.currentTime!=null&&cur.duration?'at '+fmt(cur.currentTime)+' in '+cur.dataset.name:'on '+cur.dataset.name}
  items.forEach(function(el){el.addEventListener('timeupdate',function(){if(el===cur)tick()})});
  // Browser-recorded previews have no stored length; seek far ahead once so the player finds it.
  items.forEach(function(el){if(el.tagName!=='VIDEO')return;el.addEventListener('loadedmetadata',function fix(){
    if(el.duration!==Infinity&&!isNaN(el.duration))return;var t=el.currentTime;
    el.addEventListener('durationchange',function back(){if(el.duration===Infinity)return;el.removeEventListener('durationchange',back);el.currentTime=t||0},{});
    el.currentTime=1e101})});
  document.addEventListener('click',function(e){
    var b=e.target.closest('[data-show]');if(b)show(+b.dataset.show);
    var s=e.target.closest('[data-seek]');if(s){var i=items.findIndex(function(el){return el.dataset.name===s.dataset.file});
      if(i>-1)show(i);if(cur.currentTime!=null){cur.currentTime=+s.dataset.seek;cur.pause&&cur.pause();stage.scrollIntoView({block:'nearest'})}}
  });
  if(form)form.addEventListener('submit',function(){form.t.value=cur.duration?cur.currentTime:''});
  tick();
})();
</script>`;

  return layout(
    h.project,
    `
<div class="client">
  <aside>
    <p class="eyebrow">delivery from your freelancer</p>
    <h1>${esc(h.project)}</h1>
    <p class="muted">For <strong>${esc(h.clientName)}</strong></p>
    ${paid ? '' : `<div class="price">${money(h.amount, h.currency)}</div>`}
    ${payBox}
  </aside>
  <div class="preview">
    <div class="preview-bar"><span class="lk ${paid ? 'open' : ''}"></span>${bar}</div>
    ${previewPane}
  </div>
</div>`,
    { wide: true }
  );
}

function message(title, text) {
  return layout(title, `<section class="card"><h1>${esc(title)}</h1><p class="muted">${esc(text)}</p><p><a href="/">← Back to Haldo</a></p></section>`);
}

module.exports = { esc, money, pill, fmtTime, bytes, layout, LOGO, newDeliveryForm, fileRows, uploader, commentList, logList, track, readyCard, sourceOf, sourceLabel, clientPage, message };
