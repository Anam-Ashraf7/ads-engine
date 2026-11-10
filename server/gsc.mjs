// PROTOTYPE: read-only Google Search Console connection, built from Google's own docs and switched OFF until
// GSC_ENABLED=true in server/.env.local. gads-server.mjs serves these routes under /api/seo/. It uses the same Google
// login as Google Ads, so that login must also have the read-only Search Console permission (npm run login asks for
// it while GSC_ENABLED=true). Nothing here can change anything in Search Console.
//
// What the docs say, and what follows from it here:
// - Scope: webmasters.readonly is enough for every call used here (sites.list, searchAnalytics.query, urlInspection).
//   https://developers.google.com/webmaster-tools/v1/how-tos/authorizing
// - searchAnalytics.query: dimensions date/query/page/country/device, up to 25,000 rows a request (default 1,000), dates
//   in Pacific Time. dataState "final" (default) returns only finished days; "all" adds fresh days that "may still change",
//   flagged by metadata.first_incomplete_date. It returns the top rows only, not every row.
//   https://developers.google.com/webmaster-tools/v1/searchanalytics/query
// - Data normally arrives in 2-3 days, up to a week for a new site. Rare searches are hidden, so search terms never add
//   up to the site total. https://support.google.com/webmasters/answer/96568
// - Search types: web, news (the News tab in Google Search), discover, googleNews (news.google.com and the News app),
//   image, video. Discover and Google News record no position and have no search terms; Discover has no devices either.
//   https://support.google.com/webmasters/answer/7042828 (position "not recorded" for Discover and Google News)
//   https://support.google.com/webmasters/answer/9216516 (Discover: page, country, date, Discover appearance)
//   https://support.google.com/webmasters/answer/10083653 (Google News: page, country, device, date)
// - Search Console keeps 16 months of data. https://developers.google.com/search/blog/2018/01/introducing-new-search-console
// - URL inspection: one URL at a time, only the version in Google's index, 2,000 a day and 600 a minute per site.
//   https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect
// - Limits: 1,200 queries a minute per site and per user. https://developers.google.com/webmaster-tools/limits

export const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const V3 = 'https://www.googleapis.com/webmasters/v3';
const INSPECT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const CACHE_MS = 30 * 60_000;
const MAX_DAYS = 480; // about 16 months, the most Search Console keeps
const TOP_ROWS = { query: 250, page: 100, country: 50, device: 5 };
export const SEARCH_TYPES = ['web', 'news', 'discover', 'googleNews', 'image', 'video'];
/** The breakdowns Google offers for each search type. */
export const DIMENSIONS = {
  web: ['query', 'page', 'country', 'device'],
  news: ['query', 'page', 'country', 'device'],
  image: ['query', 'page', 'country', 'device'],
  video: ['query', 'page', 'country', 'device'],
  discover: ['page', 'country'],
  googleNews: ['page', 'country', 'device'],
};
export const NO_POSITION = new Set(['discover', 'googleNews']);
const SPLIT_TYPES = ['web', 'news', 'discover', 'googleNews'];
const INSPECT_PER_DAY = 2000;
// A full user can read everything; a restricted user most things. "Unverified" means no access yet.
const CAN_READ = new Set(['siteOwner', 'siteFullUser', 'siteRestrictedUser']);

export function gscConfig(env) {
  const enabled = String(env.GSC_ENABLED ?? '').toLowerCase() === 'true';
  const sites = String(env.GSC_SITES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const s of sites) if (!/^(https?:\/\/.+\/|sc-domain:[^/]+)$/.test(s)) throw new Error(`GSC_SITES: "${s}" must look like https://example.com/ (with the slash at the end) or sc-domain:example.com, exactly as Search Console shows it.`);
  return { enabled, sites };
}

/** YYYY-MM-DD in Pacific Time, the time zone Search Console reports in. */
export const pacificDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

