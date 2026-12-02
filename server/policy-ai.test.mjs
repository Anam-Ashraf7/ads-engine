// node --test server/policy-ai.test.mjs — Jev client and the AI second opinion, against a fake TypeSafe that answers
// in the documented shape (https://docs.typesafe.ai/api-reference). No network, no key, no cost.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createJev, jevConfig, JEV_URL } from './jev.mjs';
import { checkAdPolicy } from './policy-check.mjs';
import { checkAdPolicyAI, QUESTIONS } from './policy-ai.mjs';

const IDS = Object.keys(QUESTIONS);
/** A fake TypeSafe. `p` = probability per question id (default 0.05 = clearly no). Records what it was sent. */
function fakeTypeSafe(p = {}, { status = 200, body = null, delayMs = 0 } = {}) {
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push({ url, init, body: JSON.parse(init.body) });
    if (delayMs) await new Promise((r, j) => { const t = setTimeout(r, delayMs); init.signal.addEventListener('abort', () => (clearTimeout(t), j(Object.assign(new Error('aborted'), { name: 'AbortError' })))); });
    const json = body ?? { model: 'jev-1.14.0', answers: Object.fromEntries(Object.keys(JSON.parse(init.body).questions).map((id) => [id, { type: 'noul', noul: p[id] ?? 0.05 }])), usage: { input_tokens: 1200, output_tokens: 20 } };
    return { ok: status < 400, status, json: async () => json };
  };
  return { sent, fetchImpl };
}
const jevWith = (p, opts, cfg = {}) => {
  const f = fakeTypeSafe(p, opts);
  return { jev: createJev({ ...jevConfig({ TYPESAFE_API_KEY: 'test-key' }), ...cfg }, f.fetchImpl), sent: f.sent };
};
const google = { platform: 'google', countries: ['PT'] };

test('settings: off without a key; pinned model; TypeSafe default thresholds', () => {
  const c = jevConfig({});
  assert.equal(createJev(c).enabled, false);
  assert.equal(c.model, 'jev-1.14.0');
  assert.equal(c.url, JEV_URL);
  assert.deepEqual([c.yes, c.no], [0.7, 0.3]);
  assert.equal(jevConfig({ JEV_YES: '0.8', JEV_MODEL: 'jev-latest' }).yes, 0.8);
});

test('the request matches the documented shape', async () => {
  const { jev, sent } = jevWith({});
  await checkAdPolicyAI({ headlines: ['Lisbon food festival'], descriptions: ['Dates and tickets'] }, google, jev);
  const s = sent[0];
  assert.equal(s.url, 'https://api.typesafe.ai/v1/systemone');
  assert.equal(s.init.method, 'POST');
  assert.equal(s.init.headers.Authorization, 'Bearer test-key');
  assert.equal(s.body.model, 'jev-1.14.0');
  assert.deepEqual(s.body.state.ad_text, ['Lisbon food festival', 'Dates and tickets']);
  assert.deepEqual(Object.keys(s.body.questions), IDS, 'one request, five questions');
  for (const q of Object.values(s.body.questions)) {
    assert.equal(q.type, 'noul');
    assert.ok(q.instructions && q.criteria.true && q.criteria.false);
  }
});

test('false alarm: "Murder mystery dinner" goes from block to review, never to nothing', async () => {
  const ad = { headlines: ['Murder mystery dinner in Porto'], descriptions: ['Solve the case over three courses'] };
  assert.equal(checkAdPolicy(ad, google).level, 'block', 'the word check alone blocks it');
  const { jev } = jevWith({ 'negative-life-events': 0.04 });
  const r = await checkAdPolicyAI(ad, google, jev);
  assert.equal(r.ok, true);
  assert.equal(r.level, 'review');
  const f = r.findings.find((x) => x.rule === 'negative-life-events');
  assert.equal(f.wordLevel, 'block');
  assert.equal(f.ai.verdict, 'false alarm');
  assert.match(f.message, /false alarm, 4%/);
});

test('real problem: the AI agrees, the block stays', async () => {
  const { jev } = jevWith({ 'negative-life-events': 0.97 });
  const r = await checkAdPolicyAI({ headlines: ['Local man dies in crash'], descriptions: ['Read the full story'] }, google, jev);
  assert.equal(r.ok, false);
  assert.equal(r.findings[0].ai.verdict, 'agrees');
});

