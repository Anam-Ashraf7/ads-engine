// Tests for the image maker with a pretend OpenAI: no network, no money. Run: npm run test:images
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareText, conceptPrompt, conceptProblems, conceptWords, createImageStore, decide, fetchPhoto, FORMATS, JUDGE_VERSION, judgeRules, makeImages, photoFromHtml, planConcepts } from './image-maker.mjs';
import { assignSlots, buildVoiceCard, eligibleShapes, SHAPES, pickIdeas, sentenceStats, siteMemory, voiceBrief, WORLD_IDS } from './ad-creative.mjs';

const TODAY = '2026-12-03';
const ARTICLE = {
  title: 'Your First Jumper: A 6-Week Beginner Plan Using Just Two Stitches',
  language: 'en',
  url: 'https://knittingvoices.co.uk/first-jumper',
  text: 'You only need two stitches, knit and purl, to make your first jumper. Our 6-week plan takes you from casting on to the last seam. Week 1 is a swatch with 8mm needles and chunky wool. Weeks 2 to 4 are the body, week 5 the sleeves, week 6 the neck and sewing up. Budget about £35 for yarn.',
};
const I = (hook, reader, awareness, angle, factQuote, typicality = 0.5, pull = 0.8) => ({ fact_quote: factQuote, reader, awareness, angle, hook, pull, typicality });
const IDEAS = [
  I('Two stitches. That is the whole jumper.', 'people who think knitting is hard', 'unaware', 'it is far simpler than they fear', 'You only need two stitches, knit and purl', 0.3),
  I('Week 1 is just a swatch', 'people who start projects and never finish', 'problem_aware', 'a plan in small weekly steps', 'Week 1 is a swatch with 8mm needles and chunky wool', 0.4),
  I('A jumper for about £35 of yarn', 'people watching their money', 'solution_aware', 'it costs less than a shop jumper', 'Budget about £35 for yarn', 0.6),
  I('Six weeks from cast on to last seam', 'beginners who want a finish date', 'solution_aware', 'they know exactly when it is done', 'takes you from casting on to the last seam', 0.8),
  I('This guide changed my life', 'knitters', 'unaware', 'it is great', 'a fact that is nowhere in the text at all', 0.1),
  I('My cat likes the wool', 'cat owners', 'unaware', 'a side detail', 'You only need two stitches, knit and purl', 0.05, 0.2),
];
const WORDS = ['Two stitches is all it takes', 'Week 1: a swatch', 'About £35 of yarn', 'Done in 6 weeks'];

