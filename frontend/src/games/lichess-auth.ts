/**
 * "Log in with Lichess" (OAuth 2 with PKCE, no client secret, no scopes).
 * The token only identifies you to Lichess, which then serves your own games
 * at 60/s instead of 20/s. Without a server it is stored on this device only;
 * with one it is handed to the server, which does the downloading.
 *
 * The short-lived handshake state (code verifier, state) must survive the
 * redirect to lichess.org and back, so it lives in sessionStorage.
 */
import { base64url, pkcePair } from '../core/sha256';

const CLIENT_ID = 'outpost';
const HANDSHAKE_KEY = 'chessrep.lichess-oauth';

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export function redirectUri(): string {
  return `${location.origin}/`;
}

/** Leave for lichess.org; it redirects back to the app with ?code=…&state=… */
export function startLichessLogin(username?: string): void {
  const { verifier, challenge } = pkcePair(random);
  const state = base64url(random(16));
  sessionStorage.setItem(HANDSHAKE_KEY, JSON.stringify({ verifier, state }));
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
  });
  if (username) params.set('username', username);
  location.assign(`https://lichess.org/oauth?${params}`);
}

export type LoginResult = { username: string; token: string } | { error: string };

/** If the page was opened by the Lichess redirect, finish the login. */
export async function completeLichessLogin(): Promise<LoginResult | undefined> {
  const q = new URLSearchParams(location.search);
  const code = q.get('code');
  const error = q.get('error');
  if (!code && !error) return undefined;
  const saved = JSON.parse(sessionStorage.getItem(HANDSHAKE_KEY) ?? 'null') as {
    verifier: string;
    state: string;
  } | null;
  sessionStorage.removeItem(HANDSHAKE_KEY);
  // Drop ?code=… from the address bar and land on your game accounts.
  history.replaceState(null, '', `${location.pathname}#/settings/accounts`);
  if (error) return { error: q.get('error_description') ?? `Lichess login cancelled (${error})` };
  if (!saved || saved.state !== q.get('state'))
    return { error: 'The Lichess login could not be verified. Please try again.' };
  try {
    const res = await fetch('https://lichess.org/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code!,
        code_verifier: saved.verifier,
        redirect_uri: redirectUri(),
        client_id: CLIENT_ID,
      }),
    });
    if (!res.ok) return { error: `Lichess refused the login (${res.status}).` };
    const { access_token } = (await res.json()) as { access_token: string };
    const me = await fetch('https://lichess.org/api/account', { headers: { Authorization: `Bearer ${access_token}` } });
    if (!me.ok) return { error: `Could not read your Lichess account (${me.status}).` };
    const { username } = (await me.json()) as { username: string };
    return { username, token: access_token };
  } catch (e) {
    return { error: `Could not reach Lichess: ${(e as Error).message}` };
  }
}
