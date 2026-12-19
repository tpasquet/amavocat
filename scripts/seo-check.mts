/**
 * SEO checks on the prerendered production build (run `npm run build:prod` first).
 *
 * Reads every prerendered page in dist/amavocat-app/browser/_pages plus robots.txt and sitemap.xml, and reports:
 * - errors: things that hurt indexing or break the bar's ethics rules (missing/duplicate title, wrong
 *   canonical, broken hreflang, invalid JSON-LD, broken internal link, page missing from the sitemap...)
 * - warnings: things worth fixing but not blocking (title/description length, image without size...)
 *
 * Exits with code 1 when there is at least one error, so it can gate a pull request.
 * Usage: node scripts/seo-check.mts [--json report.json]
 *
 * Runs with Node's built-in TypeScript support (Node 22.18+).
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, type HTMLElement } from 'node-html-parser';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist', 'amavocat-app', 'browser');
/** Prerendered pages are moved here after the build (scripts/move-prerendered.mts); /fr/contact is served from _pages/fr/contact/. */
const pagesDir = join(distDir, '_pages');
const origin = 'https://aureliemanier-avocat.fr';
const locales = ['fr', 'en'];
const defaultLocale = 'fr';

/** Google cuts titles around 600px (~60 chars) and descriptions around 920px (~155-160 chars). */
const limits = { titleMin: 25, titleMax: 65, descriptionMin: 70, descriptionMax: 160 };

/**
 * French bar rules (RIN art. 10.6): "spécialiste/spécialisé" is reserved for lawyers holding a specialisation
 * certificate. The site must say "domaines d'intervention" / "practice areas" instead.
 */
const forbiddenWords = [/sp[ée]cialis/i, /sp[ée]cialit[ée]/i, /speciali[sz]/i];

type Level = 'error' | 'warning';
interface Issue {
  level: Level;
  page: string;
  rule: string;
  message: string;
}

const issues: Issue[] = [];
const report = (level: Level, page: string, rule: string, message: string): void => {
  issues.push({ level, page, rule, message });
};

/** Every prerendered page, as its public path (/fr/contact). */
function findPages(dir: string): string[] {
  const pages: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      pages.push(...findPages(full));
    } else if (entry === 'index.html') {
      pages.push('/' + relative(pagesDir, dir).split('\\').join('/'));
    }
  }
  return pages;
}

const normalise = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, '') : path);

