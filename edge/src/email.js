// Sends account emails through Resend (https://resend.com). Without RESEND_API_KEY the email is
// only logged, so local runs work without an email service.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function layout(heading, intro, button, link, outro) {
  return `<!doctype html><html><body style="margin:0;background:#0b0b0d;padding:32px 16px;font-family:system-ui,-apple-system,'Segoe UI',sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:460px;background:#151519;border:1px solid #25252c;border-radius:12px">
<tr><td style="padding:28px 28px 8px;color:#c6ff3d;font-weight:700;font-size:18px">Haldo</td></tr>
<tr><td style="padding:8px 28px 0;color:#f2f1ec;font-size:22px;font-weight:700">${esc(heading)}</td></tr>
<tr><td style="padding:10px 28px 0;color:#b9b8c0;font-size:15px;line-height:1.55">${intro}</td></tr>
<tr><td style="padding:22px 28px"><a href="${esc(link)}" style="display:inline-block;background:#c6ff3d;color:#0b0b0d;text-decoration:none;font-weight:600;font-size:15px;padding:12px 20px;border-radius:6px">${esc(button)}</a></td></tr>
<tr><td style="padding:0 28px 26px;color:#8d8c95;font-size:13px;line-height:1.55">${outro}<br><br>Or paste this link into your browser:<br><span style="color:#b9b8c0;word-break:break-all">${esc(link)}</span></td></tr>
</table></td></tr></table></body></html>`;
}

async function send(env, { to, subject, html, text }) {
  if (!env.RESEND_API_KEY) {
    console.log(`[email not sent: no RESEND_API_KEY] to=${to} subject=${subject}\n${text}`);
    return;
  }
  const r = await fetch(`${env.EMAIL_API_BASE || 'https://api.resend.com'}/emails`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM || 'Haldo <hello@haldo.app>', to: [to], subject, html, text }),
  });
  if (!r.ok) throw new Error(`Email service said ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

export const sendVerify = (env, to, name, link) =>
  send(env, {
    to,
    subject: 'Confirm your email for Haldo',
    html: layout(`Hi ${name}, confirm your email`, 'Click the button to confirm this is your email and open your Haldo dashboard.', 'Confirm email', link, "If you didn't create a Haldo account, ignore this email. The link stops working after 3 days."),
    text: `Hi ${name},\n\nConfirm your email for Haldo:\n${link}\n\nIf you didn't create a Haldo account, ignore this email. The link stops working after 3 days.`,
  });

export const sendReset = (env, to, link) =>
  send(env, {
    to,
    subject: 'Reset your Haldo password',
    html: layout('Reset your password', 'Someone (hopefully you) asked to reset the password for your Haldo account.', 'Set a new password', link, "If it wasn't you, ignore this email: your password stays the same. The link stops working after 1 hour."),
    text: `Reset your Haldo password:\n${link}\n\nIf it wasn't you, ignore this email: your password stays the same. The link stops working after 1 hour.`,
  });

// A client says they've paid by bank transfer, wallet, PayPal etc. The freelancer checks and confirms.
export const sendClaim = (env, to, { client, project, amount, ref, link }) =>
  send(env, {
    to,
    subject: `${client} says they paid ${amount} for ${project}`,
    html: layout(
      `${client} says they paid`,
      `<b style="color:#f2f1ec">${esc(client)}</b> approved <b style="color:#f2f1ec">${esc(project)}</b> and says they sent you <b style="color:#f2f1ec">${esc(amount)}</b>.${ref ? `<br>Their reference: <b style="color:#f2f1ec">${esc(ref)}</b>` : ''}<br><br>Check that the money is in your account, then confirm it on Haldo. Their files unlock the moment you do.`,
      'Check and confirm',
      link,
      "Haldo doesn't see payments made outside the app, so only confirm once the money has actually arrived."
    ),
    text: `${client} approved ${project} and says they sent you ${amount}.${ref ? `\nReference: ${ref}` : ''}\n\nCheck your account, then confirm on Haldo (their files unlock when you do):\n${link}`,
  });
