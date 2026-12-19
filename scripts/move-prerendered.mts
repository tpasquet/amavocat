/**
 * Runs after the production build: moves the prerendered pages (dist/.../browser/fr/contact/index.html...)
 * to dist/.../browser/_pages/fr/contact/index.html, and .htaccess serves them from there.
 *
 * Why: when /fr/contact is a real directory, Apache's mod_dir answers "301 → /fr/contact/" before our rewrite
 * can serve the page (DirectorySlash), so every canonical URL redirected to a non-canonical one. Turning it
 * off needs "AllowOverride Indexes", which Alwaysdata does not grant (error 500). With no directory behind
 * /fr/contact, there is nothing for mod_dir to redirect.
 *
 * Runs with Node's built-in TypeScript support (Node 22.18+).
 */
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist', 'amavocat-app', 'browser');
const pagesDir = join(distDir, '_pages');
const locales = ['fr', 'en'];

if (existsSync(pagesDir)) {
  console.log('Prerendered pages already moved to _pages/');
  process.exit(0);
}
mkdirSync(pagesDir);
for (const locale of locales) {
  const source = join(distDir, locale);
  if (!existsSync(join(source, 'index.html'))) {
    console.error(`No prerendered page in ${source}: was the build prerendered?`);
    process.exit(1);
  }
  renameSync(source, join(pagesDir, locale));
}
console.log(`Moved the prerendered pages of ${locales.join(', ')} to _pages/`);
