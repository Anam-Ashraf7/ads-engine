// AI ad writer. An article goes in; ad text for Google (responsive search ad) or Meta comes out, already checked.
//
// First principles:
//   - An AI writes well but counts badly and doesn't know our rules unless told. So: tell it the rules, then CHECK
//     everything in code (lengths, Google's editorial rules, our policy check). The AI never has the last word.
//   - Every call costs money. So: a spending log with a hard cap, checked BEFORE each call, not after.
//   - Pluggable: OpenAI now; Claude can be added as a second `llm` with the same complete() shape, for a fair test.
//
// OpenAI Responses API (https://developers.openai.com/api/reference/resources/responses/methods/create, read 1 Dec 2026):
//   POST https://api.openai.com/v1/responses  Authorization: Bearer <key>
//   body { model, instructions, input, max_output_tokens, reasoning: { effort }, text: { format: { type: "json_schema", name, schema, strict: true } } }
//   reply: output[] → item type "message" → content[] type "output_text" (.text) or "refusal"; usage { input_tokens, output_tokens }
//   (output_tokens includes reasoning tokens). status "incomplete" + incomplete_details.reason when cut off.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { charCount, LIMITS as GOOGLE } from './gads-create.mjs';
import { RECOMMENDED as META } from './meta-create.mjs';
import { voiceBrief, voiceCheck } from './ad-creative.mjs';

/** $ per 1M tokens [input, output], Standard tier, from https://developers.openai.com/api/docs/pricing (read 1 Dec 2026). */
export const PRICES = {
  'gpt-6.1-terra': [1, 5], // "clear, natural writing"
  'gpt-6-luna': [0.1, 0.5], // "most efficient … high-volume"
  'gpt-6.2-sol': [2, 10],
};
const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

export function writerConfig(env = process.env) {
  return {
    key: env.OPENAI_API_KEY || '',
    model: env.AD_WRITER_MODEL || 'gpt-6-luna', // cheapest current model with structured outputs (pricing + models pages, 1 Dec 2026)
    effort: env.AD_WRITER_EFFORT || 'low',
    capUsd: num(env.AI_SPEND_CAP_USD, 1),
    maxOutputTokens: num(env.AD_WRITER_MAX_OUTPUT, 4000),
    timeoutMs: num(env.AD_WRITER_TIMEOUT_MS, 60_000),
  };
}

const usdOf = (model, inTok, outTok) => {
  const p = PRICES[model];
  return p ? (inTok * p[0] + outTok * p[1]) / 1_000_000 : null;
};

/** Spending log: one JSON line per paid call. The total survives restarts (it's a file), and the cap is checked first. */
export function createLedger(file, capUsd) {
  const read = () => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return {
    capUsd,
    spent: () => read().reduce((s, e) => s + (e.usd || 0), 0),
    entries: read,
    /** Refuses when the worst case of the next call could pass the cap. */
    allow(worstUsd) {
      const spent = this.spent();
      if (spent + worstUsd > capUsd) throw Object.assign(new Error(`AI spending cap reached: $${spent.toFixed(4)} spent of $${capUsd}. The next call could cost up to $${worstUsd.toFixed(4)}. Raise AI_SPEND_CAP_USD to continue.`), { code: 'cap', httpCode: 402 });
    },
    record(entry) {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
    },
  };
}

const OPENAI_ERRORS = { 401: 'OpenAI refused the API key.', 400: 'OpenAI said the request was invalid.', 500: 'OpenAI had an error.', 503: 'OpenAI is overloaded right now.' };