/** The concept the pretend planner writes for one slot block of the plan input. */
function autoConcept(block, n, used) {
  const fixed = /shape: (\w+) \(fixed/.exec(block)?.[1];
  const open = /shape: open/.test(block);
  const choices = [...block.matchAll(/^\s{4}(\w+) \(/gm)].map((m) => m[1]);
  const format = fixed ?? (open ? 'open' : choices.find((c) => !used.has(c)) ?? choices[0]);
  used.add(format);
  const world = /world options[^\n]*\n\s+(\w+):/.exec(block)?.[1] ?? 'none';
  return { slot: n, format, world, shape_name: open ? 'Ticket stub' : '', shape_kind: open ? 'photo' : 'photo', shape_look: open ? 'A torn paper ticket stub lying on the ground with the words printed on it.' : '', headline: format === 'story_photo' ? '' : WORDS[(n - 1) % WORDS.length], lines: [], picture: 'A half-knitted sleeve on someone’s lap, needles in.', layout: 'text near the top', why: 'a clear plan' };
}

/** Pretend LLM. Ideas: IDEAS. Plans: fill each slot (or `batches` if given). Words check: `reviews`. Logs calls. */
function fakeLlm({ batches = null, reviews = null, ideas = IDEAS, voice = null } = {}) {
  const calls = [];
  let b = 0;
  let r = 0;
  return {
    calls,
    complete: async (req) => {
      calls.push(req);
      if (req.purpose === 'image-ideas') return { json: { article_type: 'how_to', timing_problem: '', ideas }, usd: 0.02 };
      if (req.purpose === 'image-plan') {
        if (batches) return { json: { facts_used: ['6-week plan'], concepts: batches[Math.min(b++, batches.length - 1)] }, usd: 0.003 };
        const used = new Set();
        const blocks = req.input.split(/(?=\[slot \d+\])/).filter((x) => x.startsWith('[slot'));
        return { json: { facts_used: ['6-week plan'], concepts: blocks.map((blk, i) => autoConcept(blk, i + 1, used)) }, usd: 0.003 };
      }
      if (req.purpose === 'image-words-check') {
        const n = (req.input.match(/^\d+\. /gm) ?? []).length;
        const set = reviews?.[Math.min(r++, reviews.length - 1)] ?? [];
        return { json: { reviews: Array.from({ length: n }, (_, i) => ({ n: i + 1, ...OK, ...(set[i] ?? {}) })) }, usd: 0.002 };
      }
      if (req.purpose === 'image-scene') return { json: { picture: 'The jumper on a chair, needles beside it.' }, usd: 0.0005 };
      if (req.purpose === 'voice-card') return { json: voice, usd: 0.004 };
      throw new Error(`unexpected purpose ${req.purpose}`);
    },
  };
}
const OK = { concrete_promise: true, clear_to_a_stranger: true, invented: [], fake_testimonial: false, internal_data: false, out_of_date: false, fix: '' };
function fakeLedger(cap = 3) {
  const rows = [];
  return { rows, spent: () => rows.reduce((s, x) => s + x.usd, 0), allow(w) { if (this.spent() + w > cap) throw Object.assign(new Error('cap'), { code: 'cap', httpCode: 402 }); }, record: (x) => rows.push(x) };
}
const GOOD_VERDICT = { critique: 'Clear plan, real knitting, would stop me.', clear_in_one_second: true, concrete_promise: true, photo_shows_subject: true, looks_ai: false, ai_tells: '', feels_native: true, stops_the_scroll: true, text_readable: true, clickbait: false, fake_button_or_ui: false, logo_or_brand: false, out_of_date: false, internal_data: false, good_ad: true, score: 8 };
/** The words an image prompt asks for (what the pretend image "contains"). */
const promptWords = (prompt) => (/Text: none/.test(prompt) ? [] : [...prompt.split('nothing added:\n')[1].split('\nConstraints:')[0].matchAll(/^"(.*)"$/gm)].map((m) => m[1]));
/**
 * Pretend OpenAI. The "image" it makes is the list of words it was asked to write, so the pretend judge can read
 * them back (or `seen` can change what it reads). `verdict(n)` overrides the n-th judgement.
 */
function fakeOpenAI({ seen = (w) => w, verdict = () => ({}), failImage = false, judgeFails = false } = {}) {
  const calls = { make: 0, edit: 0, judge: 0, prompts: [], judgeBodies: [] };
  const json = (o, status = 200) => ({ ok: status < 400, status, json: async () => o, headers: new Map() });
  const fetchImpl = async (url, opts) => {
    if (url.endsWith('/images/generations') || url.endsWith('/images/edits')) {
      calls[url.endsWith('edits') ? 'edit' : 'make']++;
      if (failImage) return json({ error: { message: 'boom' } }, 500);
      const prompt = url.endsWith('edits') ? opts.body.get('prompt') : JSON.parse(opts.body).prompt;
      calls.prompts.push(prompt);
      return json({ data: [{ b64_json: Buffer.from(JSON.stringify(promptWords(prompt))).toString('base64') }], usage: { input_tokens: 200, output_tokens: 1250, input_tokens_details: { text_tokens: 200, image_tokens: 0 } } });
    }
    if (url.endsWith('/responses')) {
      const n = ++calls.judge;
      const body = JSON.parse(opts.body);
      calls.judgeBodies.push(body);
      if (judgeFails) return json({ error: { message: 'judge down' } }, 503);
      const img = body.input[0].content.find((x) => x.type === 'input_image');
      const words = JSON.parse(Buffer.from(img.image_url.split(',')[1], 'base64').toString());
      const v = { ...GOOD_VERDICT, text_seen: seen(words, n), ...verdict(n) };
      return json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(v) }] }], usage: { input_tokens: 1500, output_tokens: 300 } });
    }
    throw new Error(`unexpected ${url}`);
  };
  return { fetchImpl, calls };
}
const store = () => createImageStore(mkdtempSync(join(tmpdir(), 'img-')));
// A fixed "random" so slots and worlds are the same on every test run.
const seeded = (seed = 7) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const deps = (over = {}) => ({ llm: fakeLlm(), key: 'k', ledger: fakeLedger(), store: store(), today: TODAY, judge: true, random: seeded(), ...over });
const judgeCalls = (ai) => ai.calls.judgeBodies.filter((b) => b.text.format.name === 'image_verdict').length;
const readCalls = (ai) => ai.calls.judgeBodies.filter((b) => b.text.format.name === 'text_read');

// ---------- the article photo ----------

test('the article photo comes from og:image, made absolute, https only', () => {
  assert.equal(photoFromHtml('<meta property="og:image" content="/img/a.jpg">', 'https://site.pt/x'), 'https://site.pt/img/a.jpg');
  assert.equal(photoFromHtml('<meta content="https://cdn.site.pt/b.jpg" name="twitter:image">', 'https://site.pt/x'), 'https://cdn.site.pt/b.jpg');
  assert.equal(photoFromHtml('<meta property="og:image" content="http://site.pt/a.jpg">', 'https://site.pt/x'), null);
  assert.equal(photoFromHtml('<p>no photo</p>', 'https://site.pt/x'), null);
});

