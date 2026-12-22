/**
 * Google service account auth for the Search Console API, shared by scripts/seo-gsc.mts and scripts/site-activity.mts.
 *
 * The JSON key comes from GSC_SERVICE_ACCOUNT_JSON (the key itself, as stored in the GitHub secret) or from the file
 * named by GSC_KEY_FILE. No dependency: the OAuth token is requested with a JWT signed by node:crypto.
 */
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface ServiceAccount { client_email: string; private_key: string }

export const gscSite = process.env['GSC_SITE'] ?? 'sc-domain:aureliemanier-avocat.fr';
export const gscApiUrl = process.env['GSC_API_URL'] ?? 'https://www.googleapis.com/webmasters/v3';
const tokenUrl = process.env['GSC_TOKEN_URL'] ?? 'https://oauth2.googleapis.com/token';

export function credentials(): ServiceAccount | undefined {
  const raw = process.env['GSC_SERVICE_ACCOUNT_JSON'] || (process.env['GSC_KEY_FILE'] && readFileSync(process.env['GSC_KEY_FILE'], 'utf8'));
  if (!raw) return undefined;
  const key = JSON.parse(raw) as Partial<ServiceAccount>;
  if (!key.client_email || !key.private_key) throw new Error('The service account key has no client_email or private_key');
  return key as ServiceAccount;
}

const base64url = (value: string | Buffer): string => Buffer.from(value).toString('base64url');

export async function accessToken(account: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    aud: tokenUrl,
    iat: now,
    exp: now + 3600,
  }));
  const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(account.private_key);
  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${base64url(signature)}` }),
  });
  const body = (await response.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: unknown };
  if (!response.ok || !body.access_token) {
    const reason = body.error_description ?? (typeof body.error === 'string' ? body.error : JSON.stringify(body.error ?? 'no token'));
    throw new Error(`Token request failed (${response.status}): ${reason}`);
  }
  return body.access_token;
}
