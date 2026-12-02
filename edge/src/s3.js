// File storage on any S3-compatible service (used for Backblaze B2: 10 GB free, no card, files up to 5 GB).
// The browser uploads straight to storage with a short-lived signed URL; downloads get a 2-minute signed link
// after Haldo's permission check. Same interface as makeStorage() in storage.js.
import { storageName, safeName } from './storage.js';

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
// AWS "UriEncode": everything except A-Z a-z 0-9 - _ . ~ is percent-encoded.
const uriEncode = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// Query-string signed URL (AWS Signature Version 4), valid for `expires` seconds.
export async function presign({ method, endpoint, region, path, query = {}, keyId, secret, expires = 900, now = new Date() }) {
  const host = new URL(endpoint).host;
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${region}/s3/aws4_request`;
  const q = {
    ...query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${keyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
  };
  const qs = Object.keys(q).sort().map((k) => `${uriEncode(k)}=${uriEncode(q[k])}`).join('&');
  const canonicalPath = path.split('/').map(uriEncode).join('/');
  const canonical = [method, canonicalPath, qs, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256(canonical)].join('\n');
  let k = await hmac('AWS4' + secret, day);
  k = await hmac(k, region);
  k = await hmac(k, 's3');
  k = await hmac(k, 'aws4_request');
  const sig = hex(await hmac(k, toSign));
  return `${new URL(endpoint).origin}${canonicalPath}?${qs}&X-Amz-Signature=${sig}`;
}

export const MAX_B2_BYTES = 2 * 1024 ** 3; // 2 GB per file (one upload request can be up to 5 GB)

export function makeS3Storage(env) {
  const endpoint = String(env.B2_ENDPOINT || '').replace(/\/$/, ''); // e.g. https://s3.us-east-005.backblazeb2.com
  const bucket = env.B2_BUCKET || '';
  const keyId = env.B2_KEY_ID || '';
  const secret = env.B2_APP_KEY || '';
  const region = env.B2_REGION || (endpoint.match(/s3\.([a-z0-9-]+)\.backblazeb2\.com/) || [])[1] || 'us-east-1';
  const enabled = Boolean(endpoint && bucket && keyId && secret);
  const sign = (method, key, query, expires) => presign({ method, endpoint, region, path: `/${bucket}${key ? '/' + key : ''}`, query, keyId, secret, expires });
  const keyOf = (id, slot, name) => `${id}/${slot}/${storageName(safeName(name))}`;

  return {
    enabled,
    kind: 'b2',
    maxBytes: Number(env.MAX_FILE_MB || 0) * 1024 ** 2 || MAX_B2_BYTES,
    keyOf,
    uploadUrl: (key) => sign('PUT', key, {}, 3600),
    async downloadUrl(key, downloadName) {
      const query = downloadName ? { 'response-content-disposition': `attachment; filename*=UTF-8''${uriEncode(downloadName)}` } : {};
      return sign('GET', key, query, 120);
    },
    // Size and first bytes of an uploaded object, or null if it isn't there.
    async inspect(key, n = 32) {
      const r = await fetch(await sign('GET', key, {}, 60), { headers: { range: `bytes=0-${n - 1}` } });
      if (r.status !== 200 && r.status !== 206) return null;
      const total = Number((r.headers.get('content-range') || '').split('/')[1] || r.headers.get('content-length') || 0);
      return { size: total, bytes: new Uint8Array(await r.arrayBuffer()).slice(0, n) };
    },
    async remove(keys) {
      await Promise.all(keys.map(async (k) => fetch(await sign('DELETE', k, {}, 60), { method: 'DELETE' })));
    },
    async removeDelivery(id) {
      const r = await fetch(await sign('GET', '', { 'list-type': '2', prefix: `${id}/` }, 60));
      if (!r.ok) return;
      const xml = await r.text();
      const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
      await this.remove(keys);
    },
  };
}

// One-time setup: allow the browser (Haldo's own pages only) to upload to and read from the bucket.
// Uses Backblaze's native API, because B2's S3 API doesn't take CORS rules.
export async function setupB2Cors(env, origins) {
  const auth = await fetch('https://api.backblazeb2.com/b2api/v3/b2_authorize_account', {
    headers: { authorization: 'Basic ' + btoa(`${env.B2_KEY_ID}:${env.B2_APP_KEY}`) },
  });
  if (!auth.ok) throw new Error(`Backblaze login failed (${auth.status})`);
  const a = await auth.json();
  const api = a.apiInfo?.storageApi || {};
  const apiUrl = api.apiUrl;
  const accountId = a.accountId;
  let bucketId = api.bucketId;
  if (!bucketId) {
    const l = await fetch(`${apiUrl}/b2api/v3/b2_list_buckets`, { method: 'POST', headers: { authorization: a.authorizationToken }, body: JSON.stringify({ accountId, bucketName: env.B2_BUCKET }) });
    bucketId = (await l.json()).buckets?.[0]?.bucketId;
  }
  if (!bucketId) throw new Error(`Bucket ${env.B2_BUCKET} not found`);
  const corsRules = [
    {
      corsRuleName: 'haldoApp',
      allowedOrigins: origins,
      allowedOperations: ['s3_put', 's3_get', 's3_head'],
      allowedHeaders: ['content-type', 'x-upsert', 'range'],
      exposeHeaders: ['etag', 'content-length', 'content-range'],
      maxAgeSeconds: 3600,
    },
  ];
  const u = await fetch(`${apiUrl}/b2api/v3/b2_update_bucket`, { method: 'POST', headers: { authorization: a.authorizationToken }, body: JSON.stringify({ accountId, bucketId, corsRules }) });
  if (!u.ok) throw new Error(`Backblaze said ${u.status}: ${(await u.text()).slice(0, 200)}`);
  return true;
}
