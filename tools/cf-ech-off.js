// One-time: turn off Encrypted ClientHello (ECH) for haldo.app on Cloudflare.
// Some internet providers reset connections that use ECH, so the dashboard won't open in Chrome.
// Cloudflare only exposes this switch through its API.
// Run:  node tools/cf-ech-off.js   and paste a Cloudflare API token with "Zone Settings: Edit" for haldo.app.
// The token is only used for these calls and is never saved.
const readline = require('readline');

function ask(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => rl.output.write(s.startsWith(q) ? s : '*');
    rl.question(q, (a) => {
      rl.close();
      process.stdout.write('\n');
      resolve(a.trim());
    });
  });
}

(async () => {
  const token = await ask('Cloudflare API token (hidden): ');
  const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const z = await (await fetch('https://api.cloudflare.com/client/v4/zones?name=haldo.app', { headers: H })).json();
  if (!z.success || !z.result?.length) throw new Error('Could not find haldo.app with this token: ' + JSON.stringify(z.errors || []));
  const id = z.result[0].id;
  const before = await (await fetch(`https://api.cloudflare.com/client/v4/zones/${id}/settings/ech`, { headers: H })).json();
  console.log('ECH was:', before.result?.value ?? JSON.stringify(before.errors));
  const r = await (await fetch(`https://api.cloudflare.com/client/v4/zones/${id}/settings/ech`, { method: 'PATCH', headers: H, body: JSON.stringify({ value: 'off' }) })).json();
  if (!r.success) throw new Error('Cloudflare said: ' + JSON.stringify(r.errors));
  console.log('Done: ECH is now', r.result.value, 'for haldo.app. Give it about 5 minutes, then reopen the dashboard.');
})().catch((e) => {
  console.error('Failed:', e.message);
  process.exit(1);
});