test('unsure (between 30% and 70%): nothing changes but a note', async () => {
  const { jev } = jevWith({ 'negative-life-events': 0.5 });
  const r = await checkAdPolicyAI({ headlines: ['Murder mystery dinner in Porto'] }, google, jev);
  assert.equal(r.level, 'block');
  assert.equal(r.findings[0].ai.verdict, 'unsure');
});

test('missed by the words: "passed away" is caught by the AI, as review only', async () => {
  const ad = { headlines: ['Beloved chef passed away'], descriptions: ['See where he cooked'] };
  assert.equal(checkAdPolicy(ad, google).findings.some((f) => f.rule === 'negative-life-events'), false, 'the word check misses it');
  const { jev } = jevWith({ 'negative-life-events': 0.92 });
  const r = await checkAdPolicyAI(ad, google, jev);
  const f = r.findings.find((x) => x.rule === 'negative-life-events');
  assert.equal(f.level, 'review', 'the AI alone never blocks');
  assert.equal(f.ai.verdict, 'found');
  assert.equal(r.ok, true);
});

test('Meta: "Vote for the best pastel de nata" is no longer blocked in the EU', async () => {
  const meta = { platform: 'meta', countries: ['PT'] };
  const ad = { primaryText: 'Vote for the best pastel de nata in Lisbon', headline: 'Pastry awards 2026' };
  const words = checkAdPolicy(ad, meta);
  const { jev } = jevWith({ 'social-issue': 0.03 });
  const r = await checkAdPolicyAI(ad, meta, jev);
  assert.equal(words.level, 'review', 'since the 1 Dec trial fix the word check alone asks a person (was: block)');
  assert.equal(r.ok, true);
  assert.equal(r.findings.find((f) => f.rule === 'social-issue')?.level, 'warn', 'Jev lowers it one more step');
  assert.ok(!r.findings.some((f) => f.level === 'block'));
});

test('mechanical rules are not the AI\'s business: a phone number stays blocked', async () => {
  const { jev } = jevWith({});
  const r = await checkAdPolicyAI({ headlines: ['Call +351 912 345 678 now'] }, google, jev);
  assert.equal(r.ok, false);
  assert.equal(r.findings.find((f) => f.rule === 'phone-number').ai, undefined);
});

test('fail safe: errors, timeouts and odd answers leave the word check exactly as it was', async () => {
  const ad = { headlines: ['Murder mystery dinner in Porto'] };
  const words = checkAdPolicy(ad, google);
  const cases = [
    [jevWith({}, { status: 401 }).jev, 'http-401', /refused the API key/],
    [jevWith({}, { status: 429 }).jev, 'http-429', /rate limit/],
    [jevWith({}, { status: 529 }).jev, 'http-529', /overloaded/],
    [jevWith({}, { body: { model: 'x', answers: {}, usage: {} } }).jev, 'bad-answer', /missing/],
    [jevWith({}, { delayMs: 200 }, { timeoutMs: 30 }).jev, 'timeout', /did not answer/],
  ];
  for (const [jev, code, msg] of cases) {
    const r = await checkAdPolicyAI(ad, google, jev);
    assert.equal(r.ai.used, false);
    assert.equal(r.ai.reason, code);
    assert.match(r.ai.error, msg);
    assert.deepEqual({ ok: r.ok, level: r.level, findings: r.findings }, words);
  }
});

test('off: no key, no request, word check only', async () => {
  const f = fakeTypeSafe();
  const r = await checkAdPolicyAI({ headlines: ['Hello'] }, google, createJev(jevConfig({}), f.fetchImpl));
  assert.equal(f.sent.length, 0);
  assert.deepEqual(r.ai, { used: false, reason: 'off' });
});

test('cost: $0.042 per million input tokens, output free', async () => {
  const { jev } = jevWith({});
  const r = await checkAdPolicyAI({ headlines: ['Lisbon food festival'] }, google, jev);
  assert.equal(r.ai.usage.input_tokens, 1200);
  assert.ok(Math.abs(r.ai.costUsd - 0.0000504) < 1e-12, 'about 0.005 cents per ad');
});
