/**
 * Weekly site activity report: how the audience evolves, week after week (Monday to Sunday, Paris time).
 *
 * Sources, each one skipped (with a note in the report) while its access is not set up:
 * - Umami Cloud (visitors, visits, page views, time on site, pages, sources, AI assistants, contact forms sent):
 *   API key in UMAMI_API_KEY (Umami Cloud > Settings > API keys), website id in UMAMI_WEBSITE_ID.
 * - Google Search Console (impressions, clicks, average position, queries): GSC_SERVICE_ACCOUNT_JSON, see
 *   scripts/google-auth.mts.
 * - Bing Webmaster Tools (impressions, clicks): BING_WEBMASTER_API_KEY.
 *
 * Usage: node scripts/site-activity.mts [--weeks 8] [--markdown report.md] [--json report.json]
 * --end YYYY-MM-DD makes the report end on the Sunday before that date (default: today, Paris time).
 *
 * Runs with Node's built-in TypeScript support (Node 22.18+).
 */
import { writeFileSync } from 'node:fs';
import { accessToken, credentials, gscApiUrl, gscSite } from './google-auth.mts';

const TIME_ZONE = 'Europe/Paris';

const umamiApiUrl = process.env['UMAMI_API_URL'] ?? 'https://api.umami.is/v1';
const umamiWebsiteId = process.env['UMAMI_WEBSITE_ID'] ?? 'fc57237c-ebb4-49f2-bf2b-0da03e57e157';
const bingApiUrl = process.env['BING_API_URL'] ?? 'https://ssl.bing.com/webmaster/api.svc/json';
const bingSite = process.env['BING_SITE'] ?? 'https://aureliemanier-avocat.fr/';

/** Custom Umami event sent by the contact form on success (src/app/components/message-form) */
const CONTACT_EVENT = 'contact-form-sent';

/** Referrer hosts of AI assistants (a visitor who clicked a link in an answer) */
const AI_ASSISTANTS: [string, RegExp][] = [
  ['ChatGPT', /(^|\.)(chatgpt\.com|chat\.openai\.com)$/],
  ['Perplexity', /(^|\.)perplexity\.ai$/],
  ['Claude', /(^|\.)claude\.ai$/],
  ['Gemini', /(^|\.)gemini\.google\.com$/],
  ['Copilot', /(^|\.)copilot\.microsoft\.com$/],
  ['Mistral Le Chat', /(^|\.)chat\.mistral\.ai$/],
  ['DeepSeek', /(^|\.)deepseek\.com$/],
  ['Grok', /(^|\.)grok\.com$/],
];

const arg = (name: string, fallback: string): string =>
  process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;

// ---------- Weeks in Paris time ----------

export interface Week { start: Date; end: Date; label: string }

/** UTC offset of the time zone at that instant, in minutes (60 in winter, 120 in summer for Paris) */
function offsetMinutes(date: Date): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, timeZoneName: 'longOffset' })
    .formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
}

/** Midnight in Paris of the given calendar day, as an instant */
function parisMidnight(year: number, month: number, day: number): Date {
  const utc = Date.UTC(year, month, day);
  const first = utc - offsetMinutes(new Date(utc)) * 60_000;
  return new Date(utc - offsetMinutes(new Date(first)) * 60_000);
}

/** Calendar date (YYYY-MM-DD) of an instant in Paris */
export const parisDate = (date: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(date);

const shortDate = (date: Date): string =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, day: 'numeric', month: 'short' }).format(date);

/** The `count` complete Monday-to-Sunday weeks before `today` (a Paris calendar date), oldest first */
export function lastWeeks(today: string, count: number): Week[] {
  const [year, month, day] = today.split('-').map(Number);
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7; // Monday = 0
  const weeks: Week[] = [];
  for (let index = count; index >= 1; index--) {
    const start = parisMidnight(year, month - 1, day - weekday - 7 * index);
    const end = new Date(parisMidnight(year, month - 1, day - weekday - 7 * (index - 1)).getTime() - 1);
    weeks.push({ start, end, label: `${shortDate(start)} – ${shortDate(end)}` });
  }
  return weeks;
}