/** Does a site path resolve to a prerendered page or a static file? */
function resolves(path: string, pages: Set<string>): boolean {
  const clean = normalise(decodeURIComponent(path.split(/[?#]/)[0]));
  if (clean === '/' || pages.has(clean)) return true;
  const file = join(distDir, clean);
  return existsSync(file) && statSync(file).isFile();
}

const meta = (doc: HTMLElement, selector: string): string | undefined =>
  doc.querySelector(selector)?.getAttribute('content')?.trim();

/** Visible text only: scripts, styles and JSON-LD are left out. */
function visibleText(doc: HTMLElement): string {
  const body = doc.querySelector('body')?.clone() as HTMLElement | undefined;
  if (!body) return '';
  body.querySelectorAll('script, style, noscript').forEach((node) => node.remove());
  return body.textContent.replace(/\s+/g, ' ');
}

/** Image dimensions read from the file header (JPEG, PNG, WebP), without any dependency. */
function imageSize(file: string): { width: number; height: number } | undefined {
  const buf = readFileSync(file);
  if (buf.subarray(1, 4).toString() === 'PNG') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') {
    const chunk = buf.subarray(12, 16).toString();
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset < buf.length) {
      const marker = buf[offset + 1];
      const length = buf.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      offset += 2 + length;
    }
  }
  return undefined;
}

interface PageInfo {
  title?: string;
  description?: string;
  canonical?: string;
  alternates: Map<string, string>;
}

function checkPage(path: string, pages: Set<string>): PageInfo {
  const html = readFileSync(join(pagesDir, path, 'index.html'), 'utf8');
  const doc = parse(html, { comment: false });
  const locale = path.split('/')[1];
  const url = origin + path;

  // Language
  const lang = doc.querySelector('html')?.getAttribute('lang');
  if (lang !== locale) report('error', path, 'html-lang', `<html lang="${lang}"> does not match the URL locale "${locale}"`);

  // Title
  const titles = doc.querySelectorAll('head title');
  const title = titles[0]?.textContent.trim();
  if (titles.length !== 1 || !title) report('error', path, 'title', `expected one non-empty <title>, found ${titles.length}`);
  else if (title.length > limits.titleMax) report('warning', path, 'title-length', `title is ${title.length} chars (max ${limits.titleMax}): "${title}"`);
  else if (title.length < limits.titleMin) report('warning', path, 'title-length', `title is ${title.length} chars (min ${limits.titleMin}): "${title}"`);

  // Description
  const descriptions = doc.querySelectorAll('meta[name="description"]');
  const description = descriptions[0]?.getAttribute('content')?.trim();
  if (descriptions.length !== 1 || !description) report('error', path, 'description', `expected one meta description, found ${descriptions.length}`);
  else if (description.length > limits.descriptionMax) report('warning', path, 'description-length', `description is ${description.length} chars (max ${limits.descriptionMax})`);
  else if (description.length < limits.descriptionMin) report('warning', path, 'description-length', `description is ${description.length} chars (min ${limits.descriptionMin})`);

  // Robots
  const robots = meta(doc, 'meta[name="robots"]');
  if (robots && /noindex/i.test(robots)) report('error', path, 'robots', `page is noindex ("${robots}") but is prerendered and in the sitemap`);

  // Canonical
  const canonicals = doc.querySelectorAll('link[rel="canonical"]');
  const canonical = canonicals[0]?.getAttribute('href');
  if (canonicals.length !== 1) report('error', path, 'canonical', `expected one canonical, found ${canonicals.length}`);
  else if (canonical !== url) report('error', path, 'canonical', `canonical "${canonical}" should be "${url}"`);

  // hreflang
  const alternates = new Map<string, string>();
  for (const link of doc.querySelectorAll('link[rel="alternate"][hreflang]')) {
    const hreflang = link.getAttribute('hreflang')!;
    const href = link.getAttribute('href') ?? '';
    if (alternates.has(hreflang)) report('error', path, 'hreflang', `hreflang "${hreflang}" is declared twice`);
    alternates.set(hreflang, href);
    if (!href.startsWith(origin + '/')) report('error', path, 'hreflang', `hreflang "${hreflang}" must be an absolute URL on ${origin}: "${href}"`);
    else if (!pages.has(normalise(href.slice(origin.length)))) report('error', path, 'hreflang', `hreflang "${hreflang}" points to a page that is not prerendered: ${href}`);
  }
  for (const expected of [...locales, 'x-default']) {
    if (!alternates.has(expected)) report('error', path, 'hreflang', `missing hreflang "${expected}"`);
  }
  if (alternates.get(locale) && alternates.get(locale) !== url) report('error', path, 'hreflang', `hreflang "${locale}" should point to the page itself (${url})`);

  // Open Graph / social sharing
  const ogUrl = meta(doc, 'meta[property="og:url"]');
  if (!meta(doc, 'meta[property="og:title"]')) report('warning', path, 'og', 'missing og:title');
  if (!meta(doc, 'meta[property="og:description"]')) report('warning', path, 'og', 'missing og:description');
  if (ogUrl !== url) report('warning', path, 'og', `og:url "${ogUrl}" should be "${url}"`);
  const ogImage = meta(doc, 'meta[property="og:image"]');
  if (!ogImage) report('warning', path, 'og-image', 'missing og:image');
  else if (!ogImage.startsWith(origin + '/')) report('warning', path, 'og-image', `og:image is not on ${origin}: ${ogImage}`);
  else {
    const file = join(distDir, ogImage.slice(origin.length));
    if (!existsSync(file)) report('error', path, 'og-image', `og:image file not found in the build: ${ogImage}`);
    else {
      const size = imageSize(file);
      if (size && Math.abs(size.width / size.height - 1.91) > 0.1) {
        report('warning', path, 'og-image', `og:image is ${size.width}x${size.height}; social networks expect 1200x630 (1.91:1) and will crop it`);
      }
    }
  }

  // Headings
  const h1 = doc.querySelectorAll('h1');
  if (h1.length !== 1) report('error', path, 'h1', `expected exactly one <h1>, found ${h1.length}`);
  let previous = 1;
  for (const heading of doc.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const level = Number(heading.tagName[1]);
    if (level > previous + 1) report('warning', path, 'heading-order', `<${heading.tagName.toLowerCase()}> "${heading.textContent.trim().slice(0, 40)}" skips a level after <h${previous}>`);
    previous = level;
  }

  // Images
  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    if (img.getAttribute('alt') === undefined) report('error', path, 'img-alt', `image without alt: ${src}`);
    if (!img.getAttribute('width') || !img.getAttribute('height')) report('warning', path, 'img-size', `image without width/height (layout shift): ${src}`);
  }

  // Structured data
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(script.textContent);
      if (!data['@context']) report('error', path, 'json-ld', 'JSON-LD block without @context');
    } catch (error) {
      report('error', path, 'json-ld', `invalid JSON-LD: ${(error as Error).message}`);
    }
  }
  if (!doc.querySelector('script[type="application/ld+json"]')) report('warning', path, 'json-ld', 'no structured data on this page');

  // Internal links
  for (const a of doc.querySelectorAll('a[href]')) {
    let href = a.getAttribute('href')!;
    if (href.startsWith(origin)) href = href.slice(origin.length) || '/';
    if (!href.startsWith('/') || href.startsWith('//')) continue;
    if (!resolves(href, pages)) report('error', path, 'broken-link', `internal link to a missing page: ${href}`);
    else if (href.split(/[?#]/)[0].length > 1 && href.split(/[?#]/)[0].endsWith('/')) report('warning', path, 'link-slash', `link with a trailing slash (redirect or duplicate): ${href}`);
  }

  // Bar ethics wording
  const text = visibleText(doc) + ' ' + (title ?? '') + ' ' + (description ?? '');
  for (const word of forbiddenWords) {
    const match = text.match(new RegExp(`.{0,40}${word.source}.{0,40}`, 'i'));
    if (match) report('error', path, 'ethics-wording', `"spécialisé/specialized" is reserved to certified specialists: "…${match[0].trim()}…"`);
  }
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    if (forbiddenWords.some((word) => word.test(script.textContent))) report('error', path, 'ethics-wording', 'JSON-LD uses "specialist/specialized"');
  }

  return { title, description, canonical, alternates };
}

function checkSitemap(pages: Set<string>): void {
  const file = join(distDir, 'sitemap.xml');
  if (!existsSync(file)) {
    report('error', '/sitemap.xml', 'sitemap', 'sitemap.xml is missing from the build');
    return;
  }
  const xml = readFileSync(file, 'utf8');
  const locs = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1]);
  const listed = new Set<string>();
  for (const loc of locs) {
    if (!loc.startsWith(origin + '/')) {
      report('error', '/sitemap.xml', 'sitemap', `URL not on ${origin}: ${loc}`);
      continue;
    }
    const path = normalise(loc.slice(origin.length));
    if (listed.has(path)) report('warning', '/sitemap.xml', 'sitemap', `URL listed twice: ${loc}`);
    listed.add(path);
    if (!pages.has(path)) report('error', '/sitemap.xml', 'sitemap', `URL is not a prerendered page: ${loc}`);
  }
  for (const page of pages) {
    if (!listed.has(page)) report('error', page, 'sitemap', 'prerendered page missing from sitemap.xml');
  }
  const today = new Date().toISOString().slice(0, 10);
  for (const [, date] of xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)) {
    if (date.slice(0, 10) > today) report('warning', '/sitemap.xml', 'sitemap', `lastmod in the future: ${date}`);
  }

  const robotsFile = join(distDir, 'robots.txt');
  if (!existsSync(robotsFile)) report('error', '/robots.txt', 'robots', 'robots.txt is missing from the build');
  else {
    const robots = readFileSync(robotsFile, 'utf8');
    if (!robots.includes(`Sitemap: ${origin}/sitemap.xml`)) report('error', '/robots.txt', 'robots', 'robots.txt does not point to the sitemap');
  }
}

