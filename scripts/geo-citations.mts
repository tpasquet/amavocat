/**
 * GEO tracking: asks an AI assistant (Claude, with web search) the questions a prospective client could ask
 * (seo/geo-prompts.json) and records, for each one, whether the firm is named in the answer, whether its site is
 * cited or found, and which sites the answer relies on (directories, competitors...).
 *
 * Auth: the Anthropic SDK reads the credentials from the environment. In GitHub Actions, keyless Workload Identity
 * Federation (ANTHROPIC_FEDERATION_RULE_ID, ANTHROPIC_ORGANIZATION_ID, ANTHROPIC_IDENTITY_TOKEN_FILE, ...; see
 * .github/workflows/geo-citations.yml); locally, `ant auth login` or ANTHROPIC_API_KEY.
 * Cost: one request per question with up to 5 web searches, a few cents each.
 *
 * Usage: node scripts/geo-citations.mts [--only <id>] [--json geo-report.json] [--markdown geo-report.md]
 * Runs with Node's built-in TypeScript support (Node 22.18+).
 */
import Anthropic from '@anthropic-ai/sdk';
import { readFileSync, writeFileSync } from 'node:fs';

interface PromptConfig { id: string; topic: string; prompt: string }
// markers: details that identify the firm when the answer says "she" instead of repeating the name (brand question)
interface Config { firm: { names: string[]; markers?: string[]; domain: string }; prompts: PromptConfig[] }
interface Result {
  id: string;
  topic: string;
  prompt: string;
  named: boolean;
  citedFirmSite: boolean;
  foundFirmSite: boolean;
  citedDomains: string[];
  answer: string;
  stopReason: string | null;
  model: string;
}

const MODEL = 'claude-opus-5-5';
const config = JSON.parse(readFileSync('seo/geo-prompts.json', 'utf8')) as Config;
const arg = (name: string): string | undefined => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const only = arg('--only');

const client = new Anthropic();
const fold = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const host = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

async function ask(entry: PromptConfig): Promise<Result> {
  const tools: Anthropic.Beta.BetaToolUnion[] = [{
    type: 'web_search_20260318',
    name: 'web_search',
    max_uses: 5,
    user_location: { type: 'approximate', city: 'Lyon', region: 'Auvergne-Rhône-Alpes', country: 'FR', timezone: 'Europe/Paris' },
  }, {
    // Lets Claude open a page, as assistants that browse do (without it, it only sees search snippets)
    type: 'web_fetch_20260318',
    name: 'web_fetch',
    max_uses: 5,
  }];
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: entry.prompt }];
  const blocks: Anthropic.Beta.BetaContentBlock[] = [];
  let response: Anthropic.Beta.BetaMessage | undefined;
  // A long server-side search turn can pause: send it back unchanged so the server resumes it
  for (let resume = 0; resume < 10; resume++) {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      // If the model declines (safety classifiers), the API retries on a fallback model in the same call
      fallbacks: 'default',
      tools,
      messages,
    });
    blocks.push(...response.content);
    if (response.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: response.content });
  }

  const answer = blocks.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('').trim();
  const citedUrls = blocks.flatMap((b) => (b.type === 'text' ? (b.citations ?? []) : []))
    .flatMap((c) => ('url' in c && typeof c.url === 'string' ? [c.url] : []));
  const fetchedUrls = blocks.flatMap((b) => (b.type === 'web_fetch_tool_result' && b.content.type === 'web_fetch_result' ? [b.content.url] : []));
  const failedFetches = blocks.filter((b) => b.type === 'web_fetch_tool_result' && b.content.type !== 'web_fetch_result').length;
  // Diagnostics: which kinds of blocks and citations the answer is made of
  const count = (items: string[]): string => [...new Set(items)].map((k) => `${k}x${items.filter((i) => i === k).length}`).join(' ');
  console.error(`${entry.id}: blocks ${count(blocks.map((b) => b.type))}; citations ${count(blocks.flatMap((b) => (b.type === 'text' ? (b.citations ?? []).map((c) => c.type) : [])))}; fetched ${fetchedUrls.join(' ') || 'none'}; failed fetches ${failedFetches}`);
  const foundUrls = blocks.flatMap((b) => (b.type === 'web_search_tool_result' && Array.isArray(b.content) ? b.content.map((r) => r.url) : []));
  const folded = fold(answer);
  // With dynamic search filtering the answer often carries no URL citation: also count the sites it names
  const mentionedHosts = [...new Set((answer.toLowerCase().match(/(?<![@\w.-])(?:[a-z0-9-]+\.)+(?:fr|com|org|net|eu|io|info|law)\b/g) ?? [])
    .map((h) => h.replace(/^www\./, '')))];
  return {
    id: entry.id,
    topic: entry.topic,
    prompt: entry.prompt,
    named: [...config.firm.names, ...(config.firm.markers ?? []), config.firm.domain].some((name) => folded.includes(fold(name))),
    citedFirmSite: [...[...citedUrls, ...fetchedUrls].map(host), ...mentionedHosts].some((h) => h.endsWith(config.firm.domain)),
    foundFirmSite: foundUrls.some((url) => host(url).endsWith(config.firm.domain)),
    citedDomains: [...new Set([...[...citedUrls, ...fetchedUrls].map(host), ...mentionedHosts])],
    answer,
    stopReason: response?.stop_reason ?? null,
    model: response?.model ?? MODEL,
  };
}

