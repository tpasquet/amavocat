/**
 * One-time helper: gets a read-only Search Console refresh token for your own Google account, and prints the
 * value to store in the GitHub repository secret GSC_OAUTH_JSON (used by scripts/seo-gsc.mts).
 *
 * Needs an OAuth client of type "Desktop app" from Google Cloud (APIs & Services > Credentials), with the
 * Search Console API enabled in the same project. Run it on your own computer, where a browser can open:
 *   node scripts/seo-gsc-auth.mts path/to/client_secret.json
 * Open the printed link, sign in with an account that can see the property, accept; the terminal then prints
 * the secret. Scope: webmasters.readonly (read-only). Revoke at any time on https://myaccount.google.com/permissions.
 *
 * Runs with Node's built-in TypeScript support (Node 22.18+).
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/seo-gsc-auth.mts path/to/client_secret.json');
  process.exit(1);
}
const json = JSON.parse(readFileSync(file, 'utf8')) as { installed?: { client_id: string; client_secret: string }; client_id?: string; client_secret?: string };
const client = json.installed ?? (json as { client_id: string; client_secret: string });
if (!client.client_id || !client.client_secret) throw new Error('No client_id/client_secret: download the JSON of a "Desktop app" OAuth client');

const scope = 'https://www.googleapis.com/auth/webmasters.readonly';
const verifier = randomBytes(32).toString('base64url');
const state = randomBytes(16).toString('hex');

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const code = url.searchParams.get('code');
  if (!code) {
    res.writeHead(404).end();
    return;
  }
  if (url.searchParams.get('state') !== state) {
    res.writeHead(400).end('State mismatch');
    return;
  }
  const response = await fetch(process.env['GSC_TOKEN_URL'] ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: client.client_id,
      client_secret: client.client_secret,
      redirect_uri: redirectUri,
    }),
  });
  const body = (await response.json()) as { refresh_token?: string; error_description?: string; error?: string };
  if (!body.refresh_token) {
    res.writeHead(500).end('No refresh token, see the terminal.');
    console.error(`No refresh token (${response.status}): ${body.error_description ?? body.error ?? 'unknown error'}`);
  } else {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('Done, you can close this tab and go back to the terminal.');
    console.log('\nStore this as the GitHub repository secret GSC_OAUTH_JSON (do not share it anywhere else):\n');
    console.log(JSON.stringify({ client_id: client.client_id, client_secret: client.client_secret, refresh_token: body.refresh_token }));
  }
  server.close();
});

let redirectUri = '';
server.listen(0, '127.0.0.1', () => {
  redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.search = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope,
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();
  console.log(`Open this link in your browser:\n\n${auth}\n`);
});