/** Search and AI answer engines read robots.txt by user agent: none of these may be blocked. */
const crawlers = ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Applebot'];

function checkAiReadiness(pages: Set<string>): void {
  const robotsFile = join(distDir, 'robots.txt');
  if (existsSync(robotsFile)) {
    // Group the rules by user agent and flag any group naming one of the crawlers (or *) that disallows the site
    // Consecutive User-agent lines open a group; the rules that follow belong to it until the next User-agent
    const groups: { agents: string[]; disallowAll: boolean }[] = [];
    let current: { agents: string[]; disallowAll: boolean } | undefined;
    let inRules = false;
    for (const raw of readFileSync(robotsFile, 'utf8').split('\n')) {
      const line = raw.replace(/#.*/, '').trim();
      const separator = line.indexOf(':');
      if (separator < 0) continue;
      const field = line.slice(0, separator).trim().toLowerCase();
      const value = line.slice(separator + 1).trim();
      if (field === 'user-agent') {
        if (!current || inRules) {
          current = { agents: [], disallowAll: false };
          groups.push(current);
          inRules = false;
        }
        current.agents.push(value.toLowerCase());
      } else if (current && (field === 'disallow' || field === 'allow')) {
        inRules = true;
        if (field === 'disallow' && value === '/') current.disallowAll = true;
      }
    }
    for (const crawler of crawlers) {
      const own = groups.find((g) => g.agents.includes(crawler.toLowerCase()));
      const group = own ?? groups.find((g) => g.agents.includes('*'));
      if (group?.disallowAll) report('error', '/robots.txt', 'ai-crawlers', `robots.txt blocks ${crawler} (search or AI assistant crawler)`);
    }
  }

  const llmsFile = join(distDir, 'llms.txt');
  if (!existsSync(llmsFile)) {
    report('warning', '/llms.txt', 'llms-txt', 'no llms.txt (a plain summary of the site for AI assistants)');
    return;
  }
  const llms = readFileSync(llmsFile, 'utf8');
  if (!/^# .+/m.test(llms)) report('error', '/llms.txt', 'llms-txt', 'llms.txt must start with a "# Title" line');
  for (const [, url] of llms.matchAll(/\]\((https:\/\/[^)\s]+)\)/g)) {
    if (!url.startsWith(origin)) continue;
    const path = normalise(url.slice(origin.length) || '/');
    if (!pages.has(path)) report('error', '/llms.txt', 'llms-txt', `links to a page that is not prerendered: ${url}`);
  }
  for (const forbidden of forbiddenWords) {
    if (forbidden.test(llms)) report('error', '/llms.txt', 'ethics-wording', 'llms.txt uses "spécialiste/spécialisé"');
  }
}