const results: Result[] = [];
const selected = config.prompts.filter((p) => !only || p.id === only);
if (!selected.length) throw new Error(`Unknown question id "${only}". Valid ids: ${config.prompts.map((p) => p.id).join(', ')}`);
for (const entry of selected) {
  try {
    const result = await ask(entry);
    console.error(`${entry.id}: stop=${result.stopReason} model=${result.model} answer=${result.answer.length} chars named=${result.named} cited=${result.citedFirmSite} found=${result.foundFirmSite}`);
    // An empty answer (paused search, refusal, token limit) says nothing about the firm: report it, don't count it
    if (!result.answer) {
      console.error(`::warning::${entry.id}: no answer text (stop reason ${result.stopReason})`);
      continue;
    }
    results.push(result);
  } catch (error) {
    // Bad credentials or a federation rule that rejects the token: no point asking the other questions
    if (error instanceof Anthropic.AuthenticationError || /Token exchange failed|authentication method/.test(String(error))) throw error;
    console.error(`::warning::${entry.id} failed: ${error instanceof Anthropic.APIError ? `${error.status} ${error.message}` : (error as Error).message}`);
  }
}
if (!results.length) throw new Error('No question could be asked');

const yes = (value: boolean): string => (value ? 'yes' : '–');
const domainCounts = new Map<string, number>();
for (const r of results) for (const d of r.citedDomains) domainCounts.set(d, (domainCounts.get(d) ?? 0) + 1);
const lines = [
  `## AI citations (${MODEL} with web search, ${new Date().toISOString().slice(0, 10)})`,
  '',
  `Firm named in ${results.filter((r) => r.named).length}/${results.length} answers, its site cited in ${results.filter((r) => r.citedFirmSite).length}, found by the searches in ${results.filter((r) => r.foundFirmSite).length}.`,
  '',
  '| Topic | Question | Named | Site cited, named or read | Site found | Sources cited, named or read |',
  '|---|---|---|---|---|---|',
  ...results.map((r) => `| ${r.topic} | ${r.prompt} | ${yes(r.named)} | ${yes(r.citedFirmSite)} | ${yes(r.foundFirmSite)} | ${r.citedDomains.slice(0, 5).join(', ')} |`),
  '',
  'Most cited sources: ' + [...domainCounts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([d, n]) => `${d} (${n})`).join(', '),
  '',
  ...results.flatMap((r) => ['<details>', `<summary>${r.topic}: answer</summary>`, '', r.answer, '', '</details>', '']),
];
const markdown = lines.join('\n');
console.log(markdown);
const mdOut = arg('--markdown');
if (mdOut) writeFileSync(mdOut, markdown + '\n');
const jsonOut = arg('--json');
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ date: new Date().toISOString(), model: MODEL, results }, null, 2));
