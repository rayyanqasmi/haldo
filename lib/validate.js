// Checks that what a freelancer types into the "New delivery" form is real:
// links that actually load, a GitHub repo and account that exist, sane names and prices.
// Returns { values, errors } where errors is { field: 'message' }.
const { ROLES } = require('./roles');

const CURRENCIES = new Set(['usd', 'eur', 'gbp', 'cad', 'aud', 'inr', 'pkr']);
const PROD = () => process.env.NODE_ENV === 'production';

function text(v, { min = 2, max = 120 } = {}) {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  if (s.length < min) return [s, `Enter at least ${min} characters.`];
  if (s.length > max) return [s, `Keep it under ${max} characters.`];
  if (!/[\p{L}\p{N}]/u.test(s)) return [s, 'Use letters or numbers, not just symbols.'];
  return [s, null];
}

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[?::1\]?$)/i;
const hostIs = (host, list) => list.some((d) => host === d || host.endsWith('.' + d));

// Loads the URL and says why it isn't usable, or null when it is.
async function reachable(href, { allowAuth = false } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(href, { redirect: 'follow', signal: ctrl.signal, headers: { 'user-agent': 'Mozilla/5.0 (Haldo link check)' } });
    res.body?.cancel().catch(() => {});
    if (res.status < 400) return null;
    if ((res.status === 401 || res.status === 403) && allowAuth) return null;
    if (res.status === 401 || res.status === 403)
      return `This page is password-protected (HTTP ${res.status}). Turn the protection off for the preview, or share a public preview link.`;
    if (res.status === 404 || res.status === 410) return `Nothing is at this link (HTTP ${res.status}). Check that you copied the whole URL.`;
    return `The site answered with an error (HTTP ${res.status}). Make sure it's up, then try again.`;
  } catch (e) {
    if (e.name === 'AbortError') return 'The site took longer than 8 seconds to answer. Make sure it is up, then try again.';
    const code = e.cause?.code || '';
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return "That domain doesn't exist. Check the spelling.";
    if (code === 'ECONNREFUSED') return 'Nothing is running at that address. Start the site, then try again.';
    return `Couldn't open the link (${code || e.message}).`;
  } finally {
    clearTimeout(timer);
  }
}

async function checkUrl(raw, { required = false, match = null, figma = false, allowAuth = false } = {}) {
  const s = String(raw || '').trim();
  if (!s) return [s, required ? 'This link is required.' : null];
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s);
  } catch {
    return [s, "That isn't a link. Paste the full address, starting with https://"];
  }
  if (!/^https?:$/.test(u.protocol)) return [s, 'Use an http:// or https:// link.'];
  if (!u.hostname.includes('.') && u.hostname !== 'localhost') return [s, "That isn't a real web address."];
  if (PROD() && PRIVATE_HOST.test(u.hostname)) return [s, "Your client can't open a localhost or private-network address. Use the public staging URL."];
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (match && !hostIs(host, match)) return [u.href, `Use a link from ${match.slice(0, 5).join(', ')}${match.length > 5 ? '…' : ''}.`];
  if (figma && !/^\/(file|design|proto|board|slides|deck)\/[A-Za-z0-9]{10,}/.test(u.pathname))
    return [u.href, 'That isn\'t a Figma file link. In Figma, use Share → Copy link.'];
  const why = await reachable(u.href, { allowAuth });
  return [u.href, why];
}

async function github(path) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'haldo-app', 'x-github-api-version': '2022-11-28' };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch('https://api.github.com' + path, { headers, signal: ctrl.signal });
    return { status: res.status, body: res.ok ? await res.json() : null };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

