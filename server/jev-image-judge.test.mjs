import test from 'node:test';
import assert from 'node:assert/strict';
import { createJev, jevConfig } from './jev.mjs';
import { JEV_IMAGE_QUESTIONS, jevJudgeImage } from './jev-image-judge.mjs';

/** A pretend TypeSafe: records the request, answers every question with the given probability of "yes". */
function fakeTypeSafe(yesFor = () => 0.9) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, headers: init.headers, body });
    const answers = Object.fromEntries(Object.keys(body.questions).map((id) => [id, { type: 'noul', noul: yesFor(id) }]));
    return { ok: true, status: 200, json: async () => ({ model: 'jev-1.14.0', answers, usage: { input_tokens: 2000, output_tokens: 7 } }) };
  };
  return { seen, fetchImpl };
}
const jevWith = (f) => createJev(jevConfig({ TYPESAFE_API_KEY: 'test-key' }), f.fetchImpl);
const BAD = new Set(Object.entries(JEV_IMAGE_QUESTIONS).filter(([, q]) => !q.good).map(([id]) => id));

test('the image goes as a documented asset with the image header, referenced from state', async () => {
  const f = fakeTypeSafe();
  await jevJudgeImage({ b64: 'QUJD', words: ['Your jumper in 6 weeks'] }, { jev: jevWith(f) });
  const { headers, body } = f.seen[0];
  assert.equal(headers['TypeSafe-Danger-Zone-Images'], 'true');
  const [ref] = Object.keys(body.assets);
  assert.deepEqual(body.assets[ref], { type: 'image', format: 'jpg', data_base64: 'QUJD' });
  assert.equal(body.state.ad, ref);
  assert.deepEqual(body.state.words_on_the_ad, ['Your jumper in 6 weeks']);
  assert.ok(Object.values(body.questions).every((q) => q.type === 'noul'));
});

test('a good image passes; "bad" questions are flipped so 1 always means good', async () => {
  const f = fakeTypeSafe((id) => (BAD.has(id) ? 0.05 : 0.95));
  const r = await jevJudgeImage({ b64: 'QUJD' }, { jev: jevWith(f) });
  assert.equal(r.pass, true);
  assert.ok(Object.values(r.good).every((g) => g >= 0.9));
  assert.ok(r.costUsd > 0 && r.costUsd < 0.001);
});

test('a clear "no" fails, a middle answer is "unsure" (a person should look)', async () => {
  const f = fakeTypeSafe((id) => (id === 'concrete_promise' ? 0.1 : id === 'looks_ai_made' ? 0.5 : BAD.has(id) ? 0.05 : 0.95));
  const r = await jevJudgeImage({ b64: 'QUJD' }, { jev: jevWith(f) });
  assert.equal(r.pass, false);
  assert.deepEqual(r.bad, ['concrete_promise']);
  assert.deepEqual(r.unsure, ['looks_ai_made']);
});

test('text-only Jev calls (the policy check) send no image header', async () => {
  const f = fakeTypeSafe();
  await jevWith(f).ask({ ad: 'x' }, { q: { type: 'noul', instructions: 'x?' } });
  assert.equal(f.seen[0].headers['TypeSafe-Danger-Zone-Images'], undefined);
  assert.equal(f.seen[0].body.assets, undefined);
});