/** Whether a page address belongs to a Search Console property (URL-prefix or domain). */
export function belongsTo(siteUrl, pageUrl) {
  let u;
  try {
    u = new URL(pageUrl);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;
  if (siteUrl.startsWith('sc-domain:')) {
    const d = siteUrl.slice('sc-domain:'.length).toLowerCase();
    return u.hostname === d || u.hostname.endsWith('.' + d);
  }
  return u.href.startsWith(siteUrl);
}

export function hintFor(status, message = '') {
  if (status === 403 && /scope/i.test(message)) return 'The saved Google login has no Search Console permission yet. Set GSC_ENABLED=true, run "npm run login" again and tick the Search Console box.';
  if (status === 403) return 'The signed-in Google account has no access to this site in Search Console. Add it under Search Console > Settings > Users and permissions.';
  if (status === 401) return 'The saved Google login was refused. Run "npm run login" again.';
  if (status === 429) return 'Search Console says too many requests. Wait a minute and try again.';
  return null;
}

const totalsOf = (row) => ({ clicks: row?.clicks ?? 0, impressions: row?.impressions ?? 0, ctr: row?.ctr ?? 0, position: row?.position ?? null });
const rowsOf = (json) => (json.rows ?? []).map((r) => ({ key: r.keys?.[0] ?? '', clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position ?? null }));
const typeOf = (t) => {
  const v = t || 'web';
  if (!SEARCH_TYPES.includes(v)) throw Object.assign(new Error(`Unknown search type "${v}". Use one of: ${SEARCH_TYPES.join(', ')}.`), { httpCode: 400 });
  return v;
};

export function createGsc({ cfg, accessToken, fetchImpl = fetch, now = () => new Date() }) {
  const cache = new Map();
  const fresh = (key) => {
    const hit = cache.get(key);
    return hit && now().getTime() - hit.at < CACHE_MS ? hit : null;
  };
  const cached = async (key, make) => {
    const hit = fresh(key);
    if (hit) return hit.value;
    const value = await make();
    cache.set(key, { at: now().getTime(), value });
    return value;
  };

  async function call(method, url, body) {
    const r = await fetchImpl(url, {
      method,
      headers: { Authorization: `Bearer ${await accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text.slice(0, 500) };
    }
    if (!r.ok) {
      const msg = json.error?.message ?? `HTTP ${r.status}`;
      throw Object.assign(new Error(`Search Console: ${msg}`), { http: r.status, hint: hintFor(r.status, msg), google: json.error });
    }
    return json;
  }

  const query = (siteUrl, body) => call('POST', `${V3}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, body);

  /** Properties this login can read, narrowed to GSC_SITES when it is set. */
  async function readableSites() {
    const json = await cached('sites', () => call('GET', `${V3}/sites`));
    const all = (json.siteEntry ?? []).map((s) => ({ siteUrl: s.siteUrl, permissionLevel: s.permissionLevel, readable: CAN_READ.has(s.permissionLevel) }));
    const listed = cfg.sites.length ? all.filter((s) => cfg.sites.includes(s.siteUrl)) : all;
    const missing = cfg.sites.filter((s) => !all.some((x) => x.siteUrl === s));
    return { all, sites: listed.filter((s) => s.readable), missing };
  }

  async function allowed(siteUrl) {
    const { sites } = await readableSites();
    if (!sites.some((s) => s.siteUrl === siteUrl)) throw Object.assign(new Error(`${siteUrl} is not a Search Console site this server may read${cfg.sites.length ? ' (GSC_SITES)' : ''}.`), { httpCode: 403 });
  }

  /** The newest finished day. Search Console runs about 2-3 days behind, so "today" is never it. */
  async function lastFinalDay(siteUrl, type = 'web') {
    const end = pacificDate(now());
    const json = await query(siteUrl, { startDate: addDays(end, -14), endDate: end, dimensions: ['date'], type, rowLimit: 20 });
    const dates = (json.rows ?? []).map((r) => r.keys[0]).sort();
    return dates.at(-1) ?? null;
  }

  async function periodTotals(siteUrl, days, type = 'web') {
    const last = await lastFinalDay(siteUrl, type);
    if (!last) return { last: null };
    const start = addDays(last, -(days - 1));
    const [cur, prev] = await Promise.all([
      query(siteUrl, { startDate: start, endDate: last, type }),
      query(siteUrl, { startDate: addDays(start, -days), endDate: addDays(start, -1), type }),
    ]);
    return { last, start, totals: totalsOf(cur.rows?.[0]), previous: totalsOf(prev.rows?.[0]) };
  }

  /** Clicks by where they came from (web, News tab, Discover, Google News), on the same dates as web search. */
  function sourceSplit(siteUrl, n) {
    return cached(`src:${siteUrl}:${n}`, async () => {
      const last = await lastFinalDay(siteUrl, 'web');
      if (!last) return [];
      const start = addDays(last, -(n - 1));
      return Promise.all(
        SPLIT_TYPES.map(async (type) => {
          try {
            const [cur, prev] = await Promise.all([query(siteUrl, { startDate: start, endDate: last, type }), query(siteUrl, { startDate: addDays(start, -n), endDate: addDays(start, -1), type })]);
            return { type, totals: totalsOf(cur.rows?.[0]), previous: totalsOf(prev.rows?.[0]) };
          } catch (err) {
            return { type, error: err.message };
          }
        }),
      );
    });
  }

  // Page checks made by this server today (Pacific Time), per site. Google allows 2,000 a day per site; checks made
  // elsewhere (in Search Console itself, or other tools) count too but can't be seen here.
  const checks = new Map();
  const checkKey = (siteUrl) => `${siteUrl}|${pacificDate(now())}`;

  const dayCount = (v) => Math.min(MAX_DAYS, Math.max(1, Math.round(Number(v) || 28)));

  const steps = {
    async health() {
      if (!cfg.enabled) return { ok: true, enabled: false, httpStatus: 200, summary: 'Search Console is not connected (GSC_ENABLED is off). The SEO page shows sample data.' };
      try {
        const { all, sites, missing } = await readableSites();
        const warn = missing.length ? ` Not found for this login: ${missing.join(', ')}.` : '';
        return {
          ok: true,
          enabled: true,
          warn: !!missing.length || !sites.length,
          httpStatus: 200,
          sites,
          others: all.filter((s) => !sites.includes(s)).map(({ siteUrl, permissionLevel }) => ({ siteUrl, permissionLevel })),
          summary: sites.length ? `Search Console connected: ${sites.length} site${sites.length > 1 ? 's' : ''} readable.${warn}` : `Search Console connected, but this login can read no sites yet.${warn}`,
        };
      } catch (err) {
        return { ok: false, enabled: true, httpStatus: err.http ?? 0, summary: err.message, hint: err.hint ?? null };
      }
    },

    /** Every readable site: web search this period vs the one before, ending on the newest finished day. */
    async overview(days) {
      const n = dayCount(days);
      const { sites } = await readableSites();
      const out = [];
      for (let i = 0; i < sites.length; i += 4) {
        const batch = sites.slice(i, i + 4);
        out.push(
          ...(await Promise.all(
            batch.map(async (s) => {
              try {
                return { siteUrl: s.siteUrl, ...(await cached(`ov:${s.siteUrl}:${n}`, () => periodTotals(s.siteUrl, n))) };
              } catch (err) {
                return { siteUrl: s.siteUrl, error: err.message, hint: err.hint ?? null };
              }
            }),
          )),
        );
      }
      return { ok: true, httpStatus: 200, days: n, sites: out, summary: `Read ${out.length} site${out.length === 1 ? '' : 's'} from Search Console.` };
    },

    /** One site and one search type in depth: totals, day by day (fresh days flagged), top rows, and the source split. */
    async performance(siteUrl, days, searchType) {
      await allowed(siteUrl);
      const n = dayCount(days);
      const type = typeOf(searchType);
      return cached(`perf:${siteUrl}:${n}:${type}`, async () => {
        const [p, sources] = await Promise.all([periodTotals(siteUrl, n, type), sourceSplit(siteUrl, n)]);
        const base = { ok: true, httpStatus: 200, siteUrl, days: n, type, hasPosition: !NO_POSITION.has(type), sources };
        if (!p.last)
          return {
            ...base,
            empty: true,
            summary: type === 'discover' ? 'No Discover data. Google shows Discover only after a site reaches a minimum number of Discover impressions.' : 'No data for this yet. Google says a new site can take up to a week to show any.',
          };
        const range = { startDate: p.start, endDate: p.last, type };
        const dims = DIMENSIONS[type];
        const top = (dim) => (dims.includes(dim) ? query(siteUrl, { ...range, dimensions: [dim], rowLimit: TOP_ROWS[dim] }).then(rowsOf) : Promise.resolve(undefined));
        const [daily, queries, pages, countries, devices] = await Promise.all([
          // "all" adds the newest days that Google is still counting, so the chart reaches today.
          query(siteUrl, { startDate: p.start, endDate: pacificDate(now()), dimensions: ['date'], type, dataState: 'all', rowLimit: MAX_DAYS + 10 }),
          top('query'),
          top('page'),
          top('country'),
          top('device'),
        ]);
        const firstIncomplete = daily.metadata?.first_incomplete_date ?? addDays(p.last, 1);
        return {
          ...base,
          lastFinal: p.last,
          start: p.start,
          totals: p.totals,
          previous: p.previous,
          daily: rowsOf(daily).map((r) => ({ date: r.key, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position, final: r.key < firstIncomplete })).sort((a, b) => a.date.localeCompare(b.date)),
          queries,
          pages,
          countries,
          devices,
          summary: `Search data ${p.start} to ${p.last} (Pacific Time).`,
        };
      });
    },

    /** Index status of one page, as Google last saw it. Counts against 2,000 a day per site, so it's cached. */
    async inspect(siteUrl, pageUrl) {
      await allowed(siteUrl);
      if (!belongsTo(siteUrl, pageUrl)) throw Object.assign(new Error(`${pageUrl} is not part of ${siteUrl}.`), { httpCode: 400 });
      const key = checkKey(siteUrl);
      if (!fresh(`ins:${pageUrl}`) && (checks.get(key) ?? 0) >= INSPECT_PER_DAY)
        throw Object.assign(new Error(`Google allows ${INSPECT_PER_DAY.toLocaleString('en-GB')} page checks a day per site, and this site has used them. Try again tomorrow (Pacific Time).`), { httpCode: 429 });
      const result = await cached(`ins:${pageUrl}`, async () => {
        checks.set(key, (checks.get(key) ?? 0) + 1);
        const json = await call('POST', INSPECT, { inspectionUrl: pageUrl, siteUrl, languageCode: 'en-GB' });
        const r = json.inspectionResult ?? {};
        const ix = r.indexStatusResult ?? {};
        return {
          ok: true,
          httpStatus: 200,
          pageUrl,
          verdict: ix.verdict ?? 'VERDICT_UNSPECIFIED',
          coverageState: ix.coverageState ?? null,
          indexingState: ix.indexingState ?? null,
          robotsTxtState: ix.robotsTxtState ?? null,
          pageFetchState: ix.pageFetchState ?? null,
          lastCrawlTime: ix.lastCrawlTime ?? null,
          googleCanonical: ix.googleCanonical ?? null,
          userCanonical: ix.userCanonical ?? null,
          crawledAs: ix.crawledAs ?? null,
          link: r.inspectionResultLink ?? null,
          summary: ix.coverageState ?? `Verdict: ${ix.verdict ?? 'unknown'}`,
        };
      });
      return { ...result, checksToday: checks.get(key) ?? 0, checksLimit: INSPECT_PER_DAY };
    },
  };

  const off = () => Object.assign(new Error('Search Console is not connected (GSC_ENABLED is off).'), { httpCode: 409 });
  const on = (fn) => (...a) => (cfg.enabled ? fn(...a) : Promise.reject(off()));
  const routes = [
    ['GET', /^\/api\/seo\/health$/, 'seo-health', () => steps.health()],
    ['GET', /^\/api\/seo\/overview$/, 'seo-overview', on((cid, m, b, url) => steps.overview(url.searchParams.get('days')))],
    ['GET', /^\/api\/seo\/performance$/, 'seo-performance', on((cid, m, b, url) => steps.performance(url.searchParams.get('site') ?? '', url.searchParams.get('days'), url.searchParams.get('type')))],
    ['POST', /^\/api\/seo\/inspect$/, 'seo-inspect', on((cid, m, b) => steps.inspect(String(b.site ?? ''), String(b.url ?? '')))],
  ];
  return { steps, routes };
}
