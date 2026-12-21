/**
 * Tells IndexNow search engines (Bing, which feeds ChatGPT and Copilot, Yandex, Seznam, Naver...) which pages
 * changed in a deploy, so they recrawl them within hours instead of weeks. Free, no account.
 *
 * The key is public by design: it is the file src/<key>.txt, served at the site root, which proves the site
 * owns the submissions.
 *
 * Two steps around the upload, in the deploy workflow:
 *   node scripts/indexnow.mts prepare [--live https://aureliemanier-avocat.fr]
 *     Fingerprints the content of every sitemap URL in the build (title, description, canonical and <main> text,
 *     so a new JS bundle name alone does not count as a change), writes dist/.../indexnow.json, compares it with
 *     the one currently live and writes the changed URLs to indexnow-changed.txt (all of them on the first run).
 *   node scripts/indexnow.mts submit
 *     Sends indexnow-changed.txt to https://api.indexnow.org/indexnow. Never fails the deploy: errors are warnings.
 *
 * Runs with Node's built-in TypeScript support (Node 22.18+).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'node-html-parser';

const dist = 'dist/amavocat-app/browser';
const host = 'aureliemanier-avocat.fr';
const changedFile = 'indexnow-changed.txt';
const endpoint = process.env['INDEXNOW_ENDPOINT'] ?? 'https://api.indexnow.org/indexnow';

const arg = (name: string, fallback: string): string =>
  process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback;

const keyFile = readdirSync('src').find((file) => /^[a-f0-9]{32}\.txt$/.test(file));
if (!keyFile) throw new Error('No IndexNow key file (src/<32 hex chars>.txt)');
const key = keyFile.slice(0, -4);

/** Fingerprint of what a search engine indexes on a page. */
function fingerprint(path: string): string {
  const root = parse(readFileSync(path, 'utf8'));
  const main = root.querySelector('main');
  main?.querySelectorAll('script, style').forEach((node) => node.remove());
  const parts = [
    root.querySelector('title')?.text ?? '',
    root.querySelector('meta[name="description"]')?.getAttribute('content') ?? '',
    root.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? '',
    (main?.innerHTML ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
  ];
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
}

async function prepare(): Promise<void> {
  const live = arg('--live', `https://${host}`);
  const sitemap = readFileSync(join(dist, 'sitemap.xml'), 'utf8');
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const current: Record<string, string> = {};
  for (const url of urls) {
    const file = join(dist, '_pages', new URL(url).pathname, 'index.html');
    if (existsSync(file)) current[url] = fingerprint(file);
    else console.warn(`::warning::No prerendered page for ${url}`);
  }
  writeFileSync(join(dist, 'indexnow.json'), JSON.stringify(current, null, 2));

  let previous: Record<string, string> = {};
  try {
    const response = await fetch(`${live}/indexnow.json`);
    if (response.ok) previous = (await response.json()) as Record<string, string>;
  } catch (error) {
    console.warn(`Could not read the live indexnow.json (${(error as Error).message}): every URL counts as changed`);
  }
  const changed = Object.keys(current).filter((url) => current[url] !== previous[url]);
  writeFileSync(changedFile, changed.join('\n'));
  console.log(`${changed.length}/${Object.keys(current).length} sitemap URLs changed${changed.length ? `:\n${changed.join('\n')}` : ''}`);
}

async function submit(): Promise<void> {
  const urlList = existsSync(changedFile) ? readFileSync(changedFile, 'utf8').split('\n').filter(Boolean) : [];
  if (!urlList.length) {
    console.log('No changed page: nothing sent to IndexNow.');
    return;
  }
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host, key, keyLocation: `https://${host}/${keyFile}`, urlList }),
    });
    // 200 = received, 202 = received, key check pending (first submissions)
    if (response.status === 200 || response.status === 202) console.log(`IndexNow: ${urlList.length} URL(s) sent (HTTP ${response.status}).`);
    else console.warn(`::warning::IndexNow answered HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  } catch (error) {
    console.warn(`::warning::IndexNow unreachable: ${(error as Error).message}`);
  }
}

const command = process.argv[2];
if (command === 'prepare') await prepare();
else if (command === 'submit') await submit();
else {
  console.error('Usage: node scripts/indexnow.mts prepare [--live <origin>] | submit');
  process.exit(1);
}
