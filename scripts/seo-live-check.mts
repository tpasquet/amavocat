/**
 * SEO checks on the live site: what only the real server (Apache on Alwaysdata) can show.
 *
 * - http:// and www. redirect with a single 301 to https://aureliemanier-avocat.fr
 * - unknown URLs answer 404 (not 200 + client-side redirect, which Google treats as a "soft 404")
 * - robots.txt and sitemap.xml are served, and every sitemap URL answers 200 with a matching canonical
 * - HTML, JS and CSS are compressed, and hashed bundles are cached long-term
 * - HTTPS sends Strict-Transport-Security
 * - search and AI crawlers (Googlebot, Bingbot, OAI-SearchBot, ClaudeBot, PerplexityBot...) are not blocked
 *
 * Exits with code 1 when there is at least one error. Usage: node scripts/seo-live-check.mts [origin]
 * Runs with Node's built-in TypeScript support (Node 22.18+).
 */
const origin = (process.argv[2] ?? 'https://aureliemanier-avocat.fr').replace(/\/$/, '');
const host = new URL(origin).host;

type Level = 'error' | 'warning';
const results: { level: Level | 'ok'; check: string; message: string }[] = [];
const ok = (check: string, message: string): void => void results.push({ level: 'ok', check, message });
const fail = (level: Level, check: string, message: string): void => void results.push({ level, check, message });

const request = (url: string, init: RequestInit = {}): Promise<Response> =>
  fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...init });

/** Follows redirects by hand to report every hop. */
async function redirectChain(url: string): Promise<{ status: number; url: string }[]> {
  const chain: { status: number; url: string }[] = [];
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    const response = await request(current, { method: 'HEAD' });
    chain.push({ status: response.status, url: current });
    const location = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !location) break;
    current = new URL(location, current).href;
  }
  return chain;
}

/** fetch() hides the real reason (DNS, TLS, refused) in error.cause. */
const reason = (error: unknown): string => {
  const cause = (error as { cause?: { code?: string; message?: string } }).cause;
  return [(error as Error).message, cause?.code ?? cause?.message].filter(Boolean).join(': ');
};

const describe = (chain: { status: number; url: string }[]): string => chain.map((hop) => `${hop.url} (${hop.status})`).join(' → ');

async function checkRedirects(): Promise<void> {
  const target = `${origin}/fr`;
  const variants = [`http://${host}/fr`, `http://www.${host}/fr`, `https://www.${host}/fr`];
  for (const url of variants) {
    try {
      const chain = await redirectChain(url);
      const last = chain.at(-1)!;
      if (last.url !== target || last.status !== 200) fail('error', 'redirect', `${url} does not end on ${target}: ${describe(chain)}`);
      else if (chain.length > 2) fail('warning', 'redirect', `${url} takes ${chain.length - 1} redirects (one is enough): ${describe(chain)}`);
      else if (chain[0].status !== 301 && chain[0].status !== 308) fail('warning', 'redirect', `${url} redirects with ${chain[0].status}, should be a permanent 301`);
      else ok('redirect', `${url} → ${target} (${chain[0].status})`);
    } catch (error) {
      fail('error', 'redirect', `${url} cannot be reached: ${reason(error)}`);
    }
  }

  // Trailing slash: one form must redirect to the other, or both must declare the same canonical
  const slash = await redirectChain(`${origin}/fr/contact/`);
  const end = slash.at(-1)!;
  if (end.url === `${origin}/fr/contact` && end.status === 200) ok('trailing-slash', '/fr/contact/ redirects to /fr/contact');
  else if (end.status === 200) fail('warning', 'trailing-slash', `/fr/contact/ answers 200 without redirect (duplicate URL, only the canonical protects it): ${describe(slash)}`);
  else fail('error', 'trailing-slash', `/fr/contact/ ends on ${end.status}: ${describe(slash)}`);
}

async function checkNotFound(): Promise<void> {
  for (const path of ['/cette-page-n-existe-pas', '/fr/cette-page-n-existe-pas']) {
    const response = await request(origin + path);
    if (response.status === 404 || response.status === 410) ok('404', `${path} answers ${response.status}`);
    else fail('error', '404', `${path} answers ${response.status} instead of 404 (soft 404: Google may index error pages)`);
  }
}

