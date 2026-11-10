// node --test server/gsc.test.mjs — Search Console module against a fake Google, no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, belongsTo, createGsc, gscConfig, hintFor, pacificDate } from './gsc.mjs';

const NOW = new Date('2026-11-10T18:00:00Z'); // 10 Nov in Pacific Time
const json = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

/** A fake Search Console: finished days up to 7 Nov, fresh days 8–10 Nov. Records every call. */
function fakeGoogle({ sites = [{ siteUrl: 'https://a.example/', permissionLevel: 'siteOwner' }], fail } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method: init.method, body, auth: init.headers.Authorization });
    if (fail) return json(fail.status, { error: { message: fail.message } });
    if (url.endsWith('/webmasters/v3/sites')) return json(200, { siteEntry: sites });
    if (url.includes('urlInspection')) return json(200, { inspectionResult: { inspectionResultLink: 'https://search.google.com/x', indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed', pageFetchState: 'SUCCESSFUL' } } });
    const last = body.dataState === 'all' ? '2026-11-10' : '2026-11-07';
    if (body.dimensions?.[0] === 'date') {
      const rows = [];
      for (let d = body.startDate; d <= body.endDate && d <= last; d = addDays(d, 1)) rows.push({ keys: [d], clicks: 10, impressions: 200, ctr: 0.05, position: 4 });
      return json(200, { rows, ...(body.dataState === 'all' ? { metadata: { first_incomplete_date: '2026-11-08' } } : {}) });
    }
    if (body.dimensions?.length) return json(200, { rows: [{ keys: ['x'], clicks: 5, impressions: 50, ctr: 0.1, position: 2 }] });
    const n = (Date.parse(body.endDate) - Date.parse(body.startDate)) / 86_400_000 + 1;
    const share = { web: 1, news: 0.1, discover: 0.5, googleNews: 0.2 }[body.type ?? 'web'] ?? 1;
    const noPosition = body.type === 'discover' || body.type === 'googleNews';
    return json(200, { rows: [{ clicks: 10 * n * share, impressions: 200 * n * share, ctr: 0.05, ...(noPosition ? {} : { position: 4 }) }] });
  };
  return { calls, fetchImpl };
}
const make = (g, cfg = { enabled: true, sites: [] }) => createGsc({ cfg, accessToken: async () => 'tok', fetchImpl: g.fetchImpl, now: () => NOW });

test('config: off by default, and site addresses must match Search Console exactly', () => {
  assert.deepEqual(gscConfig({}), { enabled: false, sites: [] });
  assert.deepEqual(gscConfig({ GSC_ENABLED: 'TRUE', GSC_SITES: 'https://a.example/, sc-domain:b.example' }).sites, ['https://a.example/', 'sc-domain:b.example']);
  assert.throws(() => gscConfig({ GSC_SITES: 'https://a.example' }), /slash at the end/);
});

test('dates are Pacific Time, like Search Console', () => {
  assert.equal(pacificDate(new Date('2026-11-10T05:00:00Z')), '2026-11-09');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('a page must belong to the property before it is inspected', () => {
  assert.equal(belongsTo('https://a.example/', 'https://a.example/news/1'), true);
  assert.equal(belongsTo('https://a.example/', 'https://b.example/'), false);
  assert.equal(belongsTo('sc-domain:a.example', 'https://www.a.example/x'), true);
  assert.equal(belongsTo('sc-domain:a.example', 'https://nota.example/x'), false);
  assert.equal(belongsTo('sc-domain:a.example', 'ftp://a.example/x'), false);
});

test('off: health says so, and every data route refuses without calling Google', async () => {
  const g = fakeGoogle();
  const gsc = make(g, { enabled: false, sites: [] });
  assert.equal((await gsc.steps.health()).enabled, false);
  const perf = gsc.routes.find((r) => r[2] === 'seo-performance');
  await assert.rejects(perf[3](null, null, {}, new URL('http://x/api/seo/performance?site=https://a.example/')), (e) => e.httpCode === 409);
  assert.equal(g.calls.length, 0);
});

test('health lists only readable sites, narrowed by GSC_SITES', async () => {
  const g = fakeGoogle({ sites: [{ siteUrl: 'https://a.example/', permissionLevel: 'siteFullUser' }, { siteUrl: 'https://b.example/', permissionLevel: 'siteUnverifiedUser' }, { siteUrl: 'sc-domain:c.example', permissionLevel: 'siteOwner' }] });
  const all = await make(g).steps.health();
  assert.deepEqual(all.sites.map((s) => s.siteUrl), ['https://a.example/', 'sc-domain:c.example']);
  const one = await make(g, { enabled: true, sites: ['sc-domain:c.example', 'https://gone.example/'] }).steps.health();
  assert.deepEqual(one.sites.map((s) => s.siteUrl), ['sc-domain:c.example']);
  assert.equal(one.warn, true);
  assert.match(one.summary, /gone\.example/);
});

test('performance ends on the newest finished day and compares with the period before', async () => {
  const g = fakeGoogle();
  const r = await make(g).steps.performance('https://a.example/', 28);
  assert.equal(r.lastFinal, '2026-11-07');
  assert.equal(r.start, '2026-10-11');
  assert.equal(r.totals.clicks, 280);
  assert.equal(r.previous.clicks, 280);
  // The chart reaches today; days Google is still counting are flagged.
  assert.equal(r.daily.at(-1).date, '2026-11-10');
  assert.equal(r.daily.find((d) => d.date === '2026-11-07').final, true);
  assert.equal(r.daily.find((d) => d.date === '2026-11-08').final, false);
  // Every call is a read, with the property in the path and a row limit inside Google's 25,000.
  for (const c of g.calls) {
    assert.equal(c.auth, 'Bearer tok');
    if (c.body) assert.ok(!c.body.rowLimit || c.body.rowLimit <= 25000);
  }
  assert.ok(g.calls.some((c) => c.url.includes('/sites/https%3A%2F%2Fa.example%2F/searchAnalytics/query')));
});

test('performance is cached, so a reload does not spend quota', async () => {
  const g = fakeGoogle();
  const gsc = make(g);
  await gsc.steps.performance('https://a.example/', 7);
  const n = g.calls.length;
  await gsc.steps.performance('https://a.example/', 7);
  assert.equal(g.calls.length, n);
});

test('a site the login cannot read is refused before any data call', async () => {
  const g = fakeGoogle();
  await assert.rejects(make(g).steps.performance('https://other.example/', 28), (e) => e.httpCode === 403);
  assert.ok(g.calls.every((c) => c.url.endsWith('/sites')));
});

test('inspection checks the page belongs to the site, then reads its index status', async () => {
  const g = fakeGoogle();
  const gsc = make(g);
  await assert.rejects(gsc.steps.inspect('https://a.example/', 'https://evil.example/'), (e) => e.httpCode === 400);
  const r = await gsc.steps.inspect('https://a.example/', 'https://a.example/news');
  assert.equal(r.verdict, 'PASS');
  assert.equal(r.coverageState, 'Submitted and indexed');
  const call = g.calls.find((c) => c.url.includes('urlInspection'));
  assert.deepEqual(call.body, { inspectionUrl: 'https://a.example/news', siteUrl: 'https://a.example/', languageCode: 'en-GB' });
});

test('a login without the Search Console permission gets a plain fix', async () => {
  const g = fakeGoogle({ fail: { status: 403, message: 'Request had insufficient authentication scopes.' } });
  const h = await make(g).steps.health();
  assert.equal(h.ok, false);
  assert.match(h.hint, /npm run login/);
  assert.equal(hintFor(403, 'User does not have sufficient permission'), 'The signed-in Google account has no access to this site in Search Console. Add it under Search Console > Settings > Users and permissions.');
});

test('a new site with no data yet says so instead of showing zeros', async () => {
  const g = fakeGoogle();
  const empty = { ...g, fetchImpl: async (url, init) => (url.endsWith('/sites') ? g.fetchImpl(url, init) : json(200, {})) };
  const r = await make(empty).steps.performance('https://a.example/', 28);
  assert.equal(r.empty, true);
  assert.match(r.summary, /up to a week/);
});

test('Discover asks only for what Google offers: no search terms, no devices, no position', async () => {
  const g = fakeGoogle();
  const r = await make(g).steps.performance('https://a.example/', 28, 'discover');
  assert.equal(r.type, 'discover');
  assert.equal(r.hasPosition, false);
  assert.equal(r.queries, undefined);
  assert.equal(r.devices, undefined);
  assert.ok(Array.isArray(r.pages) && Array.isArray(r.countries));
  assert.equal(r.totals.position, null);
  const asked = g.calls.filter((c) => c.body?.type === 'discover').flatMap((c) => c.body.dimensions ?? []);
  assert.ok(!asked.includes('query') && !asked.includes('device'));
});

test('every report carries where the clicks came from, on the same dates', async () => {
  const g = fakeGoogle();
  const r = await make(g).steps.performance('https://a.example/', 28);
  assert.deepEqual(r.sources.map((s) => s.type), ['web', 'news', 'discover', 'googleNews']);
  assert.deepEqual(r.sources.map((s) => s.totals.clicks), [280, 28, 140, 56]);
});

test('an unknown search type is refused', async () => {
  await assert.rejects(make(fakeGoogle()).steps.performance('https://a.example/', 28, 'shopping'), (e) => e.httpCode === 400);
});

test('page checks are counted per site per day, and a repeat check is free', async () => {
  const g = fakeGoogle();
  const gsc = make(g);
  const a = await gsc.steps.inspect('https://a.example/', 'https://a.example/1');
  const b = await gsc.steps.inspect('https://a.example/', 'https://a.example/1');
  const c = await gsc.steps.inspect('https://a.example/', 'https://a.example/2');
  assert.deepEqual([a.checksToday, b.checksToday, c.checksToday], [1, 1, 2]);
  assert.equal(c.checksLimit, 2000);
  assert.equal(g.calls.filter((x) => x.url.includes('urlInspection')).length, 2);
});
