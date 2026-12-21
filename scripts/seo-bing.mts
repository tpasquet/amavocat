/**
 * Fetches the real search queries of the site from Bing Webmaster Tools (free API), for the keyword report.
 * Bing's index also feeds ChatGPT search and Copilot.
 *
 * Auth: an API key from Bing Webmaster Tools (Settings > API access > API key), in BING_WEBMASTER_API_KEY.
 * Bing returns weekly rows per query, without the page; they are summed over the last --days days.
 *
 * Usage: node scripts/seo-bing.mts [--days 90] [--out bing.json]
 * Writes { site, startDate, endDate, rows: [{ query, page: '', clicks, impressions, ctr, position }] }, the same
 * format as scripts/seo-gsc.mts, for `seo:keywords --bing bing.json`.
 * Without a key it prints a notice and exits 0, so the scheduled workflow stays green until it is set up.
 *
 * Runs with Node's built-in TypeScript support (Node 22.18+).
 */
import { writeFileSync } from 'node:fs';

interface BingQueryStats { Query: string; Date: string; Impressions: number; Clicks: number; AvgImpressionPosition: number }
interface Row { query: string; page: string; clicks: number; impressions: number; ctr: number; position: number }

const site = process.env['BING_SITE'] ?? 'https://aureliemanier-avocat.fr/';
const apiUrl = process.env['BING_API_URL'] ?? 'https://ssl.bing.com/webmaster/api.svc/json';

const arg = (name: string, fallback: string): string =>
  process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;
const isoDate = (date: Date): string => date.toISOString().slice(0, 10);

async function main(): Promise<void> {
  const key = process.env['BING_WEBMASTER_API_KEY'];
  if (!key) {
    console.log('No Bing Webmaster API key (BING_WEBMASTER_API_KEY): skipped.');
    return;
  }
  const days = Number(arg('--days', '90'));
  const url = `${apiUrl}/GetQueryStats?siteUrl=${encodeURIComponent(site)}&apikey=${encodeURIComponent(key)}`;
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  const text = await response.text();
  if (!response.ok) {
    // Never print the URL: it carries the key
    throw new Error(`Bing GetQueryStats failed (${response.status}): ${text.slice(0, 300)}. Is ${site} verified in Bing Webmaster Tools with this key's account?`);
  }
  const stats = (JSON.parse(text) as { d?: BingQueryStats[] }).d ?? [];

  const end = new Date();
  const start = new Date(end.getTime() - days * 86_400_000);
  const byQuery = new Map<string, { clicks: number; impressions: number; weighted: number }>();
  let firstWeek = Infinity;
  for (const row of stats) {
    const time = Number(/\d+/.exec(row.Date)?.[0]);
    if (!time || time < start.getTime()) continue;
    firstWeek = Math.min(firstWeek, time);
    const entry = byQuery.get(row.Query) ?? { clicks: 0, impressions: 0, weighted: 0 };
    entry.clicks += row.Clicks;
    entry.impressions += row.Impressions;
    entry.weighted += row.AvgImpressionPosition * row.Impressions;
    byQuery.set(row.Query, entry);
  }
  const rows: Row[] = [...byQuery].map(([query, e]) => ({
    query,
    page: '',
    clicks: e.clicks,
    impressions: e.impressions,
    ctr: e.impressions ? e.clicks / e.impressions : 0,
    position: e.impressions ? e.weighted / e.impressions : 0,
  }));

  const startDate = isoDate(Number.isFinite(firstWeek) ? new Date(firstWeek) : start);
  const out = arg('--out', 'bing.json');
  writeFileSync(out, JSON.stringify({ site, startDate, endDate: isoDate(end), rows }, null, 2));
  const impressions = rows.reduce((sum, row) => sum + row.impressions, 0);
  const clicks = rows.reduce((sum, row) => sum + row.clicks, 0);
  console.log(`Bing ${site}, ${startDate} → ${isoDate(end)}: ${rows.length} queries, ${impressions} impressions, ${clicks} clicks → ${out}`);
}

await main();
