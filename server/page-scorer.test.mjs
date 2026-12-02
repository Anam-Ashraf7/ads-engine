// node --test server/page-scorer.test.mjs — page scorer against fake pages, no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countWords, createPageScorer, mainText, scorePage, THRESHOLDS } from './page-scorer.mjs';

const words = (n, w = 'concert') => Array.from({ length: n }, (_, i) => `${w}${i % 7}`).join(' ');
const page = ({ body = words(700), title = 'Lisbon events this weekend', head = '', ads = 0, extra = '' } = {}) =>
  `<html><head><title>${title}</title>${head}</head><body><nav>${words(80, 'menu')}</nav><header>Site name</header><article><h1>${title}</h1><p>${body}</p>${'<ins class="adsbygoogle"></ins>'.repeat(ads)}</article>${extra}<footer>${words(60, 'footer')}</footer><script>var x = "${words(300, 'js')}";</script></body></html>`;
const score = (opts, at = {}) => scorePage({ url: 'https://lisbonvoices.example/a', finalUrl: at.finalUrl ?? 'https://lisbonvoices.example/a', status: at.status ?? 200, html: page(opts) });
const rules = (r) => r.findings.map((f) => `${f.rule}:${f.level}`);

test('reading text excludes menus, footers and scripts', () => {
  const t = mainText(page({ body: 'one two three' }));
  assert.equal(countWords(t), 3 + 4, 'body words + the h1 inside the article');
  assert.ok(!/menu|footer|js/.test(t));
});

test('a long original article with few ads is OK', () => {
  const r = score({ ads: 2 });
  assert.equal(r.verdict, 'ok');
  assert.equal(r.measures.adSlots, 2);
  assert.ok(r.measures.words > 700);
});

test('thin pages fail, short pages warn', () => {
  assert.deepEqual(rules(score({ body: words(THRESHOLDS.minWords - 50) })), ['thin:fail']);
  assert.deepEqual(rules(score({ body: words(THRESHOLDS.minWords + 50) })), ['short:warn']);
});

test('too many ads for the words fails', () => {
  const r = score({ body: words(700), ads: 6 });
  assert.equal(r.verdict, 'fail');
  assert.ok(rules(r).includes('too-many-ads:fail'));
});

test('broken, redirected, parked and copied pages fail', () => {
  assert.ok(rules(score({}, { status: 404 })).includes('not-working:fail'));
  assert.deepEqual(rules(score({}, { status: 404 })), ['not-working:fail'], 'no content findings for a page that did not load');
  assert.ok(rules(score({}, { finalUrl: 'https://elsewhere.example/a' })).includes('redirects-away:fail'));
  assert.ok(rules(score({ title: 'Coming soon', body: words(400) })).includes('parked:fail'));
  assert.ok(rules(score({ head: '<link rel="canonical" href="https://bignews.example/story">' })).includes('copied:fail'));
  assert.deepEqual(rules(score({ head: '<link rel="canonical" href="https://www.lisbonvoices.example/a">' })), [], 'our own canonical is fine');
});

test('sensitive topics are flagged for the ad writer, not failed', () => {
  const r = score({ title: 'Cyclist killed in crash on the Marginal' });
  assert.equal(r.verdict, 'warn');
  assert.ok(rules(r).includes('sensitive-negative:warn'));
  const s = score({ title: 'Eleições autárquicas: o que muda' });
  assert.equal(s.topics.metaEuAllowed, false);
});

test('Auto ads is noted: the real ad count can be higher', () => {
  const r = score({ head: '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1234567890123456"></script>' });
  assert.ok(rules(r).includes('auto-ads:info'));
  assert.equal(r.verdict, 'ok', 'info alone does not warn');
});

test('only pages on our own sites are opened', async () => {
  const opened = [];
  const fetchImpl = async (url) => (opened.push(url), { status: 200, url, text: async () => page() });
  const s = createPageScorer({ sites: [{ domain: 'lisbonvoices.example' }], fetchImpl });
  await assert.rejects(s.score('https://evil.example/'), /not one of our sites/);
  await assert.rejects(s.score('not a url'), /not a web address/);
  await assert.rejects(createPageScorer({ sites: [], fetchImpl }).score('https://lisbonvoices.example/'), /No sites listed/);
  assert.equal(opened.length, 0);
  assert.equal((await s.score('https://news.lisbonvoices.example/a')).verdict, 'ok', 'subdomains of our sites count');
});

test('a page that cannot be opened is a fail with the reason, not a crash', async () => {
  const s = createPageScorer({ sites: [{ domain: 'lisbonvoices.example' }], fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND'); } });
  const r = await s.score('https://lisbonvoices.example/a');
  assert.equal(r.verdict, 'fail');
  assert.match(r.findings[0].message, /ENOTFOUND/);
  assert.equal(r.findings.filter((f) => f.rule === 'not-working').length, 1);
});

test('read() for the ad writer: only our sites are opened, and it returns the article text', async () => {
  const html = '<html><head><title>T</title></head><body><nav>menu</nav><article><h1>Lisbon food festival</h1><p>The festival returns to Belém in June.</p></article></body></html>';
  const opened = [];
  const ps = createPageScorer({ sites: [{ domain: 'lisbonvoices.pt' }], fetchImpl: async (u) => (opened.push(u), { ok: true, status: 200, url: u, text: async () => html }) });
  const r = await ps.read('https://lisbonvoices.pt/food');
  assert.equal(r.ok, true);
  assert.equal(r.title, 'Lisbon food festival');
  assert.match(r.text, /returns to Belém/);
  assert.doesNotMatch(r.text, /menu/);
  const other = await ps.read('https://evil.example/x');
  assert.equal(other.ok, false);
  assert.equal(opened.length, 1, 'never opens a page that is not ours');
  assert.equal((await createPageScorer({ sites: [] }).read('https://lisbonvoices.pt/x')).ok, false);
});
