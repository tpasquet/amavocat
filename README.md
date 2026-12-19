# AmavocatApp

This project was generated with [Angular CLI](https://github.com/angular/angular-cli) version 15.2.4.

## Development server

Run `ng serve` for a dev server. Navigate to `http://localhost:4200/`. The application will automatically reload if you change any of the source files.

## Code scaffolding

Run `ng generate component component-name` to generate a new component. You can also use `ng generate directive|pipe|service|class|guard|interface|enum|module`.

## Build

Run `ng build` to build the project. The build artifacts will be stored in the `dist/` directory.

## Prerendering

`ng build` prerenders the routes listed in `prerender-routes.txt` (one static HTML file per page and language, in `dist/amavocat-app/browser/<lang>/<page>/index.html`) so search engines and social networks get the content and meta tags without running JavaScript. Add a line there when a page is added, along with `src/sitemap.xml`.

`src/.htaccess` (Apache, Alwaysdata) serves these files under URLs without a trailing slash and falls back to `index.csr.html` (the client-side app) for any other URL.

## SEO checks

Three levels, from fastest to most realistic:

- `npm run build:prod && npm run seo:check`: reads every prerendered page and checks titles and descriptions
  (presence, length, duplicates), canonical, reciprocal hreflang, Open Graph image, single `<h1>`, image `alt`
  and size, JSON-LD validity, internal links, sitemap/robots consistency, and the bar's ethics wording
  ("spécialisé" is reserved to certified specialists). Errors fail the command; warnings do not.
- `npm run seo:lighthouse`: Lighthouse (mobile) on the main pages of the build. SEO must score 100,
  accessibility 95+, CLS under 0.1; performance and LCP are reported as warnings. Reports go to
  `lighthouse-report/`. Locally, set `CHROME_PATH` if Chrome is not found.
- `npm run seo:live [origin]`: checks the real server: http/www redirects, real 404s, sitemap URLs answering 200
  with a matching canonical, compression, cache and HSTS headers.

The production build moves the prerendered pages to `dist/amavocat-app/browser/_pages/` (`scripts/move-prerendered.mts`)
and `src/.htaccess` serves `/fr/contact` from `_pages/fr/contact/index.html`. This keeps Apache from redirecting
every page to a trailing-slash URL, and lets unknown URLs answer a real 404.

`npm run seo:keywords` (after a build) reports, for each target query in `seo/keywords.json`, whether its target
page uses it in the title, h1, headings, description and body, and whether another page matches it better.
Keep `seo/keywords.json` up to date with the queries Search Console shows.

`npm run seo:gsc -- --out gsc.json` reads the last 90 days of Google Search Console data (queries, pages, clicks,
impressions, positions), read-only. Then `npm run seo:keywords -- --gsc gsc.json` adds the real
numbers to each target query and lists the queries people type that no target covers yet.
Credentials, one of the two (repository secrets; the workflow skips while neither exists):
- `GSC_OAUTH_JSON` (use this one while Search Console refuses new service accounts with "email not found", a Google
  bug since April 2026): in a Google Cloud project, enable the Search Console API, set the OAuth consent screen to
  "External" and publish it ("In production", otherwise the refresh token expires after 7 days), create an OAuth client
  of type "Desktop app" and download its JSON. Then, on your own computer, run
  `node scripts/seo-gsc-auth.mts client_secret.json`, sign in with an account that can see the property, and store
  the printed line as the secret. Read-only scope; revoke it on https://myaccount.google.com/permissions.
- `GSC_SERVICE_ACCOUNT_JSON`: create a service account in the same project, download its JSON key, add its e-mail as a
  "Restricted" user of the `sc-domain:aureliemanier-avocat.fr` property (locally: `GSC_KEY_FILE=key.json`).
Without credentials the script skips.

In CI, `.github/workflows/seo.yml` runs the first two on every pull request (reports are attached to the run),
`.github/workflows/seo-live.yml` runs the live check every Monday morning and on demand, and
`.github/workflows/seo-gsc.yml` publishes the Search Console keyword report every Monday (skipped until one of its secrets exists).

## Running unit tests

Run `ng test` to execute the unit tests via [Karma](https://karma-runner.github.io).

## Running end-to-end tests

Run `ng e2e` to execute the end-to-end tests via a platform of your choice. To use this command, you need to first add a package that implements end-to-end testing capabilities.

## Further help

To get more help on the Angular CLI use `ng help` or go check out the [Angular CLI Overview and Command Reference](https://angular.io/cli) page.


Home
About Us
    Attorney Profiles
    Firm History
    Mission Statement
Practice Areas
    Employment Discrimination
    Sexual Harassment
    Workplace Retaliation
    Wage and Hour Violations
    Whistleblower Claims
    Family and Medical Leave Act (FMLA)
    Disability Discrimination
    Workers' Compensation
Client Resources
    FAQ
    Glossary
    Helpful Links
Testimonials
Blog
Contact Us
    Location and Directions
    Contact Form
    Phone and Email