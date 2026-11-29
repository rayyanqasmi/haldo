// Watermarked preview of the freelancer's staging site (port of lib/proxy.js to Workers).
// The client never gets the raw staging URL; frame-blocking headers are stripped; every HTML page
// gets a watermark until the client pays.
const DROP = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  'content-encoding', 'content-length', 'x-frame-options', 'content-security-policy', 'content-security-policy-report-only',
  'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'strict-transport-security', 'set-cookie',
]);

const watermark = (label) => `
<div id="__haldo_wm" aria-hidden="true" style="position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:hidden">
  <div style="position:absolute;inset:-50%;transform:rotate(-28deg);display:flex;flex-wrap:wrap;align-content:flex-start;gap:70px 90px;opacity:.13">
    ${Array.from({ length: 160 }, () => `<span style="font:700 26px system-ui,sans-serif;color:#000;text-shadow:0 0 1px #fff;white-space:nowrap">${label}</span>`).join('')}
  </div>
  <div style="position:absolute;left:0;right:0;bottom:0;padding:9px 12px;background:rgba(11,11,13,.9);color:#f2f1ec;font:500 12px ui-monospace,Consolas,monospace;text-align:center;letter-spacing:.02em">
    <span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#ff5c8a;margin-right:8px;vertical-align:1px"></span>Preview only · ownership transfers after payment
  </div>
</div>
<script>
(function(){var h=document.getElementById('__haldo_wm').outerHTML;
setInterval(function(){if(!document.getElementById('__haldo_wm'))document.body.insertAdjacentHTML('beforeend',h)},800)})();
</script>`;

export async function proxy(req, handoff, subPath, search) {
  let target, origin;
  try {
    origin = new URL(handoff.stagingUrl).origin;
    target = new URL(subPath || '/', origin);
    target.search = search || '';
  } catch {
    return new Response('Bad staging URL', { status: 400 });
  }
  let up;
  try {
    up = await fetch(target, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: { 'user-agent': req.headers.get('user-agent') || 'Haldo', accept: req.headers.get('accept') || '*/*' },
      redirect: 'follow',
    });
  } catch (e) {
    return new Response(`<p style="font-family:sans-serif;padding:20px">Couldn't reach the staging site.</p>`, { status: 502, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  const headers = new Headers();
  up.headers.forEach((v, k) => !DROP.has(k) && headers.set(k, v));
  headers.set('cache-control', 'no-store');
  const type = up.headers.get('content-type') || '';
  if (type.includes('text/html')) {
    let html = (await up.text()).split(origin).join('');
    if (handoff.status === 'awaiting_payment') {
      const wm = watermark('PREVIEW · UNPAID');
      html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, wm + '</body>') : html + wm;
    }
    return new Response(html, { status: up.status, headers });
  }
  if (type.includes('text/css') || type.includes('javascript'))
    return new Response((await up.text()).split(origin).join(''), { status: up.status, headers });
  return new Response(up.body, { status: up.status, headers });
}