async function checkRobotsAndSitemap(): Promise<void> {
  const robots = await request(`${origin}/robots.txt`);
  const robotsText = await robots.text();
  if (robots.status !== 200) fail('error', 'robots', `robots.txt answers ${robots.status}`);
  else if (!robotsText.includes(`Sitemap: ${origin}/sitemap.xml`)) fail('error', 'robots', 'robots.txt does not point to the sitemap');
  else ok('robots', 'robots.txt served and points to the sitemap');

  const sitemap = await request(`${origin}/sitemap.xml`);
  if (sitemap.status !== 200) {
    fail('error', 'sitemap', `sitemap.xml answers ${sitemap.status}`);
    return;
  }
  const type = sitemap.headers.get('content-type') ?? '';
  if (!/xml/.test(type)) fail('warning', 'sitemap', `sitemap.xml is served as "${type}", expected application/xml`);
  const locs = [...(await sitemap.text()).matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1]);
  ok('sitemap', `sitemap.xml lists ${locs.length} URL(s)`);

  for (const loc of locs) {
    const response = await request(loc).catch((error: Error) => error);
    if (response instanceof Error) {
      fail('error', 'sitemap-url', `${loc} cannot be reached: ${reason(response)}`);
      continue;
    }
    if (response.status !== 200) {
      fail('error', 'sitemap-url', `${loc} answers ${response.status}`);
      continue;
    }
    const html = await response.text();
    const canonical = html.match(/<link[^>]+rel="canonical"[^>]*href="([^"]+)"/)?.[1] ?? html.match(/<link[^>]+href="([^"]+)"[^>]*rel="canonical"/)?.[1];
    if (canonical !== loc) fail('error', 'sitemap-url', `${loc} declares canonical "${canonical}"`);
    const robotsHeader = response.headers.get('x-robots-tag');
    if (robotsHeader && /noindex/i.test(robotsHeader)) fail('error', 'sitemap-url', `${loc} sends X-Robots-Tag: ${robotsHeader}`);
  }
  if (!results.some((r) => r.check === 'sitemap-url')) ok('sitemap-url', `all ${locs.length} sitemap URLs answer 200 with a matching canonical`);
}

async function checkHeaders(): Promise<void> {
  const page = await request(`${origin}/fr`, { headers: { 'accept-encoding': 'br, gzip' } });
  const html = await page.text();
  const encoding = page.headers.get('content-encoding');
  if (encoding) ok('compression', `HTML compressed (${encoding})`);
  else fail('warning', 'compression', 'HTML is not compressed (gzip/brotli)');

  const hsts = page.headers.get('strict-transport-security');
  if (hsts) ok('hsts', `Strict-Transport-Security: ${hsts}`);
  else fail('warning', 'hsts', 'no Strict-Transport-Security header');

  const assets = [...html.matchAll(/(?:src|href)="\/?((?:main|chunk|polyfills|styles)-[A-Z0-9]+\.(?:js|css))"/g)].map((m) => m[1]);
  for (const asset of [...new Set(assets)].slice(0, 3)) {
    const response = await request(`${origin}/${asset}`, { method: 'HEAD', headers: { 'accept-encoding': 'br, gzip' } });
    if (!response.headers.get('content-encoding')) fail('warning', 'compression', `${asset} is not compressed`);
    const cache = response.headers.get('cache-control') ?? '';
    const maxAge = Number(cache.match(/max-age=(\d+)/)?.[1] ?? 0);
    if (maxAge < 30 * 24 * 3600) fail('warning', 'cache', `${asset} (hashed name) is cached for ${maxAge}s ("${cache}"); it can be cached for a year, immutable`);
  }
  if (assets.length && !results.some((r) => r.check === 'cache' || (r.check === 'compression' && r.level !== 'ok'))) {
    ok('cache', 'bundles compressed and cached long-term');
  }
}

/**
 * Some hosts and firewalls block AI crawlers by user agent: the site would then be invisible in ChatGPT, Claude
 * or Perplexity answers whatever robots.txt says. Each one must get the page and the llms.txt summary.
 */
async function checkCrawlerAccess(): Promise<void> {
  const agents: Record<string, string> = {
    Googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    Bingbot: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'OAI-SearchBot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
    GPTBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot',
    ClaudeBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    PerplexityBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  };
  const blocked: string[] = [];
  for (const [name, agent] of Object.entries(agents)) {
    for (const path of ['/fr', '/llms.txt']) {
      const response = await request(origin + path, { headers: { 'user-agent': agent } }).catch((error: Error) => error);
      if (response instanceof Error || response.status !== 200) {
        blocked.push(`${name} ${path} (${response instanceof Error ? reason(response) : response.status})`);
      }
    }
  }
  if (blocked.length) fail('error', 'crawlers', `blocked for: ${blocked.join(', ')}`);
  else ok('crawlers', `${Object.keys(agents).join(', ')} get /fr and /llms.txt`);
}

async function main(): Promise<void> {
  for (const check of [checkRedirects, checkNotFound, checkRobotsAndSitemap, checkHeaders, checkCrawlerAccess]) {
    try {
      await check();
    } catch (error) {
      fail('error', check.name, `check crashed: ${reason(error)}`);
    }
  }
  const icon = { ok: '✓', warning: '!', error: '✗' };
  for (const result of results) console.log(`${icon[result.level]} [${result.check}] ${result.message}`);
  const errors = results.filter((r) => r.level === 'error').length;
  const warnings = results.filter((r) => r.level === 'warning').length;
  console.log(`\nLive SEO check of ${origin}: ${errors} error(s), ${warnings} warning(s)`);
  process.exit(errors > 0 ? 1 : 0);
}

await main();
