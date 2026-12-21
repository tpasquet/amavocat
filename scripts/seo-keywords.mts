/**
 * Keyword matching report: for each target query in seo/keywords.json, where does its target page use it?
 *
 * A query "matches" a zone (title, h1, description, h2-h3, body) when the zone contains the exact phrase, or
 * every meaningful word of it (accents, case, plurals and stop words ignored). The score weighs the zones the
 * way search engines do: title 40, h1 25, headings 15, description 10, body 10.
 * It also names the page that matches the query best, to spot a query answered by the wrong page.
 *
 * With --gsc gsc.json (scripts/seo-gsc.mts) and/or --bing bing.json (scripts/seo-bing.mts), adds the real
 * impressions, clicks and position of each query, and lists the queries people type that no target covers.
 *
 * Run after `npm run build:prod`. Usage: node scripts/seo-keywords.mts [--gsc gsc.json] [--bing bing.json] [--json report.json] [--markdown report.md]
 * Informational: always exits 0. Runs with Node's built-in TypeScript support (Node 22.18+).
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, type HTMLElement } from 'node-html-parser';

interface Keyword { query: string; priority: 1 | 2 | 3 }
interface Group { topic: string; page: string; keywords: Keyword[] }

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pagesDir = join(root, 'dist', 'amavocat-app', 'browser', '_pages');
const config: { groups: Group[] } = JSON.parse(readFileSync(join(root, 'seo', 'keywords.json'), 'utf8'));

const zones = { title: 40, h1: 25, headings: 15, description: 10, body: 10 } as const;
type Zone = keyof typeof zones;

const stopWords = new Set(['a', 'au', 'aux', 'de', 'des', 'du', 'd', 'l', 'la', 'le', 'les', 'un', 'une', 'en', 'et', 'pour', 'par', 'sur', 'the', 'of', 'in', 'for', 'and']);

const normalise = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

/** Light French/English stemming: plural and feminine endings only. */
const stem = (word: string): string => word.replace(/(aux|eaux)$/, 'al').replace(/(es|s|x|e)$/, '');

const words = (text: string): string[] => normalise(text).split(' ').filter((w) => w && !stopWords.has(w)).map(stem);

function matches(zoneText: string, query: string): boolean {
  if (normalise(zoneText).includes(normalise(query))) return true;
  const zoneWords = new Set(words(zoneText));
  return words(query).every((w) => zoneWords.has(w));
}

function findPages(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return findPages(full);
    return entry === 'index.html' ? ['/' + relative(pagesDir, dirname(full)).split('\\').join('/')] : [];
  });
}

function zonesOf(path: string): Record<Zone, string> {
  const doc = parse(readFileSync(join(pagesDir, path, 'index.html'), 'utf8'));
  // textContent glues adjacent elements ("travail</li><li>Maladies" -> "travailMaladies"): strip tags into spaces
  const plain = (node: HTMLElement): string => node.innerHTML.replace(/<[^>]+>/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
  const text = (nodes: HTMLElement[]): string => nodes.map(plain).join(' \n ');
  const main = doc.querySelector('main')?.clone() as HTMLElement | undefined;
  main?.querySelectorAll('script, style').forEach((n) => n.remove());
  return {
    title: doc.querySelector('title')?.textContent ?? '',
    h1: text(doc.querySelectorAll('h1')),
    headings: text(doc.querySelectorAll('main h2, main h3')),
    description: doc.querySelector('meta[name="description"]')?.getAttribute('content') ?? '',
    body: main ? plain(main) : '',
  };
}

const score = (pageZones: Record<Zone, string>, query: string): { score: number; found: Zone[] } => {
  const found = (Object.keys(zones) as Zone[]).filter((zone) => matches(pageZones[zone], query));
  return { score: found.reduce((sum, zone) => sum + zones[zone], 0), found };
};

const pages = findPages(pagesDir).filter((p) => p.startsWith('/fr'));
const pageZones = new Map(pages.map((p) => [p, zonesOf(p)]));
const wordCounts = new Map(pages.map((p) => [p, normalise(pageZones.get(p)!.body).split(' ').length]));

interface Row { topic: string; query: string; priority: number; page: string; score: number; found: Zone[]; best: string; bestScore: number }
const rows: Row[] = [];
for (const group of config.groups) {
  const target = pageZones.get(group.page);
  if (!target) {
    console.error(`Target page ${group.page} (${group.topic}) is not in the build`);
    continue;
  }
  for (const keyword of group.keywords) {
    const own = score(target, keyword.query);
    let best = group.page;
    let bestScore = own.score;
    for (const [page, z] of pageZones) {
      const s = score(z, keyword.query).score;
      if (s > bestScore) [best, bestScore] = [page, s];
    }
    rows.push({ topic: group.topic, query: keyword.query, priority: keyword.priority, page: group.page, score: own.score, found: own.found, best, bestScore });
  }
}

const arg = (name: string): string | undefined => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);

