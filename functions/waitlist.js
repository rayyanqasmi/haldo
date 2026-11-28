// Cloudflare Pages Function: POST /waitlist on haldo.app.
// Saves early-access emails in the WAITLIST KV store (see wrangler.toml). One key per email, so repeats don't duplicate.
// List them:  npx wrangler kv key list --binding WAITLIST --remote
export async function onRequestPost({ request, env }) {
  let email = '', company = '';
  try {
    const type = request.headers.get('content-type') || '';
    const body = type.includes('json') ? await request.json() : Object.fromEntries(await request.formData());
    email = String(body.email || '').trim().toLowerCase();
    company = String(body.company || '');
  } catch { return json({ error: 'Bad request' }, 400); }
  if (company) return json({ ok: true }); // honeypot: bots fill hidden fields
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: 'Enter a valid email address.' }, 400);
  const key = `email:${email}`;
  if (!(await env.WAITLIST.get(key))) {
    await env.WAITLIST.put(key, JSON.stringify({ email, at: new Date().toISOString(), country: request.cf?.country || null }));
  }
  return json({ ok: true });
}
export const onRequest = () => json({ error: 'Use POST' }, 405);
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
