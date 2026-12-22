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
impressions, positions) with a service account, read-only. Then `npm run seo:keywords -- --gsc gsc.json` adds the real
numbers to each target query and lists the queries people type that no target covers yet.
Setup: create a service account in a Google Cloud project with the Search Console API enabled, download its JSON key,
add its e-mail as a "Restricted" user of the `sc-domain:aureliemanier-avocat.fr` property, and store the JSON as the
repository secret `GSC_SERVICE_ACCOUNT_JSON` (locally: `GSC_KEY_FILE=key.json`). Without credentials the script skips.

`npm run seo:bing -- --out bing.json` does the same with Bing Webmaster Tools (whose index feeds ChatGPT search and
Copilot): API key from Bing Webmaster Tools > Settings > API access, stored as the repository secret
`BING_WEBMASTER_API_KEY`. Bing gives no page per query. `seo:keywords` accepts `--gsc` and `--bing` together.

IndexNow: on every deploy, `scripts/indexnow.mts` tells Bing, Yandex, Seznam and the other IndexNow engines which
sitemap pages changed (fingerprint of title, description, canonical and main text, compared with the live
`/indexnow.json`). The public key is the file `src/<key>.txt`, served at the site root. No account needed.

Site activity: every Monday at 8:00 (Paris), the "Site activity (weekly)" workflow runs `npm run activity:report` and
posts the report as a comment on the open issue "Weekly site activity report" (created at the first run), so it arrives
in GitHub notifications. For the week that just ended (Monday to Sunday) against the week before and over 8 weeks:
visitors, visits, page views, time per visit, contact forms sent, visits from AI assistants (ChatGPT, Perplexity,
Claude...), top pages and referrers (Umami), then Google and Bing impressions, clicks, positions and queries.
Umami needs an API key from Umami Cloud > Settings > API keys, stored as the repository secret `UMAMI_API_KEY`; Google and
Bing reuse the secrets above. A source without its secret is listed as missing in the report. The site sends the custom
Umami event `contact-form-sent` (with the page language only) when a contact message is sent.

GEO (AI citations): `npm run geo:citations -- --markdown geo-report.md` asks Claude (Opus 5.5 with web search) the
questions of `seo/geo-prompts.json`, the way a prospective client would, and reports for each one whether the firm is
named, whether its site is cited or found, and which sites the answer relies on. One request per question, a few cents
each. `--only <id>` runs one question. Locally it needs `ant auth login` or `ANTHROPIC_API_KEY`; in CI,
`.github/workflows/geo-citations.yml` runs it on the 1st of each month with keyless Workload Identity Federation
(GitHub OIDC token exchanged for a short-lived Anthropic token; the federation rule lives in the Claude Console, no
secret to store). Compare the monthly reports (kept 400 days as run artifacts) to see the trend.

In CI, `.github/workflows/seo.yml` runs the first two on every pull request (reports are attached to the run),
`.github/workflows/seo-live.yml` runs the live check every Monday morning and on demand, and
`.github/workflows/seo-search-data.yml` publishes the keyword report with Google and Bing data every Monday (each source
skipped until its secret exists).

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