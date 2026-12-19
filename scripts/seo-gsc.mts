/**
 * Fetches the real search queries of the site from Google Search Console (free API), for the keyword report.
 *
 * Auth, either:
 * - GSC_OAUTH_JSON: { client_id, client_secret, refresh_token } of a Google account that can read the property,
 *   created once with scripts/seo-gsc-auth.mts (read-only scope). Use this while Search Console refuses to add
 *   new service accounts ("email not found", a Google bug since April 2026).
 * - a Google Cloud service account with read access ("Restricted") to the property: its JSON key in
 *   GSC_SERVICE_ACCOUNT_JSON (the key itself, as stored in the GitHub secret) or in the file named by GSC_KEY_FILE.
 * No dependency: the service account token is requested with a JWT signed by node:crypto.
 *
 * Usage: node scripts/seo-gsc.mts [--days 90] [--out gsc.json]
 * Writes { site, startDate, endDate, rows: [{ query, page, clicks, impressions, ctr, position }] }.
 * Without credentials it prints a notice and exits 0, so the scheduled workflow stays green until it is set up.
 *
 * Runs with Node's built-in TypeScript support (Node 22.18+).
 */
import { createSign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

interface ServiceAccount { client_email: string; private_key: string }
interface OAuthClient { client_id: string; client_secret: string; refresh_token: string }
export interface GscRow { query: string; page: string; clicks: number; impressions: number; ctr: number; position: number }

const site = process.env['GSC_SITE'] ?? 'sc-domain:aureliemanier-avocat.fr';
const tokenUrl = process.env['GSC_TOKEN_URL'] ?? 'https://oauth2.googleapis.com/token';
const apiUrl = process.env['GSC_API_URL'] ?? 'https://www.googleapis.com/webmasters/v3';

const arg = (name: string, fallback: string): string =>
  process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;

function oauthCredentials(): OAuthClient | undefined {
  const raw = process.env['GSC_OAUTH_JSON'];
  if (!raw) return undefined;
  const key = JSON.parse(raw) as Partial<OAuthClient>;
  if (!key.client_id || !key.client_secret || !key.refresh_token) throw new Error('GSC_OAUTH_JSON needs client_id, client_secret and refresh_token');
  return key as OAuthClient;
}

function credentials(): ServiceAccount | undefined {
  const raw = process.env['GSC_SERVICE_ACCOUNT_JSON'] || (process.env['GSC_KEY_FILE'] && readFileSync(process.env['GSC_KEY_FILE'], 'utf8'));
  if (!raw) return undefined;
  const key = JSON.parse(raw) as Partial<ServiceAccount>;
  if (!key.client_email || !key.private_key) throw new Error('The service account key has no client_email or private_key');
  return key as ServiceAccount;
}

const base64url = (value: string | Buffer): string => Buffer.from(value).toString('base64url');

async function requestToken(params: Record<string, string>): Promise<string> {
  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const body = (await response.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: unknown };
  if (!response.ok || !body.access_token) {
    const reason = body.error_description ?? (typeof body.error === 'string' ? body.error : JSON.stringify(body.error ?? 'no token'));
    throw new Error(`Token request failed (${response.status}): ${reason}`);
  }
  return body.access_token;
}

async function serviceAccountToken(account: ServiceAccount): Promise<string> {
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
  return requestToken({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${base64url(signature)}` });
}

const isoDate = (date: Date): string => date.toISOString().slice(0, 10);

async function main(): Promise<void> {
  const oauth = oauthCredentials();
  const account = oauth ? undefined : credentials();
  if (!oauth && !account) {
    console.log('No Search Console credentials (GSC_OAUTH_JSON, GSC_SERVICE_ACCOUNT_JSON or GSC_KEY_FILE): skipped.');
    return;
  }
  const days = Number(arg('--days', '90'));
  // Search Console data lags by 2-3 days
  const end = new Date(Date.now() - 3 * 86_400_000);
  const start = new Date(end.getTime() - (days - 1) * 86_400_000);
  const token = oauth
    ? await requestToken({ grant_type: 'refresh_token', client_id: oauth.client_id, client_secret: oauth.client_secret, refresh_token: oauth.refresh_token })
    : await serviceAccountToken(account!);

  const rows: GscRow[] = [];
  for (let startRow = 0; ; startRow += 25_000) {
    const response = await fetch(`${apiUrl}/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ startDate: isoDate(start), endDate: isoDate(end), dimensions: ['query', 'page'], rowLimit: 25_000, startRow }),
    });
    const body = (await response.json()) as { rows?: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[]; error?: { message: string } };
    if (!response.ok) {
      const who = account ? account.client_email : 'the Google account behind GSC_OAUTH_JSON';
      const hint = response.status === 403 ? ` Is ${who} a user of the property ${site} in Search Console?` : '';
      throw new Error(`Search Console query failed (${response.status}): ${body.error?.message ?? ''}${hint}`);
    }
    for (const row of body.rows ?? []) {
      rows.push({ query: row.keys[0], page: row.keys[1], clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position });
    }
    if ((body.rows?.length ?? 0) < 25_000) break;
  }

  const out = arg('--out', 'gsc.json');
  writeFileSync(out, JSON.stringify({ site, startDate: isoDate(start), endDate: isoDate(end), rows }, null, 2));
  const impressions = rows.reduce((sum, row) => sum + row.impressions, 0);
  const clicks = rows.reduce((sum, row) => sum + row.clicks, 0);
  console.log(`${site}, ${isoDate(start)} → ${isoDate(end)}: ${new Set(rows.map((r) => r.query)).size} queries, ${impressions} impressions, ${clicks} clicks → ${out}`);
}

await main();
