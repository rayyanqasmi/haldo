// One-time: allow Haldo's pages to upload to and read from the B2 bucket (CORS).
// Run:  node tools/b2-cors.js   and paste a B2 key that can change bucket settings when asked.
// The key is only used for this one call and is never saved.
const readline = require('readline');

const BUCKET = 'haldo-app-files';
const ORIGINS = ['https://dashboard.haldo.app', 'https://pay.haldo.app'];

function ask(q, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => rl.output.write(s.startsWith(q) ? s : '*');
    rl.question(q, (a) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(a.trim());
    });
  });
}

(async () => {
  const keyId = await ask('B2 keyID: ');
  const appKey = await ask('B2 applicationKey (hidden): ', true);
  const auth = await fetch('https://api.backblazeb2.com/b2api/v3/b2_authorize_account', {
    headers: { authorization: 'Basic ' + Buffer.from(`${keyId}:${appKey}`).toString('base64') },
  });
  if (!auth.ok) throw new Error(`Backblaze login failed (${auth.status}): check the keyID and key`);
  const a = await auth.json();
  const apiUrl = a.apiInfo.storageApi.apiUrl;
  const h = { authorization: a.authorizationToken };
  const list = await (await fetch(`${apiUrl}/b2api/v3/b2_list_buckets`, { method: 'POST', headers: h, body: JSON.stringify({ accountId: a.accountId, bucketName: BUCKET }) })).json();
  const bucketId = list.buckets?.[0]?.bucketId;
  if (!bucketId) throw new Error(`Bucket ${BUCKET} not found with this key`);
  const r = await fetch(`${apiUrl}/b2api/v3/b2_update_bucket`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({
      accountId: a.accountId,
      bucketId,
      corsRules: [
        {
          corsRuleName: 'haldoApp',
          allowedOrigins: ORIGINS,
          allowedOperations: ['s3_put', 's3_get', 's3_head'],
          allowedHeaders: ['content-type', 'x-upsert', 'range'],
          exposeHeaders: ['etag', 'content-length', 'content-range'],
          maxAgeSeconds: 3600,
        },
      ],
    }),
  });
  if (!r.ok) throw new Error(`Backblaze said ${r.status}: ${(await r.text()).slice(0, 300)}`);
  console.log(`Done: ${ORIGINS.join(' and ')} can now upload to ${BUCKET}.`);
})().catch((e) => {
  console.error('Failed:', e.message);
  process.exit(1);
});