test('photo download refuses local and private addresses before opening anything', async () => {
  let opened = 0;
  const f = async () => (opened++, { ok: true });
  for (const u of ['http://site.pt/a.jpg', 'https://localhost/a.jpg', 'https://127.0.0.1/a.jpg', 'https://[::1]/a.jpg', 'https://printer.local/a.jpg']) assert.equal((await fetchPhoto(u, f)).ok, false, u);
  assert.equal(opened, 0);
  const pub = async () => [{ address: '93.184.216.34' }];
  const notImage = await fetchPhoto('https://site.pt/a.jpg', async () => ({ ok: true, status: 200, headers: new Map([['content-type', 'text/html']]), arrayBuffer: async () => new ArrayBuffer(4) }), pub);
  assert.match(notImage.reason, /not a JPG/);
});

test('photo download: a public name that points inside, or a redirect to an inside address, is refused', async () => {
  let opened = 0;
  const f = async () => (opened++, { ok: true, status: 200, headers: new Map([['content-type', 'image/jpeg']]), arrayBuffer: async () => new ArrayBuffer(4) });
  assert.equal((await fetchPhoto('https://sneaky.example/a.jpg', f, async () => [{ address: '10.0.0.5' }])).ok, false);
  assert.equal(opened, 0);
  const hops = [];
  const redirecting = async (url) => (hops.push(url), { ok: false, status: 302, headers: new Map([['location', 'https://inside.example/secret.jpg']]) });
  const lookup = async (host) => [{ address: host === 'inside.example' ? '192.168.1.1' : '93.184.216.34' }];
  assert.equal((await fetchPhoto('https://site.pt/a.jpg', redirecting, lookup)).ok, false);
  assert.deepEqual(hops, ['https://site.pt/a.jpg']);
  assert.equal((await fetchPhoto('https://site.pt/a.jpg', f, lookup)).ok, true);
});

// ---------- words and the judge ----------

test('our own word check: missing, misspelt and invented words are caught', () => {
  const want = ['Lisbon Food Festival is back', '12–14 June · Belém gardens'];
  assert.equal(compareText(want, ['Lisbon Food Festival is back', '12-14 June · Belem gardens']).ok, true, 'dash and accent differences are fine');
  assert.deepEqual(compareText(want, ['Lisbon Food Festval is back', '12–14 June · Belém gardens']).missing, ['festival']);
  assert.deepEqual(compareText(want, [...want, 'Pastéis de Bacalhau']).invented, ['pasteis', 'de', 'bacalhau']);
});

test('decide: every broken rule is named, including the new strict ones', () => {
  const v = { ...GOOD_VERDICT, clear_in_one_second: false, concrete_promise: false, photo_shows_subject: false, looks_ai: true, ai_tells: 'garbled painting', feels_native: false, stops_the_scroll: false, out_of_date: true, internal_data: true, good_ad: false, critique: 'a stat, not a promise' };
  const d = decide({ verdict: v, words: { missing: [], invented: ['sagres'] } });
  assert.equal(d.pass, false);
  for (const bit of ['sagres', 'one second', 'concrete promise', 'does not show', 'garbled painting', 'dated template', 'stop the scroll', 'out of date', 'internal data', 'would not run it: a stat, not a promise']) assert.ok(d.why.some((w) => w.includes(bit)), bit);
  assert.equal(decide({ verdict: GOOD_VERDICT, words: { missing: [], invented: [] } }).pass, true);
});

test('the judge has no excuses: no approved-format pass, no "words already approved", today\'s date, no reference image', () => {
  const r = judgeRules(TODAY);
  assert.match(r, /Today is 2026-12-03/);
  assert.doesNotMatch(r, /approved on purpose|NOT a problem|already approved|this one passes/i);
  assert.match(r, /A bare number or statistic/);
});

// ---------- ideas first ----------

test('ideas: code keeps different, least-obvious ones; a fact not in the article or a repeated hook is refused', () => {
  const ideas = IDEAS.map((x) => ({ factQuote: x.fact_quote, reader: x.reader, awareness: x.awareness, angle: x.angle, hook: x.hook, pull: x.pull, typicality: x.typicality }));
  const { picked, rejected } = pickIdeas(ideas, { count: 3, articleText: ARTICLE.text, recentHooks: ['Week 1 is just a swatch, honestly'] });
  assert.equal(picked.length, 3);
  assert.ok(!picked.some((p) => p.hook === 'This guide changed my life'), 'its fact is not in the article');
  assert.ok(rejected.some((r) => r.why.includes('its fact is not in the article')));
  assert.ok(rejected.some((r) => /repeats a recent hook/.test(r.why.join(' '))));
  assert.equal(picked[0].hook, 'Two stitches. That is the whole jumper.', 'best score (pull, then less obvious) first');
  assert.ok(!picked.some((p) => p.hook === 'My cat likes the wool'), 'a surprising side detail with no pull is not picked');
});

