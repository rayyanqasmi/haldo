// Runs once a handoff is paid: transfers what can be transferred automatically.
const store = require('./store');

const log = (h, level, msg, client = true) => h.log.push({ at: new Date().toISOString(), level, msg, client });

async function githubTransfer(repo, newOwner) {
  // https://docs.github.com/en/rest/repos/repos#transfer-a-repository
  const res = await fetch(`https://api.github.com/repos/${repo}/transfer`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
      'user-agent': 'haldo-app',
    },
    body: JSON.stringify({ new_owner: newOwner }),
  });
  if (res.status === 202) return;
  let detail = '';
  try {
    detail = (await res.json()).message || '';
  } catch {}
  throw new Error(`GitHub said ${res.status}${detail ? `: ${detail}` : ''}`);
}

const running = new Set();

// Idempotent: safe to call from both the success redirect and the webhook.
async function markPaidAndHandOver(handoffId, payment) {
  let shouldRun = false;
  const h = store.update(handoffId, (x) => {
    if (x.status !== 'awaiting_payment') return;
    x.status = 'paid';
    x.payment = { ...payment, at: new Date().toISOString() };
    log(x, 'ok', `Payment received (${payment.method}).`);
    shouldRun = true;
  });
  if (!h || !shouldRun || running.has(handoffId)) return h;
  running.add(handoffId);

  const steps = [];
  try {
    if (h.githubRepo && h.githubNewOwner) {
      if (!process.env.GITHUB_TOKEN) {
        steps.push(['warn', `Demo mode: would transfer GitHub repo ${h.githubRepo} to ${h.githubNewOwner} (no GITHUB_TOKEN set).`]);
      } else {
        try {
          await githubTransfer(h.githubRepo, h.githubNewOwner);
          steps.push([
            'ok',
            `GitHub repo ${h.githubRepo} transfer to ${h.githubNewOwner} started. If ${h.githubNewOwner} is a personal account, GitHub emails them to accept it.`,
          ]);
        } catch (e) {
          steps.push(['error', `GitHub transfer of ${h.githubRepo} failed (${e.message}). Your freelancer can see this and needs to finish it by hand.`]);
        }
      }
    }
    if (h.finals?.length) steps.push(['ok', `${h.finals.length} final file(s) unlocked for download.`]);
    const source = h.sourceUrl || h.figmaUrl;
    if (source)
      steps.push([
        'ok',
        /figma\.com/i.test(source)
          ? 'Figma file link unlocked. Your freelancer moves ownership to your team in Figma (Figma has no automatic transfer).'
          : 'Source files link unlocked.',
      ]);
    if (h.lockedNotes) steps.push(['ok', 'Handover notes unlocked.']);
    if (h.checklist?.length) steps.push(['info', `${h.checklist.length} manual step(s) listed below for your freelancer to complete.`]);
    steps.push(['ok', 'Watermark removed from the preview.']);
  } finally {
    running.delete(handoffId);
    return store.update(handoffId, (x) => {
      for (const [level, msg] of steps) log(x, level, msg);
      x.status = 'handed_over';
    });
  }
}

module.exports = { markPaidAndHandOver, log };
