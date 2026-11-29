// "Continue with Google" (OAuth 2.0 authorization code flow with PKCE).
// Needs GOOGLE_CLIENT_ID (plain setting) and GOOGLE_CLIENT_SECRET (secret). Without them the button is hidden.
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rand = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';

export const googleEnabled = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

// Step 1: send the browser to Google. state + PKCE verifier ride in a short-lived cookie.
export async function googleStart(env, dashUrl, next, secure) {
  const state = rand();
  const verifier = rand();
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${dashUrl}/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  const cookie = `haldo_oauth=${encodeURIComponent(JSON.stringify({ state, verifier, next }))}; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secure ? '; Secure' : ''}`;
  return { location: `${env.GOOGLE_AUTH_URL || AUTH}?${q}`, cookie };
}

// Step 2: Google sends the browser back with a code. Returns { email, name } of a verified Google account.
export async function googleFinish(env, dashUrl, url, cookieValue) {
  let saved = null;
  try {
    saved = JSON.parse(decodeURIComponent(cookieValue || ''));
  } catch {}
  if (!saved || !url.searchParams.get('state') || url.searchParams.get('state') !== saved.state) throw new Error('The sign-in took too long or came from somewhere else. Try again.');
  if (url.searchParams.get('error')) throw new Error('Google sign-in was cancelled.');
  const res = await fetch(env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: url.searchParams.get('code') || '',
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${dashUrl}/auth/google/callback`,
      grant_type: 'authorization_code',
      code_verifier: saved.verifier,
    }),
  });
  if (!res.ok) throw new Error("Google didn't accept the sign-in. Try again.");
  const tok = await res.json();
  // The ID token came straight from Google over TLS in exchange for our secret, so its claims can be read directly.
  const part = String(tok.id_token || '').split('.')[1] || '';
  const claims = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
  const issOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com' || env.GOOGLE_TOKEN_URL;
  if (!issOk || claims.aud !== env.GOOGLE_CLIENT_ID || claims.exp * 1000 < Date.now()) throw new Error('That sign-in could not be verified. Try again.');
  if (!claims.email || claims.email_verified !== true) throw new Error('Your Google account email is not verified.');
  return { email: String(claims.email).toLowerCase(), name: String(claims.name || claims.given_name || claims.email.split('@')[0]).slice(0, 80), next: saved.next };
}