test('slots: fit, open, random, fit; the random one is fixed by code; worlds all different and not the recent ones', () => {
  const memory = { shapes: [], worlds: ['harsh_noon', 'rain_window'], hooks: [] };
  const slots = assignSlots(4, { articleType: 'how_to', articleText: ARTICLE.text, memory, random: seeded(3) });
  assert.deepEqual(slots.map((s) => s.kind), ['fit', 'open', 'random', 'fit']);
  assert.ok(slots[2].shape && eligibleShapes('how_to').includes(slots[2].shape));
  assert.ok(slots.every((s) => s.worlds.length === 3));
  assert.equal(new Set(slots.flatMap((s) => s.worlds)).size, 12, 'no world offered to two slots');
  assert.ok(slots.every((s) => s.worlds.every((w) => !memory.worlds.includes(w))));
  const again = assignSlots(4, { articleType: 'how_to', articleText: ARTICLE.text, memory, random: seeded(11) });
  assert.notDeepEqual(again[0].choices, slots[0].choices, 'the format list is shuffled, not always in one order');
});

test('slots: a shape this site used 3 times in its last 12 ads is rested', () => {
  const memory = { shapes: ['notes_list', 'notes_list', 'notes_list'], worlds: [], hooks: [] };
  const slots = assignSlots(4, { articleType: 'how_to', memory, random: seeded() });
  assert.ok(slots.every((s) => !s.choices.includes('notes_list') && s.shape !== 'notes_list'));
});

test('eligible shapes: photos only (no word-only cards, letters or screens), and they depend on the article', () => {
  for (const t of ['event', 'how_to', 'story', 'list', 'place', 'object', 'review']) {
    const e = eligibleShapes(t, { articleText: 'She said "you only need two stitches to make a whole jumper".' });
    assert.ok(e.length >= 3, `${t} has photo shapes`);
    assert.ok(e.every((id) => SHAPES[id].kind === 'photo'), `${t}: only photos`);
  }
  assert.ok(eligibleShapes('event').includes('crowd_scene'));
  assert.ok(!eligibleShapes('how_to').includes('crowd_scene'));
});

test('an invented shape must be a photo', () => {
  const c = { format: 'open', shape_name: 'Notes', shape_kind: 'screen', shape_look: 'A typed notes page with a short title.', headline: 'Hi', lines: [], picture: 'x', layout: 'top' };
  assert.ok(conceptProblems(c, { slot: { kind: 'open' } }).some((p) => /must be a photo/.test(p)));
  assert.ok(!conceptProblems({ ...c, shape_kind: 'photo' }, { slot: { kind: 'open' } }).some((p) => /must be a photo/.test(p)));
});

// ---------- concepts ----------

test('concepts: code catches counters, em dashes, banned and default-room words, and slot breaks', () => {
  const c = (over) => ({ format: 'headline_photo', headline: 'Two stitches is all it takes', lines: [], picture: 'A half-knitted sleeve on a bus seat.', layout: 'top', ...over });
  assert.deepEqual(conceptProblems(c({})), []);
  assert.ok(conceptProblems(c({ lines: ['1/5'] })).some((p) => /page counter/.test(p)));
  assert.ok(conceptProblems(c({ headline: 'Two stitches — one jumper' })).some((p) => /em dash/.test(p)));
  assert.ok(conceptProblems(c({ headline: 'Unlock your first jumper' })).some((p) => /banned words: unlock/.test(p)));
  assert.ok(conceptProblems(c({ picture: 'A cosy jumper in soft window light' })).some((p) => /cosy-room/.test(p)));
  assert.ok(conceptProblems(c({}), { slot: { kind: 'random', shape: 'notes_list' } }).some((p) => /must use the shape notes_list/.test(p)));
  assert.ok(conceptProblems(c({ format: 'open', shape_name: '', shape_look: '' }), { slot: { kind: 'open' } }).some((p) => /invented shape needs a name/.test(p)));
  assert.ok(conceptProblems(c({ format: 'story_photo' })).some((p) => /limit 0 for this shape/.test(p)), 'a story photo carries no words');
  assert.ok(FORMATS.length >= 15 && !FORMATS.includes('postcard') && !FORMATS.includes('listicle_cover'), 'the new library, without the old templates');
});