/** One call to OpenAI that must return JSON matching `schema`. Records the real cost in the ledger. */
export function createOpenAI(cfg, { ledger, fetchImpl = fetch } = {}) {
  async function complete({ instructions, input, schema, name, purpose, model: modelArg, effort: effortArg, maxOutputTokens: maxArg }) {
    // Per-call overrides: creative planning can use a stronger model than the default cheap one.
    const model = modelArg || cfg.model;
    const effort = effortArg ?? cfg.effort;
    const maxOut = maxArg || cfg.maxOutputTokens;
    if (!cfg.key) throw Object.assign(new Error('No OPENAI_API_KEY.'), { code: 'off' });
    if (!PRICES[model]) throw Object.assign(new Error(`No price known for ${model}, so spending can't be tracked. Add it to PRICES first.`), { code: 'price' });
    const worst = usdOf(model, Math.ceil((instructions.length + input.length) / 2), maxOut); // generous: 2 chars per token
    ledger.allow(worst);
    const body = { model, instructions, input, max_output_tokens: maxOut, store: false, text: { format: { type: 'json_schema', name, schema, strict: true } } };
    if (effort) body.reasoning = { effort };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
    let r;
    try {
      r = await fetchImpl('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
    } catch (err) {
      throw Object.assign(new Error(err?.name === 'AbortError' ? `OpenAI did not answer within ${cfg.timeoutMs / 1000} s.` : `Can't reach OpenAI: ${err?.message ?? err}`), { code: 'network' });
    } finally {
      clearTimeout(timer);
    }
    const out = await r.json().catch(() => ({}));
    // Billed even when the answer is unusable, so record usage before judging it.
    const usage = { input: out.usage?.input_tokens ?? 0, output: out.usage?.output_tokens ?? 0, reasoning: out.usage?.output_tokens_details?.reasoning_tokens ?? 0 };
    const usd = usdOf(model, usage.input, usage.output);
    if (usage.input || usage.output) ledger.record({ provider: 'openai', model, purpose, usd, ...usage });
    if (!r.ok) {
      const code = out.error?.code ?? '';
      const msg = r.status === 429 ? (/credit|spend|usage|quota/i.test(code + (out.error?.type ?? '')) ? `OpenAI: no credit or a spending limit was reached (${code || out.error?.type}).` : 'OpenAI: too many requests right now.') : (OPENAI_ERRORS[r.status] ?? `OpenAI answered HTTP ${r.status}.`);
      throw Object.assign(new Error(`${msg}${out.error?.message ? ` ${out.error.message}` : ''}`), { code: `http-${r.status}` });
    }
    if (out.status === 'incomplete') throw Object.assign(new Error(`OpenAI stopped early (${out.incomplete_details?.reason ?? 'unknown'}).`), { code: 'incomplete', usd });
    const parts = (out.output ?? []).filter((i) => i.type === 'message').flatMap((i) => i.content ?? []);
    const refusal = parts.find((c) => c.type === 'refusal');
    if (refusal) throw Object.assign(new Error(`OpenAI refused: ${refusal.refusal ?? ''}`), { code: 'refusal', usd });
    const text = parts.find((c) => c.type === 'output_text')?.text;
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw Object.assign(new Error('OpenAI did not return valid JSON.'), { code: 'bad-answer', usd });
    }
    return { json, usage, usd, model: out.model ?? model, provider: 'openai' };
  }
  return { enabled: !!cfg.key, cfg, complete };
}

// ---------- the writing job ----------

const LANG = { en: 'English', pt: 'European Portuguese (Portugal, not Brazil)', es: 'Spanish (Spain)', it: 'Italian' };

const RULES = `You write ad text that sends people to one of our own articles. Follow every rule; an ad that breaks one is thrown away.
Truth: use only facts that are in the article or in the campaign facts you are given. No invented prices, dates, names, quotes or numbers.
When "what worked so far" is given, learn from it (which angles got more clicks), but never copy those ads word for word.
Never use a death, illness, accident, crime, arrest, disaster or money trouble to pull people in, even when the article is about one. Write about the useful or positive side instead (what to see, where to go, who the person was, what they made).
No clickbait or mystery ("You won't believe", "This one trick", "What happened next"). Say plainly what the page is about.
No promises of results ("guaranteed", "best ever", "will change your life") and no superlatives the article doesn't back.
Don't talk about the reader's own traits (health, religion, age, money, sexuality, ethnicity), e.g. never "Are you single?" or "Struggling with debt?".
No politics, elections or social-issue campaigning.
Style: normal sentence or title case. No words in ALL CAPS (except real acronyms). No repeated punctuation, no emoji, no symbols for attention, no phone numbers, no extra spaces.`;

