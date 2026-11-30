// node --test server/adsense.test.mjs — AdSense setup checker against a fake Google and fake sites, no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adsenseConfig, createAdsense, findAdsTxt, findCode, nextStep, normalizePub, parseSites, snippet } from './adsense.mjs';

const PUB = 'pub-1234567890123456';
const HEAD = snippet(PUB).head;
const text = (status, body) => ({ ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

/** Fake AdSense API plus fake websites. Records every URL opened. */
function fake({ adsSites = [], pages = {}, txts = {}, accounts = [{ name: `accounts/${PUB}`, displayName: 'Test' }] } = {}) {
  const opened = [];
  const fetchImpl = async (url) => {
    opened.push(url);
    if (url.startsWith('https://adsense.googleapis.com/v2/accounts?')) return text(200, { accounts });
    if (url.startsWith(`https://adsense.googleapis.com/v2/accounts/${PUB}/sites?`)) return text(200, { sites: adsSites });
    const u = new URL(url);
    if (u.pathname === '/ads.txt') return u.hostname in txts ? text(200, txts[u.hostname]) : text(404, 'not found');
    if (u.hostname in pages) return text(200, pages[u.hostname]);
    throw new Error('getaddrinfo ENOTFOUND');
  };
  return { opened, fetchImpl };
}
const make = (sites, f) => createAdsense({ cfg: { enabled: true, pub: PUB, sites: parseSites(sites) }, accessToken: async () => 't', fetchImpl: f.fetchImpl });

test('publisher ID accepts pub- and ca-pub-, rejects anything else', () => {
  assert.equal(normalizePub('ca-pub-1234567890123456'), PUB);
  assert.equal(normalizePub(' pub-1234567890123456 '), PUB);
  assert.equal(normalizePub('1234567890123456'), null);
  assert.equal(normalizePub('pub-12ab'), null);
});

test('site list: domains only, known platforms, access must be true/false, no duplicates', () => {
  assert.throws(() => parseSites([{ domain: 'https://a.com', platform: 'custom', access: true }]), /not a domain/);
  assert.throws(() => parseSites([{ domain: 'a.com', platform: 'wix', access: true }]), /platform must be/);
  assert.throws(() => parseSites([{ domain: 'a.com', platform: 'custom' }]), /access/);
  assert.throws(() => parseSites([{ domain: 'a.com', platform: 'custom', access: true }, { domain: 'A.com', platform: 'custom', access: true }]), /twice/);
  assert.deepEqual(parseSites([{ domain: 'Lisbon.Example.com', platform: 'webflow', access: false }])[0], { domain: 'lisbon.example.com', platform: 'webflow', access: false, note: undefined });
});

test('config: off means nothing is read; on needs a publisher ID; a missing site list is an empty list', () => {
  assert.deepEqual(adsenseConfig({}), { enabled: false, pub: null, sites: [] });
  assert.throws(() => adsenseConfig({ ADSENSE_ENABLED: 'true' }), /ADSENSE_PUBLISHER_ID/);
  assert.deepEqual(adsenseConfig({ ADSENSE_ENABLED: 'true', ADSENSE_PUBLISHER_ID: 'ca-pub-1234567890123456' }, { exists: () => false }).sites, []);
  assert.throws(() => adsenseConfig({ ADSENSE_ENABLED: 'true', ADSENSE_PUBLISHER_ID: PUB }, { exists: () => true, readFile: () => '{oops' }), /not valid JSON/);
});

test('finds our head code or meta tag, and notices another publisher', () => {
  assert.equal(findCode(`<head>${HEAD}</head>`, PUB).script, true);
  assert.equal(findCode(`<head>${snippet(PUB).meta}</head>`, PUB).meta, true);
  const other = findCode('<script src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-9999999999999999"></script>', PUB);
  assert.deepEqual(other, { script: false, meta: false, otherPublisher: true });
  assert.equal(findCode(HEAD.replace('3456"', '34567"'), PUB).script, false, 'a longer ID is not ours');
});

test('ads.txt: our DIRECT line counts, comments and spaces ignored, RESELLER or other IDs do not', () => {
  assert.equal(findAdsTxt('# ads\ngoogle.com,  pub-1234567890123456 , DIRECT, f08c47fec0942fa0 # ours', PUB), true);
  assert.equal(findAdsTxt('google.com, pub-1234567890123456, RESELLER, f08c47fec0942fa0', PUB), false);
  assert.equal(findAdsTxt('google.com, pub-9999999999999999, DIRECT', PUB), false);
});

test('next step follows the order: access → code → added → reviewed → Auto ads', () => {
  const base = { platform: 'wordpress', access: true, code: { script: true }, adsTxt: true };
  assert.equal(nextStep({ ...base, access: false }).stage, 'no-access');
  assert.match(nextStep({ ...base, code: { script: false } }).step, /Site Kit/);
  assert.equal(nextStep({ ...base, adsense: null }).stage, 'not-in-adsense');
  assert.equal(nextStep({ ...base, adsense: { state: 'REQUIRES_REVIEW' } }).stage, 'requires-review');
  assert.equal(nextStep({ ...base, adsense: { state: 'GETTING_READY' } }).stage, 'getting-ready');
  assert.equal(nextStep({ ...base, adsense: { state: 'NEEDS_ATTENTION' } }).stage, 'needs-attention');
  assert.equal(nextStep({ ...base, adsense: { state: 'READY', autoAdsEnabled: false } }).stage, 'auto-ads-off');
  const ok = nextStep({ ...base, adsTxt: false, adsense: { state: 'READY', autoAdsEnabled: true } });
  assert.equal(ok.ready, true);
  assert.match(ok.blockers.join(), /ads\.txt/);
  assert.equal(nextStep({ ...base, adsense: { state: 'READY', autoAdsEnabled: true, coveredBy: 'example.com' } }).ready, false, 'a subdomain is never claimed as showing');
});

test('end to end: one row per site, sites without access are never opened, AdSense-only domains are added', async () => {
  const f = fake({
    adsSites: [
      { domain: 'ready.com', state: 'READY', autoAdsEnabled: true },
      { domain: 'example.com', state: 'READY', autoAdsEnabled: true },
      { domain: 'forgotten.com', state: 'GETTING_READY', autoAdsEnabled: false },
    ],
    pages: { 'www.ready.com': `<html><head>${HEAD}</head></html>`, 'lisbon.example.com': `<head>${HEAD}</head>`, 'new.com': '<html></html>' },
    txts: { 'www.ready.com': snippet(PUB).adsTxt },
  });
  const a = make(
    [
      { domain: 'www.ready.com', platform: 'custom', access: true },
      { domain: 'lisbon.example.com', platform: 'custom', access: true },
      { domain: 'new.com', platform: 'webflow', access: true },
      { domain: 'locked.com', platform: 'wordpress', access: false },
    ],
    f,
  );
  const r = await a.steps.sites();
  const by = Object.fromEntries(r.rows.map((x) => [x.domain, x]));
  assert.equal(by['www.ready.com'].stage, 'showing', 'www. matches the bare domain in AdSense');
  assert.equal(by['lisbon.example.com'].stage, 'subdomain');
  assert.equal(by['new.com'].stage, 'no-code');
  assert.match(by['new.com'].step, /Webflow/);
  assert.equal(by['locked.com'].stage, 'no-access');
  assert.equal(by['forgotten.com'].unlisted, true);
  assert.equal(by['forgotten.com'].stage, 'getting-ready');
  assert.ok(!f.opened.some((u) => u.includes('locked.com')), 'no access: the site is not opened');
  assert.equal(by['example.com'].unlisted, true, 'the parent domain is in AdSense but not on our list');
  assert.deepEqual(r.totals, { sites: 6, showing: 1, noAccess: 1, noCode: 2, waiting: 1, toDo: 4 });
  assert.equal(r.snippet.adsTxt, `google.com, ${PUB}, DIRECT, f08c47fec0942fa0`);
});

test('a site that does not answer becomes a row with the error, not a crash', async () => {
  const f = fake({ adsSites: [] });
  const r = await make([{ domain: 'down.com', platform: 'custom', access: true }], f).steps.sites();
  assert.equal(r.rows[0].stage, 'no-code');
  assert.match(r.rows[0].code.error, /ENOTFOUND/);
});

test('wrong Google login: clear refusal naming the account it can see', async () => {
  const f = fake({ accounts: [{ name: 'accounts/pub-9999999999999999' }] });
  await assert.rejects(make([], f).steps.health(), /can't see AdSense account pub-1234567890123456.*pub-9999999999999999/);
});

test('switched off: health says so and the sites route refuses without calling Google', async () => {
  const f = fake();
  const a = createAdsense({ cfg: { enabled: false, pub: null, sites: [] }, accessToken: async () => 't', fetchImpl: f.fetchImpl });
  assert.equal((await a.steps.health()).enabled, false);
  await assert.rejects(a.routes[1][3](null, null, {}, new URL('http://x/api/adsense/sites')), /not connected/);
  assert.equal(f.opened.length, 0);
});