test('image prompt: labelled parts, the world instead of one fixed style, no platform name, short no-list per kind', () => {
  const photo = conceptPrompt({ format: 'note_in_scene', headline: 'Week 1: a swatch', lines: [], picture: 'A sticky note on a ball of wool on a bus seat.', layout: 'note in the middle', layers: { world: 'on_the_move' } });
  assert.match(photo, /^A real photograph taken on a phone/);
  assert.match(photo, /Scene: From inside a car, bus or train/);
  assert.match(photo, /"Week 1: a swatch"/);
  assert.doesNotMatch(photo, /Instagram|Facebook|feed ad/i);
  const screen = conceptPrompt({ format: 'notes_list', headline: 'First jumper', lines: ['- week 1: swatch'], picture: '', layout: '' });
  assert.match(screen, /^A plain screenshot/);
  assert.match(screen, /no checkboxes/);
  assert.doesNotMatch(screen, /Scene:/);
  assert.match(conceptPrompt({ format: 'story_photo', headline: '', lines: [], picture: 'x', layers: { world: 'close_up' } }), /Text: none/);
  assert.match(conceptPrompt({ format: 'headline_photo', headline: 'Hi there', lines: [], picture: 'x' }, { fromPhoto: true }), /attached photo/);
});

test('the shape step: ideas, slots and the site voice go in; no example wording ("5 ways", "1/N") leaks in', async () => {
  const llm = fakeLlm();
  const ideas = IDEAS.slice(0, 2).map((x) => ({ factQuote: x.fact_quote, reader: x.reader, awareness: x.awareness, angle: x.angle, hook: x.hook, typicality: x.typicality }));
  const slots = assignSlots(2, { articleType: 'how_to', random: seeded() });
  const voice = { pov: 'I', sentence: { avg: 9, max: 18 }, humour: { kind: 'dry', evidence: ['I am not a patient person.'] }, examples_on: ['Cast on. Breathe. Knit.'], examples_off: ['Unleash your inner knitter today!'], signature_phrases: [], hobby_words: ['frogging'], local_words: [], never_does: ['exclamation marks'], visual: { known: false } };
  const r = await planConcepts(ARTICLE, { llm }, { today: TODAY, ideas, slots, voice });
  const call = llm.calls.find((c) => c.purpose === 'image-plan');
  assert.match(call.input, /\[slot 1\] idea: for people who think knitting is hard/);
  assert.match(call.instructions, /"Cast on\. Breathe\. Knit\."/);
  assert.match(call.instructions, /NOT like this:\n\s+"Unleash your inner knitter today!"/);
  assert.doesNotMatch(call.instructions + call.input, /5 ways|1\/N/);
  assert.equal(r.concepts.length, 2);
  assert.ok(r.concepts.every((c) => c.layers.hook && c.layers.slot));
});

// ---------- the whole job ----------

test('happy path: ideas, then 4 different shapes, one image each, judged, saved with layers, site and judge version', async () => {
  const ai = fakeOpenAI();
  const d = deps();
  const r = await makeImages(ARTICLE, { ...d, fetchImpl: ai.fetchImpl });
  assert.equal(r.images.length, 4);
  assert.equal(new Set(r.images.map((i) => i.format)).size, 4);
  assert.ok(r.images.some((i) => i.format === 'open' && i.formatName === 'Ticket stub'), 'one slot may invent a shape');
  assert.ok(r.images.every((i) => i.pass && i.attempt === 1 && i.ratio === '4:5'));
  assert.equal(ai.calls.make, 4);
  assert.equal(ai.calls.judge, 4);
  assert.ok(r.plan.ideas.length >= 4 && r.plan.ideasRejected.length >= 1);
  const ideaCall = d.llm.calls.find((c) => c.purpose === 'image-ideas');
  assert.equal(ideaCall.model, 'gpt-6.1-terra', 'the ideas step uses the stronger model');
  assert.doesNotMatch(ideaCall.instructions, /notes_list|text_thread|story_photo/, 'no formats in sight while finding ideas');
  const e = d.store.entries();
  assert.equal(e.length, 4);
  assert.ok(e.every((x) => x.judge.version === JUDGE_VERSION && x.prompt && x.verdict && x.site === 'knittingvoices.co.uk' && x.layers?.hook));
  assert.ok(new Set(e.filter((x) => x.layers.world).map((x) => x.layers.world)).size === e.filter((x) => x.layers.world).length, 'a different world per photo');
  rmSync(d.store.dir, { recursive: true, force: true });
});

test('memory: the next run for the same site is told its recent hooks, and code refuses an echo', async () => {
  const ai = fakeOpenAI();
  const d = deps({ judge: undefined });
  await makeImages(ARTICLE, { ...d, fetchImpl: ai.fetchImpl });
  const mem = siteMemory(d.store.entries(), 'knittingvoices.co.uk');
  assert.equal(mem.count, 4);
  const llm2 = fakeLlm();
  const r2 = await makeImages(ARTICLE, { ...d, llm: llm2, fetchImpl: ai.fetchImpl });
  assert.match(llm2.calls.find((c) => c.purpose === 'image-ideas').instructions, /already ran these hooks/);
  const hooks2 = r2.images.map((i) => i.layers.hook);
  assert.ok(hooks2.length >= 1 && hooks2.every((h) => !mem.hooks.includes(h)), 'only hooks it has not run before');
  assert.ok(r2.plan.ideasRejected.filter((x) => /repeats a recent hook/.test(x.why.join(' '))).length >= 4);
});