// ---------- Umami ----------

export interface UmamiWeek {
  visitors: number; visits: number; pageviews: number; bounces: number; totaltime: number;
  contactForms: number; aiVisits: number;
}
interface Metric { x: string; y: number }
export interface UmamiDetails { pages: Metric[]; previousPages: Metric[]; referrers: Metric[]; previousReferrers: Metric[]; channels: Metric[]; countries: Metric[]; devices: Metric[]; aiReferrers: Metric[] }

async function umami<T>(path: string, params: Record<string, string | number>): Promise<T> {
  const key = process.env['UMAMI_API_KEY'] ?? '';
  const query = new URLSearchParams(Object.entries(params).map(([name, value]) => [name, String(value)]));
  const response = await fetch(`${umamiApiUrl}/websites/${umamiWebsiteId}/${path}?${query}`, {
    headers: { accept: 'application/json', authorization: `Bearer ${key}`, 'x-umami-api-key': key },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Umami ${path} failed (${response.status}): ${text.slice(0, 200)}`);
  return JSON.parse(text) as T;
}

/** Stats values are plain numbers in Umami v3 and { value, prev } objects in v2 */
const statValue = (value: unknown): number =>
  typeof value === 'number' ? value : Number((value as { value?: number } | undefined)?.value ?? 0);

const range = (week: Week) => ({ startAt: week.start.getTime(), endAt: week.end.getTime() });

async function metrics(week: Week, type: string, limit = 500): Promise<Metric[]> {
  return umami<Metric[]>('metrics', { ...range(week), type, limit });
}

/** Page paths: `path` since Umami v3, `url` before */
async function pages(week: Week): Promise<Metric[]> {
  try {
    return await metrics(week, 'path', 15);
  } catch {
    return metrics(week, 'url', 15);
  }
}

export const referrerHost = (referrer: string): string => {
  try {
    return new URL(referrer.includes('://') ? referrer : `https://${referrer}`).hostname.replace(/^www\./, '');
  } catch {
    return referrer;
  }
};

export const aiAssistant = (referrer: string): string | undefined =>
  AI_ASSISTANTS.find(([, pattern]) => pattern.test(referrerHost(referrer)))?.[0];

/** Merges metrics by a key (several referrer URLs of one site, several AI hosts of one assistant) */
function groupMetrics(list: Metric[], key: (x: string) => string | undefined): Metric[] {
  const totals = new Map<string, number>();
  for (const { x, y } of list) {
    const name = key(x);
    if (name) totals.set(name, (totals.get(name) ?? 0) + y);
  }
  return [...totals].map(([x, y]) => ({ x, y })).sort((a, b) => b.y - a.y);
}

async function umamiWeek(week: Week): Promise<UmamiWeek> {
  const [stats, events, referrers] = await Promise.all([
    umami<Record<string, unknown>>('stats', range(week)),
    metrics(week, 'event'),
    metrics(week, 'referrer'),
  ]);
  return {
    visitors: statValue(stats['visitors']),
    visits: statValue(stats['visits']),
    pageviews: statValue(stats['pageviews']),
    bounces: statValue(stats['bounces']),
    totaltime: statValue(stats['totaltime']),
    contactForms: events.find((event) => event.x === CONTACT_EVENT)?.y ?? 0,
    aiVisits: referrers.filter((referrer) => aiAssistant(referrer.x)).reduce((sum, referrer) => sum + referrer.y, 0),
  };
}

async function umamiDetails(weeks: Week[]): Promise<UmamiDetails> {
  const last = weeks[weeks.length - 1];
  const previous = weeks[weeks.length - 2];
  const all: Week = { start: weeks[0].start, end: last.end, label: '' };
  const optional = (promise: Promise<Metric[]>) => promise.catch(() => [] as Metric[]);
  const [lastPages, previousPages, referrers, previousReferrers, channels, countries, devices, allReferrers] = await Promise.all([
    pages(last), pages(previous), metrics(last, 'referrer'), metrics(previous, 'referrer'),
    // Channel (search, social, direct...) only exists since Umami v3
    optional(metrics(last, 'channel')), metrics(last, 'country', 6), metrics(last, 'device'), metrics(all, 'referrer'),
  ]);
  return {
    pages: lastPages,
    previousPages,
    referrers: groupMetrics(referrers, referrerHost),
    previousReferrers: groupMetrics(previousReferrers, referrerHost),
    channels,
    countries,
    devices,
    aiReferrers: groupMetrics(allReferrers, aiAssistant),
  };
}

// ---------- Search engines ----------

export interface SearchWeek { clicks: number; impressions: number; position: number; days: number }
interface QueryRow { query: string; clicks: number; impressions: number; position: number }


/** Sums daily rows into weeks; position is the impression-weighted average */
export function toWeeks(weeks: Week[], days: { date: string; clicks: number; impressions: number; position?: number }[]): SearchWeek[] {
  return weeks.map((week) => {
    const inWeek = days.filter((day) => day.date >= parisDate(week.start) && day.date <= parisDate(week.end));
    const impressions = inWeek.reduce((sum, day) => sum + day.impressions, 0);
    return {
      clicks: inWeek.reduce((sum, day) => sum + day.clicks, 0),
      impressions,
      position: impressions ? inWeek.reduce((sum, day) => sum + (day.position ?? 0) * day.impressions, 0) / impressions : 0,
      days: inWeek.length,
    };
  });
}

async function gscQuery(token: string, body: object): Promise<{ keys: string[]; clicks: number; impressions: number; position: number }[]> {
  const response = await fetch(`${gscApiUrl}/sites/${encodeURIComponent(gscSite)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    // dataState "all" includes the last days, still provisional, so the latest week is not empty on Monday
    body: JSON.stringify({ dataState: 'all', rowLimit: 25_000, ...body }),
  });
  const json = (await response.json()) as { rows?: { keys: string[]; clicks: number; impressions: number; position: number }[]; error?: { message: string } };
  if (!response.ok) throw new Error(`Search Console query failed (${response.status}): ${json.error?.message ?? ''}`);
  return json.rows ?? [];
}

async function google(weeks: Week[]): Promise<{ weeks: SearchWeek[]; queries: QueryRow[]; previousQueries: QueryRow[]; lastDay: string }> {
  const account = credentials();
  if (!account) throw new Error('pas configuré (secret GSC_SERVICE_ACCOUNT_JSON)');
  const token = await accessToken(account);
  const last = weeks[weeks.length - 1];
  const daily = await gscQuery(token, { startDate: parisDate(weeks[0].start), endDate: parisDate(last.end), dimensions: ['date'] });
  // Queries of the last 4 weeks, compared with the 4 weeks before
  const fourWeeksAgo = weeks[Math.max(0, weeks.length - 4)].start;
  const eightWeeksAgo = weeks[Math.max(0, weeks.length - 8)].start;
  const asQueries = (rows: Awaited<ReturnType<typeof gscQuery>>): QueryRow[] =>
    rows.map((row) => ({ query: row.keys[0], clicks: row.clicks, impressions: row.impressions, position: row.position }));
  const [queries, previousQueries] = await Promise.all([
    gscQuery(token, { startDate: parisDate(fourWeeksAgo), endDate: parisDate(last.end), dimensions: ['query'] }),
    gscQuery(token, { startDate: parisDate(eightWeeksAgo), endDate: parisDate(new Date(fourWeeksAgo.getTime() - 1)), dimensions: ['query'] }),
  ]);
  const days = daily.map((row) => ({ date: row.keys[0], clicks: row.clicks, impressions: row.impressions, position: row.position }));
  return {
    weeks: toWeeks(weeks, days),
    queries: asQueries(queries),
    previousQueries: asQueries(previousQueries),
    lastDay: days.map((day) => day.date).sort().pop() ?? '',
  };
}

async function bing(weeks: Week[]): Promise<SearchWeek[]> {
  const key = process.env['BING_WEBMASTER_API_KEY'];
  if (!key) throw new Error('pas configuré (secret BING_WEBMASTER_API_KEY)');
  const response = await fetch(`${bingApiUrl}/GetRankAndTrafficStats?siteUrl=${encodeURIComponent(bingSite)}&apikey=${encodeURIComponent(key)}`, {
    headers: { accept: 'application/json' },
  });
  const text = await response.text();
  // Never print the URL: it carries the key
  if (!response.ok) throw new Error(`GetRankAndTrafficStats failed (${response.status}): ${text.slice(0, 200)}`);
  const rows = (JSON.parse(text) as { d?: { Date: string; Clicks: number; Impressions: number }[] }).d ?? [];
  const days = rows.map((row) => ({ date: parisDate(new Date(Number(/-?\d+/.exec(row.Date)?.[0]))), clicks: row.Clicks, impressions: row.Impressions }));
  return toWeeks(weeks, days);
}

// ---------- Report ----------

const number = (value: number, digits = 0): string =>
  value.toLocaleString('fr-FR', { maximumFractionDigits: digits, minimumFractionDigits: digits });

/** "+12 %", "−3 %", "=" or "nouveau" */
export function change(current: number, previous: number): string {
  if (current === previous) return '=';
  if (!previous) return 'nouveau';
  const percent = Math.round(((current - previous) / previous) * 100);
  return percent === 0 ? '≈' : `${percent > 0 ? '+' : '−'}${Math.abs(percent)} %`;
}

const BARS = '▁▂▃▄▅▆▇█';
export function sparkline(values: number[]): string {
  const max = Math.max(...values);
  return values.map((value) => (max ? BARS[Math.round((value / max) * (BARS.length - 1))] : BARS[0])).join('');
}

const duration = (seconds: number): string =>
  seconds >= 60 ? `${Math.floor(seconds / 60)} min ${String(Math.round(seconds % 60)).padStart(2, '0')} s` : `${Math.round(seconds)} s`;

const escape = (text: string): string => text.replace(/\|/g, '\\|').replace(/[<>]/g, '');

function rankedTable(title: string, current: Metric[], previous: Metric[], limit: number): string[] {
  if (!current.length) return [`**${title}** : aucune donnée cette semaine.`, ''];
  const before = new Map(previous.map((metric) => [metric.x, metric.y]));
  return [
    `**${title}**`, '',
    '| | Cette semaine | Semaine d\'avant | Évolution |', '|---|---:|---:|---:|',
    ...current.slice(0, limit).map((metric) =>
      `| ${escape(metric.x || '(direct)')} | ${number(metric.y)} | ${number(before.get(metric.x) ?? 0)} | ${change(metric.y, before.get(metric.x) ?? 0)} |`),
    '',
  ];
}

export interface Report {
  generatedAt: string;
  weeks: { label: string; start: string; end: string }[];
  umami?: { weeks: UmamiWeek[]; details: UmamiDetails };
  google?: Awaited<ReturnType<typeof google>>;
  bing?: SearchWeek[];
  errors: Record<string, string>;
}

export function markdown(report: Report): string {
  const { weeks, umami: u, google: g, bing: b, errors } = report;
  const lastIndex = weeks.length - 1;
  const lines: string[] = [`## Activité du site, semaine du ${weeks[lastIndex].label}`, ''];

  // Key figures: last week against the week before
  const rows: [string, number[], (value: number) => string][] = [];
  if (u) {
    rows.push(['Visiteurs', u.weeks.map((w) => w.visitors), (v) => number(v)]);
    rows.push(['Visites', u.weeks.map((w) => w.visits), (v) => number(v)]);
    rows.push(['Pages vues', u.weeks.map((w) => w.pageviews), (v) => number(v)]);
    rows.push(['Durée moyenne d\'une visite', u.weeks.map((w) => (w.visits ? w.totaltime / w.visits : 0)), duration]);
    rows.push(['Visites d\'une seule page', u.weeks.map((w) => (w.visits ? (w.bounces / w.visits) * 100 : 0)), (v) => `${number(v)} %`]);
    rows.push(['Formulaires de contact envoyés', u.weeks.map((w) => w.contactForms), (v) => number(v)]);
    rows.push(['Visites venant d\'assistants IA', u.weeks.map((w) => w.aiVisits), (v) => number(v)]);
  }
  if (g) {
    rows.push(['Google : affichages dans les résultats', g.weeks.map((w) => w.impressions), (v) => number(v)]);
    rows.push(['Google : clics', g.weeks.map((w) => w.clicks), (v) => number(v)]);
    rows.push(['Google : position moyenne', g.weeks.map((w) => w.position), (v) => (v ? number(v, 1) : '–')]);
  }
  if (b) {
    rows.push(['Bing : affichages', b.map((w) => w.impressions), (v) => number(v)]);
    rows.push(['Bing : clics', b.map((w) => w.clicks), (v) => number(v)]);
  }
  if (rows.length) {
    lines.push(
      `| | ${weeks[lastIndex].label} | ${weeks[lastIndex - 1].label} | Évolution | ${weeks.length} semaines |`,
      '|---|---:|---:|---:|:---:|',
      ...rows.map(([label, values, format]) =>
        `| ${label} | ${format(values[lastIndex])} | ${format(values[lastIndex - 1])} | ${label.includes('position') ? '' : change(Math.round(values[lastIndex]), Math.round(values[lastIndex - 1]))} | ${sparkline(label.includes('position') ? values.map((v) => (v ? 100 - v : 0)) : values)} |`),
      '',
    );
    if (g) lines.push(`Google : chiffres des derniers jours encore provisoires (données jusqu'au ${g.lastDay || '–'}). Position : 1 = premier résultat, plus bas c'est mieux.`, '');
  }

  // Week by week
  if (rows.length) {
    lines.push('### Semaine par semaine', '', `| Semaine | ${[u && 'Visiteurs', u && 'Pages vues', u && 'Contacts', g && 'Google affichages', g && 'Google clics', b && 'Bing affichages'].filter(Boolean).join(' | ')} |`);
    const columns = [u, u, u, g, g, b].filter(Boolean).length;
    lines.push(`|---|${'---:|'.repeat(columns)}`);
    weeks.forEach((week, index) => {
      const cells = [
        u && number(u.weeks[index].visitors), u && number(u.weeks[index].pageviews), u && number(u.weeks[index].contactForms),
        g && number(g.weeks[index].impressions), g && number(g.weeks[index].clicks), b && number(b[index].impressions),
      ].filter((cell) => cell !== undefined);
      lines.push(`| ${week.label} | ${cells.join(' | ')} |`);
    });
    lines.push('');
  }

  if (u) {
    const d = u.details;
    lines.push('### Ce que les visiteurs regardent', '', ...rankedTable('Pages les plus vues', d.pages, d.previousPages, 10));
    lines.push('### D\'où ils viennent', '', ...rankedTable('Sites d\'origine (hors accès direct)', d.referrers, d.previousReferrers, 10));
    if (d.channels.length) lines.push(`**Canaux** : ${d.channels.map((c) => `${escape(c.x)} ${number(c.y)}`).join(' · ')}`, '');
    lines.push(
      `**Assistants IA sur ${weeks.length} semaines** : ${d.aiReferrers.length ? d.aiReferrers.map((a) => `${a.x} ${number(a.y)}`).join(' · ') : 'aucune visite pour l\'instant'}`, '',
      `**Pays** : ${d.countries.map((c) => `${escape(c.x)} ${number(c.y)}`).join(' · ') || '–'}`, '',
      `**Appareils** : ${d.devices.map((c) => `${escape(c.x)} ${number(c.y)}`).join(' · ') || '–'}`, '',
    );
  }

  if (g) {
    const before = new Map(g.previousQueries.map((q) => [q.query, q]));
    const top = [...g.queries].sort((a, b) => b.impressions - a.impressions).slice(0, 12);
    lines.push('### Recherches Google (4 dernières semaines)', '');
    if (top.length) {
      lines.push('| Recherche | Affichages | Clics | Position | 4 semaines avant |', '|---|---:|---:|---:|---|');
      for (const q of top) {
        const old = before.get(q.query);
        lines.push(`| ${escape(q.query)} | ${number(q.impressions)} | ${number(q.clicks)} | ${number(q.position, 1)} | ${old ? `${number(old.impressions)} affichages, position ${number(old.position, 1)}` : 'nouvelle'} |`);
      }
      const fresh = g.queries.filter((q) => !before.has(q.query)).length;
      lines.push('', `${number(g.queries.length)} recherches différentes, dont ${number(fresh)} nouvelles par rapport aux 4 semaines d'avant.`, '');
    } else {
      lines.push('Aucune recherche enregistrée sur la période.', '');
    }
  }

  const missing = Object.entries(errors);
  if (missing.length) {
    lines.push('### Sources non disponibles', '', ...missing.map(([source, error]) => `- ${source} : ${escape(error)}`), '');
  }
  lines.push(`_Rapport généré le ${parisDate(new Date(report.generatedAt))}. Semaines du lundi au dimanche, heure de Paris._`);
  return lines.join('\n');
}

async function main(): Promise<void> {
  const weekCount = Math.max(2, Number(arg('--weeks', '8')));
  const today = arg('--end', parisDate(new Date()));
  const weeks = lastWeeks(today, weekCount);
  const report: Report = {
    generatedAt: new Date().toISOString(),
    weeks: weeks.map((week) => ({ label: week.label, start: week.start.toISOString(), end: week.end.toISOString() })),
    errors: {},
  };

  const fail = (source: string) => (error: unknown) => {
    report.errors[source] = error instanceof Error ? error.message : String(error);
    console.error(`${source}: ${report.errors[source]}`);
  };
  await Promise.all([
    (process.env['UMAMI_API_KEY']
      ? Promise.all([Promise.all(weeks.map(umamiWeek)), umamiDetails(weeks)]).then(([w, details]) => { report.umami = { weeks: w, details }; })
      : Promise.reject(new Error('pas configuré (secret UMAMI_API_KEY)'))).catch(fail('Umami')),
    google(weeks).then((data) => { report.google = data; }).catch(fail('Google Search Console')),
    bing(weeks).then((data) => { report.bing = data; }).catch(fail('Bing Webmaster Tools')),
  ]);

  const text = markdown(report);
  const markdownOut = process.argv.includes('--markdown') ? arg('--markdown', '') : '';
  const jsonOut = process.argv.includes('--json') ? arg('--json', '') : '';
  if (markdownOut) writeFileSync(markdownOut, `${text}\n`);
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 2));
  if (!markdownOut) console.log(text);
  console.log(`Weeks ${weeks[0].label} → ${weeks[weeks.length - 1].label}; sources: ${['umami', 'google', 'bing'].filter((s) => s in report).join(', ') || 'none'}`);

  // Fails only when a source that is set up could not be read, so a missing key alone keeps the job green
  const broken = Object.values(report.errors).filter((error) => !error.startsWith('pas configuré'));
  if (broken.length) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