const GOOGLE_RULES = `Google responsive search ad. Google mixes your headlines and descriptions in any order, so each one must make sense on its own and must not repeat another.
Headlines: write 10, each at most ${GOOGLE.headlineChars} characters INCLUDING spaces. Count carefully; shorter is safer (aim for 20 to 28). No exclamation marks in headlines.
Descriptions: write 4, each at most ${GOOGLE.descriptionChars} characters including spaces (aim for 60 to 85).
path1 and path2: 1 or 2 short words each for the display URL, at most ${GOOGLE.pathChars} characters, no spaces (use hyphens), lowercase.`;

const META_RULES = `Meta (Facebook, Instagram) link ad. Write 3 different versions.
primaryText: the text above the image, at most ${META.primaryText} characters. headline: under the image, at most ${META.headline} characters. description: one short line, at most 30 characters.`;

const SCHEMAS = {
  google: { type: 'object', additionalProperties: false, required: ['headlines', 'descriptions', 'path1', 'path2'], properties: { headlines: { type: 'array', items: { type: 'string' } }, descriptions: { type: 'array', items: { type: 'string' } }, path1: { type: 'string' }, path2: { type: 'string' } } },
  meta: { type: 'object', additionalProperties: false, required: ['versions'], properties: { versions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['primaryText', 'headline', 'description'], properties: { primaryText: { type: 'string' }, headline: { type: 'string' }, description: { type: 'string' } } } } } },
};

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const MAX_ARTICLE_CHARS = 6000;
const MAX_CONTEXT_CHARS = 3000;

/** Our own checks on what the AI wrote (it can't count reliably). Returns kept items and what was dropped, with why. */
export function trimGoogle(json) {
  const dropped = [];
  const keep = (list, max, label) => {
    const seen = new Set();
    return (list ?? []).map(clean).filter((t) => {
      const why = !t ? 'empty' : charCount(t) > max ? `${charCount(t)} characters, limit ${max}` : seen.has(t.toLowerCase()) ? 'repeat' : label === 'headline' && t.includes('!') ? 'exclamation mark in a headline' : null;
      if (why && t) dropped.push({ [label]: t, why });
      if (why) return false;
      seen.add(t.toLowerCase());
      return true;
    });
  };
  const headlines = keep(json.headlines, GOOGLE.headlineChars, 'headline').slice(0, GOOGLE.headlines[1]);
  const descriptions = keep(json.descriptions, GOOGLE.descriptionChars, 'description').slice(0, GOOGLE.descriptions[1]);
  const path = (p) => clean(p).toLowerCase().replace(/\s+/g, '-').slice(0, GOOGLE.pathChars);
  return { ad: { headlines, descriptions, path1: path(json.path1), path2: path(json.path2) }, dropped, enough: headlines.length >= GOOGLE.headlines[0] && descriptions.length >= GOOGLE.descriptions[0] };
}

export function trimMeta(json) {
  const dropped = [];
  const versions = (json.versions ?? []).map((v) => ({ primaryText: clean(v.primaryText), headline: clean(v.headline), description: clean(v.description) })).filter((v) => {
    const why = !v.primaryText || !v.headline ? 'empty' : charCount(v.headline) > META.headline ? `headline ${charCount(v.headline)} characters, aim ${META.headline}` : charCount(v.primaryText) > META.primaryText ? `primary text ${charCount(v.primaryText)} characters, aim ${META.primaryText}` : null;
    if (why) dropped.push({ ...v, why });
    return !why;
  });
  return { versions, dropped, enough: versions.length >= 1 };
}

/**
 * Write ads for one article.
 * @param {{ title: string, text: string, url?: string, language: 'en'|'pt'|'es'|'it', platform: 'google'|'meta', countries?: string[] }} article
 * @param {{ llm: ReturnType<typeof createOpenAI>, policy: (ad, ctx) => Promise<object>, voice?: object|null }} deps
 *   voice: the site's voice card (ad-creative.mjs); when given, the ads are written in it and checked against it.
 */
