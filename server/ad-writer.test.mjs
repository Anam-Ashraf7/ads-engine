// node --test server/ad-writer.test.mjs — the ad writer against a pretend OpenAI (documented reply shape). Free.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLedger, createOpenAI, trimGoogle, writeAds, writerConfig } from './ad-writer.mjs';
import { checkAdPolicy } from './policy-check.mjs';

const ARTICLE = { title: 'Lisbon food festival 2026', text: 'The Lisbon food festival returns to Belém on 12 to 14 June. '.repeat(8), url: 'https://example-site.pt/food-festival', language: 'en', platform: 'google', countries: ['PT'] };
const policy = async (ad, ctx) => checkAdPolicy(ad, ctx);
const ledgerFile = () => join(mkdtempSync(join(tmpdir(), 'ledger-')), 'ai-spend.jsonl');

/** Pretend OpenAI. `answers` = JSON objects returned in turn. */
function fakeOpenAI(answers, { status = 200, error = null, extra = {} } = {}) {
  const sent = [];
  let i = 0;
  const fetchImpl = async (url, init) => {
    sent.push({ url, init, body: JSON.parse(init.body) });
    const json = status === 200
      ? { model: 'gpt-6-luna', status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answers[Math.min(i++, answers.length - 1)]) }] }], usage: { input_tokens: 1500, output_tokens: 900, output_tokens_details: { reasoning_tokens: 400 } }, ...extra }
      : { error, usage: undefined };
    return { ok: status < 400, status, json: async () => json };
  };
  return { sent, fetchImpl };
}
const llmWith = (answers, opts, cfg = {}) => {
  const f = fakeOpenAI(answers, opts);
  const ledger = createLedger(ledgerFile(), cfg.capUsd ?? 1);
  return { llm: createOpenAI({ ...writerConfig({ OPENAI_API_KEY: 'test-key' }), ...cfg }, { ledger, fetchImpl: f.fetchImpl }), ledger, sent: f.sent };
};
const GOOD = { headlines: ['Lisbon Food Festival 2026', 'Three Days of Food in Belém', 'Dates and What to Eat', 'Plan Your Visit in June'], descriptions: ['The food festival returns to Belém from 12 to 14 June. See dates and the stalls.', 'Everything you need to plan a visit to the Lisbon food festival this June.'], path1: 'food', path2: 'festival' };

test('settings: cheap writing model, $1 cap by default', () => {
  const c = writerConfig({});
  assert.equal(c.model, 'gpt-6-luna');
  assert.equal(c.capUsd, 1);
});

test('the request matches the documented Responses API shape', async () => {
  const { llm, sent } = llmWith([GOOD]);
  await writeAds(ARTICLE, { llm, policy });
  const s = sent[0];
  assert.equal(s.url, 'https://api.openai.com/v1/responses');
  assert.equal(s.init.headers.Authorization, 'Bearer test-key');
  assert.equal(s.body.model, 'gpt-6-luna');
  assert.equal(s.body.text.format.type, 'json_schema');
  assert.equal(s.body.text.format.strict, true);
  assert.equal(s.body.store, false, 'nothing kept at OpenAI');
  assert.match(s.body.instructions, /at most 30 characters/);
  assert.match(s.body.instructions, /Never use a death/);
  assert.match(s.body.input, /Lisbon food festival 2026/);
});

test('cost is worked out from usage and written to the log', async () => {
  const { llm, ledger } = llmWith([GOOD]);
  const r = await writeAds(ARTICLE, { llm, policy });
  // 1500 in × $0.10/M + 900 out × $0.50/M = 0.00015 + 0.00045
  assert.ok(Math.abs(r.usd - 0.0006) < 1e-9);
  assert.ok(Math.abs(ledger.spent() - 0.0006) < 1e-9);
  assert.equal(r.ok, true);
});

test('the cap stops the call BEFORE anything is sent', async () => {
  const { llm, sent } = llmWith([GOOD], {}, { capUsd: 0.001 });
  await assert.rejects(writeAds(ARTICLE, { llm, policy }), /spending cap reached/);
  assert.equal(sent.length, 0);
});

test('our checks throw away what the AI got wrong: too long, repeats, "!" in a headline', () => {
  const t = trimGoogle({ headlines: ['Short one', 'This headline is far too long for Google ads', 'Short one', 'Great food!', 'Belém in June'], descriptions: ['x'.repeat(91), 'Fine description here.', 'Another fine one.'], path1: 'Food Fest', path2: 'June' });
  assert.deepEqual(t.ad.headlines, ['Short one', 'Belém in June']);
  assert.deepEqual(t.ad.descriptions, ['Fine description here.', 'Another fine one.']);
  assert.equal(t.ad.path1, 'food-fest');
  assert.deepEqual(t.dropped.map((d) => d.why), ['44 characters, limit 30', 'repeat', 'exclamation mark in a headline', '91 characters, limit 90']);
  assert.equal(t.enough, false, 'only 2 headlines left, Google needs 3');
});

