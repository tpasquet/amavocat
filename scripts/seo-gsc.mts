/**
 * Fetches the real search queries of the site from Google Search Console (free API), for the keyword report.
 *
 * Auth: a Google Cloud service account with read access ("Restricted") to the Search Console property, see
 * scripts/google-auth.mts (GSC_SERVICE_ACCOUNT_JSON or GSC_KEY_FILE).
 *
 * Usage: node scripts/seo-gsc.mts [--days 90] [--out gsc.json]
 * Writes { site, startDate, endDate, rows: [{ query, page, clicks, impressions, ctr, position }] }.
 * Without credentials it prints a notice and exits 0, so the scheduled workflow stays green until it is set up.
 *
 * Runs with Node's built-in TypeScript support (Node 22.18+).
 */
import { writeFileSync } from 'node:fs';
import { accessToken, credentials, gscApiUrl as apiUrl, gscSite as site } from './google-auth.mts';

export interface GscRow { query: string; page: string; clicks: number; impressions: number; ctr: number; position: number }

const arg = (name: string, fallback: string): string =>
  process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;

const isoDate = (date: Date): string => date.toISOString().slice(0, 10);

async function main(): Promise<void> {
  const account = credentials();
  if (!account) {
    console.log('No Search Console credentials (GSC_SERVICE_ACCOUNT_JSON or GSC_KEY_FILE): skipped.');
    return;
  }
  const days = Number(arg('--days', '90'));
  // Search Console data lags by 2-3 days
  const end = new Date(Date.now() - 3 * 86_400_000);
  const start = new Date(end.getTime() - (days - 1) * 86_400_000);
  const token = await accessToken(account);

  const rows: GscRow[] = [];
  for (let startRow = 0; ; startRow += 25_000) {
    const response = await fetch(`${apiUrl}/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ startDate: isoDate(start), endDate: isoDate(end), dimensions: ['query', 'page'], rowLimit: 25_000, startRow }),
    });
    const body = (await response.json()) as { rows?: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[]; error?: { message: string } };
    if (!response.ok) {
      const hint = response.status === 403 ? ` Is ${account.client_email} a user of the property ${site} in Search Console?` : '';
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