export async function writeAds(article, { llm, policy, voice = null }) {
  const platform = article.platform === 'meta' ? 'meta' : 'google';
  const language = LANG[article.language] ? article.language : 'en';
  const title = clean(article.title);
  const text = String(article.text ?? '').trim().slice(0, MAX_ARTICLE_CHARS);
  // Campaign facts gathered by the dashboard (site, place, keywords, searches, past ads and how they did).
  const context = String(article.context ?? '').trim().slice(0, MAX_CONTEXT_CHARS);
  if (!title || (text.length < 200 && context.length < 100)) throw Object.assign(new Error('Give the article title and at least 200 characters of its text (or the campaign facts).'), { httpCode: 400 });
  const instructions = [
    `${RULES}\n\n${platform === 'google' ? GOOGLE_RULES : META_RULES}\n\nWrite in ${LANG[language]}.`,
    voice ? `${voiceBrief(voice)}\nThe rules above still win: lengths, policy, no made-up facts.` : '',
  ].filter(Boolean).join('\n\n');
  const input = [`Article title: ${title}`, article.url ? `Address: ${article.url}` : '', context ? `Campaign facts:\n${context}` : '', text.length >= 200 ? `Article text:\n${text}` : 'Article text: not available. Use only the title and the campaign facts.'].filter(Boolean).join('\n');
  const trim = platform === 'google' ? trimGoogle : trimMeta;
  const calls = [];
  let res = await llm.complete({ instructions, input, schema: SCHEMAS[platform], name: `${platform}_ad`, purpose: `write-${platform}` });
  calls.push(res);
  let t = trim(res.json);
  if (!t.enough) {
    // One retry, telling it exactly what was wrong. Never more: each try costs money.
    const fix = `${input}\n\nYour last answer had too few usable items. These were thrown away:\n${t.dropped.map((d) => `- ${JSON.stringify(d)}`).join('\n')}\nWrite again, shorter, following every rule.`;
    res = await llm.complete({ instructions, input: fix, schema: SCHEMAS[platform], name: `${platform}_ad`, purpose: `write-${platform}-retry` });
    calls.push(res);
    const t2 = trim(res.json);
    t = { ...t2, dropped: [...t.dropped, ...t2.dropped] };
  }
  const ctx = { platform, countries: article.countries ?? [] };
  const checked = platform === 'google'
    ? [{ ad: t.ad, policy: t.enough ? await policy({ ...t.ad, paths: [t.ad.path1, t.ad.path2], finalUrl: article.url }, ctx) : null }]
    : await Promise.all(t.versions.map(async (v) => ({ ad: v, policy: await policy({ ...v, finalUrl: article.url }, ctx) })));
  const usd = calls.reduce((s, c) => s + (c.usd ?? 0), 0);
  const ok = t.enough && checked.some((c) => c.policy?.ok);
  const adWords = platform === 'google' ? [...(t.ad?.headlines ?? []), ...(t.ad?.descriptions ?? [])] : t.versions.flatMap((v) => [v.primaryText, v.headline, v.description]);
  return {
    ok,
    platform,
    language,
    model: res.model,
    provider: res.provider,
    results: checked,
    dropped: t.dropped,
    tries: calls.length,
    voice: voiceCheck(adWords, voice, { ignore: `${title} ${article.url ?? ''}` }),
    usage: calls.reduce((s, c) => ({ input: s.input + c.usage.input, output: s.output + c.usage.output }), { input: 0, output: 0 }),
    usd,
    summary: !t.enough ? `The AI could not write enough usable ${platform === 'google' ? 'headlines and descriptions' : 'versions'} in ${calls.length} tries.` : `Wrote ${platform === 'google' ? `${t.ad.headlines.length} headlines and ${t.ad.descriptions.length} descriptions` : `${t.versions.length} versions`} (${t.dropped.length} thrown away by our checks). Cost $${usd.toFixed(4)}.`,
  };
}