test('too few usable headlines: one retry that says what was wrong, never more', async () => {
  const bad = { ...GOOD, headlines: ['This headline is far too long for Google ads', 'Another headline that is way too long to fit'] };
  const { llm, sent } = llmWith([bad, GOOD]);
  const r = await writeAds(ARTICLE, { llm, policy });
  assert.equal(sent.length, 2);
  assert.match(sent[1].body.input, /were thrown away/);
  assert.equal(r.ok, true);
  assert.equal(r.tries, 2);
  const { llm: llm2, sent: sent2 } = llmWith([bad, bad]);
  const r2 = await writeAds(ARTICLE, { llm: llm2, policy });
  assert.equal(sent2.length, 2, 'gives up after the retry');
  assert.equal(r2.ok, false);
});

test('the policy check runs on what the AI wrote', async () => {
  const { llm } = llmWith([{ ...GOOD, headlines: [...GOOD.headlines, 'Chef Dies at 80'] }]);
  const r = await writeAds(ARTICLE, { llm, policy });
  assert.equal(r.results[0].policy.ok, false);
  assert.equal(r.ok, false, 'a blocked ad is not ok');
});

test('Meta: three versions, each checked', async () => {
  const { llm } = llmWith([{ versions: [{ primaryText: 'The Lisbon food festival is back in Belém, 12 to 14 June.', headline: 'Lisbon food festival', description: 'Dates and stalls' }, { primaryText: 'Plan three days of food in Belém this June.', headline: 'Food in Belém', description: 'See the plan' }, { primaryText: 'x', headline: 'A headline that is much too long for Meta', description: 'd' }] }]);
  const r = await writeAds({ ...ARTICLE, platform: 'meta' }, { llm, policy });
  assert.equal(r.results.length, 2);
  assert.equal(r.dropped.length, 1);
});

test('errors are plain: no credit, refusal, cut off; the spend is still logged when billed', async () => {
  const credit = llmWith([], { status: 429, error: { code: 'credit_balance_exhausted', type: 'insufficient_quota', message: 'No credits.' } });
  await assert.rejects(writeAds(ARTICLE, { llm: credit.llm, policy }), /no credit or a spending limit/);
  const refused = llmWith([GOOD], { extra: { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'Not able to help.' }] }] } });
  await assert.rejects(writeAds(ARTICLE, { llm: refused.llm, policy }), /refused/);
  assert.ok(refused.ledger.spent() > 0, 'a refusal is still billed, so it is still logged');
  const cut = llmWith([GOOD], { extra: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } });
  await assert.rejects(writeAds(ARTICLE, { llm: cut.llm, policy }), /stopped early \(max_output_tokens\)/);
});

test('needs a real article: title and 200+ characters', async () => {
  const { llm, sent } = llmWith([GOOD]);
  await assert.rejects(writeAds({ ...ARTICLE, text: 'too short' }, { llm, policy }), /at least 200 characters/);
  assert.equal(sent.length, 0);
});

test('from a campaign: facts instead of article text, and they reach the AI', async () => {
  const { llm, sent } = llmWith([GOOD]);
  const facts = 'Site: Lisbon Voices (lisbonvoices.pt), a local news site for Lisbon, Portugal.\nKeywords: lisbon events, things to do lisbon.\nWhat worked so far: "Lisbon this weekend" 4.1% click rate.';
  const r = await writeAds({ ...ARTICLE, text: '', context: facts }, { llm, policy });
  assert.equal(r.ok, true);
  assert.match(sent[0].body.input, /Campaign facts:\nSite: Lisbon Voices/);
  assert.match(sent[0].body.input, /Article text: not available/);
  await assert.rejects(writeAds({ ...ARTICLE, text: '', context: 'too little' }, { llm, policy }), /at least 200 characters/);
});

test('with a voice card: the voice goes into the instructions and the reply says which of its words were used', async () => {
  const voice = { site: 'example-site.pt', confirmed: true, pov: 'first person', sentence: { avg: 11, max: 20 }, humour: { kind: 'none' }, examples_on: ['We ate too much, again.'], examples_off: [], signature_phrases: [], hobby_words: ['Belém'], local_words: [], banned: [], never_does: [] };
  const { llm, sent } = llmWith([GOOD]);
  const r = await writeAds(ARTICLE, { llm, policy, voice });
  assert.match(sent[0].body.instructions, /This site's voice \(confirmed by the owner\)/);
  assert.match(sent[0].body.instructions, /We ate too much, again\./);
  assert.equal(r.voice.confirmed, true);
  assert.ok(Array.isArray(r.voice.words) && Array.isArray(r.voice.banned));
  const { llm: llm2, sent: sent2 } = llmWith([GOOD]);
  const r2 = await writeAds(ARTICLE, { llm: llm2, policy });
  assert.doesNotMatch(sent2[0].body.instructions, /This site's voice/);
  assert.equal(r2.voice, null, 'no card, no voice claim');
});