function main(): void {
  if (!existsSync(pagesDir)) {
    console.error(`No prerendered pages in ${relative(root, pagesDir)}. Run "npm run build:prod" first.`);
    process.exit(2);
  }
  const pages = new Set(findPages(pagesDir).filter((path) => locales.includes(path.split('/')[1])));
  const infos = new Map<string, PageInfo>();
  for (const page of [...pages].sort()) infos.set(page, checkPage(page, pages));

  // hreflang must be reciprocal: if /fr/x says en = /en/x, then /en/x must say fr = /fr/x
  for (const [page, info] of infos) {
    for (const locale of locales) {
      const target = info.alternates.get(locale);
      if (!target?.startsWith(origin)) continue;
      const back = infos.get(normalise(target.slice(origin.length)))?.alternates.get(page.split('/')[1]);
      if (back && back !== origin + page) report('error', page, 'hreflang', `not reciprocal: ${target} points back to ${back}`);
    }
    const xDefault = info.alternates.get('x-default');
    const expected = info.alternates.get(defaultLocale);
    if (xDefault && expected && xDefault !== expected) report('warning', page, 'hreflang', `x-default (${xDefault}) differs from the ${defaultLocale} version (${expected})`);
  }

  // Duplicates across pages
  for (const field of ['title', 'description'] as const) {
    const seen = new Map<string, string>();
    for (const [page, info] of infos) {
      const value = info[field];
      if (!value) continue;
      if (seen.has(value)) report('error', page, `duplicate-${field}`, `same ${field} as ${seen.get(value)}`);
      else seen.set(value, page);
    }
  }

  checkSitemap(pages);
  checkAiReadiness(pages);

  const errors = issues.filter((issue) => issue.level === 'error');
  const warnings = issues.filter((issue) => issue.level === 'warning');
  const byPage = Map.groupBy(issues, (issue) => issue.page);
  for (const [page, list] of [...byPage].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`\n${page}`);
    for (const issue of list) console.log(`  ${issue.level === 'error' ? '✗' : '!'} [${issue.rule}] ${issue.message}`);
  }
  console.log(`\nSEO check: ${pages.size} pages, ${errors.length} error(s), ${warnings.length} warning(s)`);

  const jsonIndex = process.argv.indexOf('--json');
  if (jsonIndex > -1 && process.argv[jsonIndex + 1]) {
    writeFileSync(process.argv[jsonIndex + 1], JSON.stringify({ pages: [...pages], issues }, null, 2));
  }
  process.exit(errors.length > 0 ? 1 : 0);
}

main();