// Real search data, when available: Google Search Console (scripts/seo-gsc.mts) and Bing (scripts/seo-bing.mts).
// Same file format; Bing has no page per query, so its rows have page ''.
interface SearchRow { query: string; page: string; clicks: number; impressions: number; position: number }
interface SearchData { startDate: string; endDate: string; rows: SearchRow[] }
const sources = ([['Google', '--gsc'], ['Bing', '--bing']] as const)
  .filter(([, option]) => arg(option))
  .map(([name, option]) => ({ name, data: JSON.parse(readFileSync(arg(option)!, 'utf8')) as SearchData }));
/** A real query counts for a target when it contains every meaningful word of it ("avocat licenciement lyon 3"). */
const rowsFor = (data: SearchData, query: string): SearchRow[] => {
  const target = words(query);
  return data.rows.filter((row) => {
    const rowWords = new Set(words(row.query));
    return target.every((w) => rowWords.has(w));
  });
};
const stats = (list: SearchRow[]) => {
  const impressions = list.reduce((sum, r) => sum + r.impressions, 0);
  const clicks = list.reduce((sum, r) => sum + r.clicks, 0);
  const position = impressions ? list.reduce((sum, r) => sum + r.position * r.impressions, 0) / impressions : 0;
  const byPage = new Map<string, number>();
  for (const r of list) if (r.page) byPage.set(r.page, (byPage.get(r.page) ?? 0) + r.impressions);
  const topPage = [...byPage].sort((a, b) => b[1] - a[1])[0]?.[0];
  return { impressions, clicks, position, topPage: topPage ? new URL(topPage).pathname.replace(/\/$/, '') || '/' : undefined };
};

const label = (s: number): string => (s >= 65 ? 'strong' : s >= 25 ? 'partial' : s > 0 ? 'weak' : 'missing');
const columns = ['Topic', 'Query', 'P', 'Target page', 'Score', 'Found in', 'Better page'];
for (const { name } of sources) columns.push(`${name} impr.`, 'Clicks', 'Pos.', ...(name === 'Google' ? ['Google shows'] : []));
const lines: string[] = [`| ${columns.join(' | ')} |`, `|${'---|'.repeat(columns.length)}`];
for (const r of rows) {
  const cells = [r.topic, r.query, String(r.priority), r.page, `${r.score} (${label(r.score)})`, r.found.join(', ') || '–', r.best !== r.page ? `${r.best} (${r.bestScore})` : ''];
  for (const { name, data } of sources) {
    const st = stats(rowsFor(data, r.query));
    cells.push(String(st.impressions), String(st.clicks), st.impressions ? st.position.toFixed(1) : '–');
    if (name === 'Google') cells.push(st.topPage && st.topPage !== r.page ? st.topPage : '');
  }
  lines.push(`| ${cells.join(' | ')} |`);
}

// Queries people actually type that no target covers: candidates for seo/keywords.json
const covered = (query: string): boolean => rows.some((r) => { const q = new Set(words(query)); return words(r.query).every((w) => q.has(w)); });
for (const { name, data } of sources) {
  const byQuery = new Map<string, SearchRow[]>();
  for (const row of data.rows) byQuery.set(row.query, [...(byQuery.get(row.query) ?? []), row]);
  const discovered = [...byQuery]
    .filter(([query]) => !covered(query))
    .map(([query, list]) => ({ query, ...stats(list) }))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 20);
  lines.push('', `${name} ${data.startDate} → ${data.endDate}: top queries not covered by seo/keywords.json`, '', '| Query | Impr. | Clicks | Pos. | Page |', '|---|---|---|---|---|');
  for (const d of discovered) lines.push(`| ${d.query} | ${d.impressions} | ${d.clicks} | ${d.position.toFixed(1)} | ${d.topPage ?? ''} |`);
  if (!discovered.length) lines.push('| (none) | | | | |');
}

const summary = (['strong', 'partial', 'weak', 'missing'] as const).map((l) => `${l}: ${rows.filter((r) => label(r.score) === l).length}`).join(', ');
const p1Missing = rows.filter((r) => r.priority === 1 && r.score < 25).map((r) => r.query);

console.log(lines.join('\n'));
console.log(`\nWords in <main>: ${[...wordCounts].map(([p, n]) => `${p} ${n}`).join(', ')}`);
console.log(`${rows.length} queries: ${summary}`);
if (p1Missing.length) console.log(`Priority 1 queries weak or missing on their page: ${p1Missing.join('; ')}`);

const jsonOut = arg('--json');
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ rows, wordCounts: Object.fromEntries(wordCounts) }, null, 2));
const mdOut = arg('--markdown');
if (mdOut) writeFileSync(mdOut, `${lines.join('\n')}\n\n${summary}\n`);
