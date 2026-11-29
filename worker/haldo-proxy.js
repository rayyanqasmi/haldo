// Cloudflare Worker in front of the Haldo server (a private Hugging Face Space).
// dashboard.haldo.app and pay.haldo.app -> ORIGIN, with the visitor's host passed along.
// Also pings the Space every 30 minutes so it never goes to sleep.
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const target = new URL(url.pathname + url.search, env.ORIGIN);
    const headers = new Headers(req.headers);
    headers.delete('host');
    headers.set('x-forwarded-host', url.host);
    headers.set('x-forwarded-proto', 'https');
    headers.set('x-forwarded-for', req.headers.get('cf-connecting-ip') || '');
    // The Space is private: only requests carrying this token get through.
    headers.set('authorization', `Bearer ${env.HF_TOKEN}`);
    const res = await fetch(target, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : req.body,
      redirect: 'manual',
    });
    // Never leak the Space's own address in a redirect.
    const loc = res.headers.get('location');
    if (loc && loc.startsWith(env.ORIGIN)) {
      const out = new Response(res.body, res);
      out.headers.set('location', loc.replace(env.ORIGIN, `https://${url.host}`));
      return out;
    }
    return res;
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(fetch(`${env.ORIGIN}/healthz`, { headers: { authorization: `Bearer ${env.HF_TOKEN}` } }));
  },
};