test('weak concepts are re-planned once in the same slots with the reasons; still-weak ones are dropped before any image', async () => {
  const ai = fakeOpenAI();
  const weak = { concrete_promise: false, fix: 'Make it a promise.' };
  const llm = fakeLlm({ reviews: [[{}, {}, weak, {}], [{ ...weak }]] });
  const r = await makeImages(ARTICLE, deps({ llm, fetchImpl: ai.fetchImpl }));
  const plans = llm.calls.filter((c) => c.purpose === 'image-plan');
  assert.equal(plans.length, 2);
  assert.match(plans[1].input, /rejected[\s\S]*no reason to tap[^.]*\. Make it a promise\./);
  assert.match(plans[1].input, /shape: \w+ \(fixed/, 'the re-plan keeps the random slot it had');
  assert.equal(r.images.length, 3);
  assert.equal(r.dropped.length, 1);
  assert.equal(ai.calls.make, 3, 'nothing paid for the dropped concept');
});

test('if every concept stays weak, no image is made at all', async () => {
  const ai = fakeOpenAI();
  const bad = { concrete_promise: false, clear_to_a_stranger: false };
  const llm = fakeLlm({ reviews: [[bad, bad, bad, bad]] });
  const r = await makeImages(ARTICLE, deps({ llm, fetchImpl: ai.fetchImpl }));
  assert.equal(r.ok, false);
  assert.equal(ai.calls.make, 0);
  assert.match(r.summary, /No concept had words good enough/);
});

test('invented words, fake testimonials, internal data and out-of-date events are caught before pictures', async () => {
  const ai = fakeOpenAI();
  const llm = fakeLlm({ reviews: [[{ invented: ['6,800 readers'] }, { fake_testimonial: true }, { out_of_date: true }, { internal_data: true }], [{}, {}, {}, {}]] });
  const r = await makeImages(ARTICLE, deps({ llm, fetchImpl: ai.fetchImpl }));
  const redo = llm.calls.filter((c) => c.purpose === 'image-plan')[1].input;
  assert.match(redo, /made up: 6,800 readers/);
  assert.match(redo, /fake testimonial/);
  assert.match(redo, /out of date for today/);
  assert.match(redo, /shows our internal data/);
  assert.equal(r.images.length, 4);
});

test('a misread or invented word fails the image and it is made once more (judge on)', async () => {
  const ai = fakeOpenAI({ seen: (w, n) => (n === 1 ? [...w, 'Sagres'] : w) });
  const r = await makeImages(ARTICLE, deps({ fetchImpl: ai.fetchImpl }));
  const redone = r.images.find((i) => i.attempt === 2);
  assert.ok(redone && redone.pass);
  assert.equal(ai.calls.make, 5);
  assert.match(ai.calls.prompts[4], /The last try had these problems, fix them: words we did not ask for: sagres/);
});

test('a generic picture gets a new, recognisable one on the redo; nothing is asked after the last try (judge on)', async () => {
  const ai = fakeOpenAI({ verdict: () => ({ photo_shows_subject: false, good_ad: false, critique: 'a street that could be anywhere' }) });
  const llm = fakeLlm();
  const r = await makeImages(ARTICLE, deps({ llm, fetchImpl: ai.fetchImpl }));
  const scenes = llm.calls.filter((c) => c.purpose === 'image-scene');
  assert.equal(scenes.length, 4);
  assert.match(scenes[0].instructions, /a street that could be anywhere/);
  assert.ok(r.images.every((i) => !i.pass && i.attempt === 2));
});

test('if the judge breaks, the paid image is still kept (marked not judged)', async () => {
  const ai = fakeOpenAI({ judgeFails: true });
  const d = deps();
  const r = await makeImages(ARTICLE, { ...d, fetchImpl: ai.fetchImpl });
  assert.ok(r.images.every((i) => i.id && !i.pass && /not judged/.test(i.why[0])));
  assert.equal(d.store.entries().length, 8);
});

test('with the article photo the edit endpoint is used, never a fresh drawing', async () => {
  const ai = fakeOpenAI();
  const photo = { ok: true, type: 'image/jpeg', bytes: Buffer.from('jpg'), url: 'https://site.pt/a.jpg' };
  const r = await makeImages({ ...ARTICLE, photo }, deps({ fetchImpl: ai.fetchImpl }));
  assert.equal(ai.calls.make, 0);
  assert.equal(ai.calls.edit, 4);
  assert.equal(r.fromPhoto, 'https://site.pt/a.jpg');
});

test('the spending cap refuses before anything is made', async () => {
  const ai = fakeOpenAI();
  await assert.rejects(makeImages(ARTICLE, deps({ ledger: fakeLedger(0.5), fetchImpl: ai.fetchImpl })), /cap/);
  assert.equal(ai.calls.make + ai.calls.judge, 0);
});

test('an OpenAI error on one image is reported on that image, not a crash', async () => {
  const ai = fakeOpenAI({ failImage: true });
  const r = await makeImages(ARTICLE, deps({ fetchImpl: ai.fetchImpl }));
  assert.equal(r.ok, false);
  assert.ok(r.images.every((i) => !i.pass && /HTTP 500/.test(i.why[0])));
});

test('too little article text is refused', async () => {
  await assert.rejects(makeImages({ ...ARTICLE, text: 'short' }, deps({ fetchImpl: fakeOpenAI().fetchImpl })), /200 characters/);
});

test('sample content is marked in the store', async () => {
  const ai = fakeOpenAI();
  const d = deps();
  await makeImages({ ...ARTICLE, sample: true }, { ...d, fetchImpl: ai.fetchImpl });
  assert.ok(d.store.entries().every((e) => e.article.sample === true));
});

// ---------- judge off (the default) ----------

test('judge off (the default): one image per concept, no judge calls, no redo, no pass/fail', async () => {
  const ai = fakeOpenAI();
  const r = await makeImages(ARTICLE, deps({ judge: undefined, fetchImpl: ai.fetchImpl }));
  assert.equal(r.judged, false);
  assert.equal(r.images.length, 4);
  assert.ok(r.images.every((i) => i.id && i.pass === null && i.attempt === 1));
  assert.equal(judgeCalls(ai), 0, 'no judge call');
  assert.equal(ai.calls.make, 4, 'one image each, no redo');
  assert.match(r.summary, /4 ads made \(not judged\)/);
});

test('judge off: the words are still read back and checked, letter by letter; a picture with no words skips it', async () => {
  const ai = fakeOpenAI();
  const r = await makeImages(ARTICLE, deps({ judge: undefined, fetchImpl: ai.fetchImpl }));
  const withWords = r.images.filter((i) => i.words.length).length;
  const reads = readCalls(ai);
  assert.equal(reads.length, withWords, 'one text read per image that should carry words');
  assert.ok(reads.every((b) => /Do NOT correct spelling/.test(b.instructions)), 'the reader is told not to fix spelling');
  assert.ok(r.images.every((i) => i.textOk === true && i.why.length === 0));
});

test('judge off: a misspelt or extra word is flagged, kept, and not made again', async () => {
  const ai = fakeOpenAI({ seen: (w, n) => (n === 1 ? [...w.slice(1), 'Sagres'] : w) });
  const r = await makeImages(ARTICLE, deps({ judge: undefined, fetchImpl: ai.fetchImpl }));
  const bad = r.images.filter((i) => i.textOk === false);
  assert.equal(bad.length, 1);
  assert.ok(bad[0].id, 'the paid image is kept');
  assert.ok(bad[0].why.some((w) => /words we did not ask for: sagres/.test(w)));
  assert.equal(ai.calls.make, 4, 'no automatic redo');
  assert.match(r.summary, /1 with wrong or extra words/);
});

test('judge off: if the text check breaks, the image is kept and marked unchecked', async () => {
  const ai = fakeOpenAI({ judgeFails: true });
  const r = await makeImages(ARTICLE, deps({ judge: undefined, fetchImpl: ai.fetchImpl }));
  assert.equal(r.images.length, 4);
  assert.ok(r.images.filter((i) => i.words.length).every((i) => i.id && i.textOk === null && /text check failed/.test(i.why[0])));
});

// ---------- the voice card ----------

const SITE_PAGES = [
  { kind: 'about', title: 'About', url: 'https://x.test/about', text: 'I am not a patient person. I knit anyway. This blog is for people who think they can’t knit, written by someone who couldn’t either. No fancy patterns. No perfection. Frogging is allowed and frequently needed.'.repeat(2) },
  { kind: 'post', title: 'My first jumper', url: 'https://x.test/p1', text: 'Cast on. Breathe. Knit. That was the whole plan, and it worked. I frogged the first sleeve twice. Week three was the worst. The yarn cost me about thirty quid and a lot of swearing.'.repeat(2) },
];

test('voice card: only quotes really on the site survive; sentence length is measured by code; no photos = unknown look', async () => {
  const llm = fakeLlm({ voice: { pov: 'I', humour: { kind: 'dry self-mockery', evidence: ['I am not a patient person.', 'An invented joke'] }, signature_phrases: ['Frogging is allowed', 'made-up phrase'], hobby_words: ['frogging', 'Frogged'], local_words: ['quid'], banned: ['amazing'], never_does: ['exclamation marks'], examples_on: ['Cast on. Breathe. Knit.', 'Knitting is a wonderful journey for everyone.'], examples_off: ['Unleash your inner knitter today!'], visual: { known: true, subjects: ['yarn'], people: 'hands', light: 'window', never_show: [] }, questions_for_owner: [] } });
  const { card } = await buildVoiceCard({ site: 'x.test', pages: SITE_PAGES }, { llm });
  assert.deepEqual(card.humour.evidence, ['I am not a patient person.']);
  assert.deepEqual(card.signature_phrases, ['Frogging is allowed']);
  assert.deepEqual(card.examples_on, ['Cast on. Breathe. Knit.']);
  assert.equal(card.visual.known, false, 'no photo descriptions were given, so the look is not guessed');
  assert.ok(card.sentence.avg > 0 && card.sentence.max >= card.sentence.avg);
  assert.ok(card.warnings.some((w) => /not found word for word/.test(w)));
  assert.ok(card.warnings.some((w) => /fewer than 2 real example/.test(w)));
  assert.equal(card.confirmed, false);
  assert.match(voiceBrief(card), /not yet confirmed/);
});

test('voice card: a site with too little text is refused, and a sample site is marked as AI-written', async () => {
  await assert.rejects(buildVoiceCard({ site: 'x.test', pages: [{ title: 'Hi', text: 'short' }] }, { llm: fakeLlm() }), /Too little text/);
  const llm = fakeLlm({ voice: { pov: 'we', humour: { kind: 'none', evidence: [] }, signature_phrases: [], hobby_words: [], local_words: [], banned: [], never_does: [], examples_on: [], examples_off: [], visual: { known: false, subjects: [], people: '', light: '', never_show: [] }, questions_for_owner: ['Do you write as I or we?'] } });
  const { card } = await buildVoiceCard({ site: 'x.test', pages: SITE_PAGES, sample: true }, { llm });
  assert.ok(card.warnings.some((w) => /made-up sample text/.test(w)));
  assert.deepEqual(card.questions, ['Do you write as I or we?']);
});

test('voice: the site’s banned words stop a concept, and the voice reaches the ideas step', async () => {
  const ai = fakeOpenAI();
  const voice = { site: 'knittingvoices.co.uk', pov: 'I', sentence: { avg: 9, max: 18 }, humour: { kind: 'none', evidence: [] }, examples_on: ['Cast on. Breathe. Knit.'], examples_off: [], signature_phrases: [], hobby_words: [], local_words: [], banned: ['stitches'], never_does: [], visual: { known: false } };
  const llm = fakeLlm();
  const r = await makeImages(ARTICLE, deps({ llm, voice, judge: undefined, fetchImpl: ai.fetchImpl }));
  assert.match(llm.calls.find((c) => c.purpose === 'image-ideas').instructions, /Cast on\. Breathe\. Knit\./);
  assert.ok(r.dropped.some((d) => d.why.some((w) => /banned words: stitches/.test(w))));
});

test('sentence stats ignore fragments and use the 90th percentile as "rarely over"', () => {
  const s = sentenceStats('One two three four. One two three four five six. Hi. One two three four five six seven eight nine ten.');
  assert.equal(s.avg, 7);
  assert.equal(s.max, 10);
  assert.equal(WORLD_IDS.length >= 15, true);
});

test('voiceCheck: finds the site words and phrases used, and banned words that slipped in', async () => {
  const { voiceCheck } = await import('./ad-creative.mjs');
  const card = { site: 'x', confirmed: false, hobby_words: ['spuds', 'frost'], local_words: ['allotment'], signature_phrases: ['proper job'], banned: ['amazing'], sentence: { avg: 12 } };
  const v = voiceCheck(['Lift the spuds before the frost. Proper job, this one.', 'An amazing allotmentish read'], card);
  assert.deepEqual(v.words, ['spuds', 'frost']);
  assert.deepEqual(v.phrases, ['proper job']);
  assert.deepEqual(v.banned, ['amazing']);
  assert.equal(v.siteSentenceAvg, 12);
  assert.equal(voiceCheck(['x'], null), null);
});

test('voiceCheck: words already in the title or address do not count as proof', async () => {
  const { voiceCheck } = await import('./ad-creative.mjs');
  const v = voiceCheck(['A Saturday in Burlington, out-and-back'], { site: 'x', hobby_words: ['out-and-back'], local_words: ['Burlington'], signature_phrases: [], banned: [] }, { ignore: 'A Saturday in Burlington https://whatsonburlington.com/news' });
  assert.deepEqual(v.words, ['out-and-back']);
});
