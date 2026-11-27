// Watermarked preview proxy.
// Serves the freelancer's staging site through this server so that:
//  - the client never needs the raw staging URL,
//  - frame-blocking headers are stripped (so it can sit in our iframe),
//  - a watermark is injected into every HTML page until the client pays.
//
// The watermark is a deterrent, not DRM. The real leverage is that the client
// doesn't own the repo/hosting/domain until they pay.

const HOP_HEADERS = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'content-encoding', 'content-length',
  // headers that would stop the page loading inside our iframe
  'x-frame-options', 'content-security-policy', 'content-security-policy-report-only',
  'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy',
  'strict-transport-security', 'set-cookie',
]);

function watermark(label) {
  return `
<div id="__haldo_wm" aria-hidden="true" style="position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:hidden">
  <div style="position:absolute;inset:-50%;transform:rotate(-28deg);display:flex;flex-wrap:wrap;align-content:flex-start;gap:70px 90px;opacity:.13">
    ${Array.from({ length: 160 }, () => `<span style="font:700 26px system-ui,sans-serif;color:#000;text-shadow:0 0 1px #fff;white-space:nowrap">${label}</span>`).join('')}
  </div>
  <div style="position:absolute;left:0;right:0;bottom:0;padding:9px 12px;background:rgba(11,11,13,.9);color:#f2f1ec;font:500 12px ui-monospace,Consolas,monospace;text-align:center;letter-spacing:.02em">
    <span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#ff5c8a;margin-right:8px;vertical-align:1px"></span>Preview only · ownership transfers after payment
  </div>
</div>
<script>
// put the watermark back if someone deletes it in devtools
(function(){var h=document.getElementById('__haldo_wm').outerHTML;
setInterval(function(){if(!document.getElementById('__haldo_wm'))document.body.insertAdjacentHTML('beforeend',h)},800)})();
</script>`;
}

async function proxy(req, res, handoff, subPath) {
  let target;
  try {
    const base = new URL(handoff.stagingUrl);
    target = new URL(subPath || '/', base.origin);
    // keep the query string
    const q = req.url.indexOf('?');
    if (q !== -1) target.search = req.url.slice(q);
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain' });
    return res.end('Bad staging URL');
  }

  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: { 'user-agent': req.headers['user-agent'] || 'Haldo', accept: req.headers.accept || '*/*' },
      redirect: 'follow',
    });
  } catch (e) {
    res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<p style="font-family:sans-serif;padding:20px">Couldn't reach the staging site (${String(
      e.cause?.code || e.message
    ).replace(/</g, '&lt;')}).</p>`);
  }

  const headers = {};
  upstream.headers.forEach((v, k) => {
    if (!HOP_HEADERS.has(k)) headers[k] = v;
  });
  headers['cache-control'] = 'no-store';

  const type = upstream.headers.get('content-type') || '';
  const origin = new URL(handoff.stagingUrl).origin;
  const unpaid = handoff.status === 'awaiting_payment';

  if (type.includes('text/html')) {
    let html = await upstream.text();
    // make absolute links to the staging origin go through the proxy instead
    html = html.split(origin).join('');
    if (unpaid) {
      const wm = watermark('PREVIEW · UNPAID');
      html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, wm + '</body>') : html + wm;
    }
    res.writeHead(upstream.status, headers);
    return res.end(html);
  }

  if (type.includes('text/css') || type.includes('javascript')) {
    const text = (await upstream.text()).split(origin).join('');
    res.writeHead(upstream.status, headers);
    return res.end(text);
  }

  res.writeHead(upstream.status, headers);
  res.end(Buffer.from(await upstream.arrayBuffer()));
}

module.exports = { proxy };