async function checkGithub(rawRepo, rawOwner) {
  const errors = {};
  const repo = String(rawRepo || '').trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const owner = String(rawOwner || '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\/+$/, '');
  if (!repo && !owner) return { repo, owner, errors };
  if (!repo) errors.githubRepo = 'Add the repo to transfer, or clear the client account.';
  else if (!/^[A-Za-z0-9-]{1,39}\/[\w.-]{1,100}$/.test(repo)) errors.githubRepo = 'Use the form owner/repo, e.g. maya-dev/acme-site.';
  if (!owner) errors.githubNewOwner = "Add the client's GitHub account so the repo has somewhere to go.";
  else if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) errors.githubNewOwner = "That isn't a valid GitHub username.";
  if (Object.keys(errors).length) return { repo, owner, errors };
  if (owner.toLowerCase() === repo.split('/')[0].toLowerCase()) {
    errors.githubNewOwner = "That's the account that already owns the repo. Use your client's account.";
    return { repo, owner, errors };
  }

  const [r, o] = await Promise.all([github(`/repos/${repo}`), github(`/users/${owner}`)]);
  if (r.status === 0 || o.status === 0) {
    errors.githubRepo = "Couldn't reach GitHub to check this. Try again in a minute.";
    return { repo, owner, errors };
  }
  if (o.status === 404) errors.githubNewOwner = `There's no GitHub account called "${owner}".`;
  if (r.status === 200) {
    if (process.env.GITHUB_TOKEN && r.body?.permissions && !r.body.permissions.admin)
      errors.githubRepo = "Your GitHub token can see this repo but isn't an admin on it, so it can't transfer it.";
  } else if (r.status === 404) {
    if (process.env.GITHUB_TOKEN) errors.githubRepo = `Repo "${repo}" doesn't exist, or your GitHub token can't see it.`;
    else {
      // Without a token, private repos look like 404s. At least make sure the account exists.
      const a = await github(`/users/${repo.split('/')[0]}`);
      if (a.status === 404) errors.githubRepo = `There's no GitHub account called "${repo.split('/')[0]}".`;
      else errors.githubRepo = `Repo "${repo}" wasn't found. If it's private, add GITHUB_TOKEN so Haldo can see it.`;
    }
  } else if (r.status === 403 || r.status === 429) {
    errors.githubRepo = 'GitHub is rate-limiting checks right now. Try again in a few minutes.';
  }
  return { repo: r.body?.full_name || repo, owner: o.body?.login || owner, errors };
}

async function validateDelivery(f) {
  const errors = {};
  const role = ROLES[f.role] ? f.role : null;
  if (!role) errors.role = 'Pick what you do.';
  // Without a role there's nothing role-specific to check yet.
  const R = ROLES[role] || { kind: 'website', staging: null, source: null, github: false };

  const [project, ep] = text(f.project);
  const [clientName, ec] = text(f.clientName);
  if (ep) errors.project = ep;
  if (ec) errors.clientName = ec;

  const priceNum = Number(String(f.price || '').replace(/[, ]/g, ''));
  const amount = Math.round(priceNum * 100);
  if (!Number.isFinite(priceNum) || priceNum <= 0) errors.price = 'Enter a price above 0.';
  else if (priceNum > 1e6) errors.price = 'Keep the price under 1,000,000.';
  const currency = CURRENCIES.has(String(f.currency).toLowerCase()) ? String(f.currency).toLowerCase() : 'usd';

  const checklist = String(f.checklist || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (checklist.length > 20) errors.checklist = 'Keep it to 20 steps or fewer.';
  else if (checklist.some((s) => s.length > 200)) errors.checklist = 'Keep each step under 200 characters.';
  const lockedNotes = String(f.lockedNotes || '').trim();
  if (lockedNotes.length > 5000) errors.lockedNotes = 'Keep the notes under 5,000 characters.';

  // Network checks run together.
  const [staging, source, gh] = await Promise.all([
    R.staging ? checkUrl(f.stagingUrl, { required: true }) : [''],
    R.source ? checkUrl(f.sourceUrl, { match: R.source.match, figma: R.source.figma, allowAuth: true }) : [''],
    R.github ? checkGithub(f.githubRepo, f.githubNewOwner) : { repo: '', owner: '', errors: {} },
  ]);
  if (staging[1]) errors.stagingUrl = staging[1];
  if (source[1]) errors.sourceUrl = source[1];
  Object.assign(errors, gh.errors);

  const values = {
    role: role || '',
    kind: R.kind,
    project,
    clientName,
    amount,
    price: f.price,
    currency,
    stagingUrl: staging[0] || '',
    sourceUrl: source[0] || '',
    githubRepo: gh.repo,
    githubNewOwner: gh.owner,
    checklist,
    checklistRaw: f.checklist || '',
    lockedNotes,
  };
  return { values, errors };
}

module.exports = { validateDelivery };
