// PROTOTYPE: made-up Google Search data in exactly the shape server/gsc.mjs returns from the Search Console API, so a
// real site drops into the same screens. The sample copies the API's habits on purpose:
// - the newest finished day is 2 days behind, and the last days are flagged as still being counted;
// - search terms don't add up to the total, because Google hides rare searches and returns top rows only;
// - average position is weighted by impressions, and lower is better;
// - Discover and Google News have no position and no search terms; Discover has no devices.
//   https://support.google.com/webmasters/answer/7042828 · /9216516 · /10083653
import { LAST_DAY, campaignsBySite, siteById, siteMetrics, type Site } from './mock';
import { googleDetail, seeded, split } from './details';
import { subjectOf } from './meta';

export const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

export type SearchType = 'web' | 'news' | 'discover' | 'googleNews';
export const SEARCH_TYPES: { key: SearchType; label: string; long: string }[] = [
  { key: 'web', label: 'Web search', long: 'Google Search results (the "All" tab)' },
  { key: 'news', label: 'News tab', long: 'The News tab in Google Search' },
  { key: 'discover', label: 'Discover', long: "Google's Discover feed on phones" },
  { key: 'googleNews', label: 'Google News', long: 'news.google.com and the Google News app' },
];
export const typeLabel = (t: SearchType) => SEARCH_TYPES.find((x) => x.key === t)!.label;
export const hasPosition = (t: SearchType) => t !== 'discover' && t !== 'googleNews';
const DIMS: Record<SearchType, ('query' | 'page' | 'country' | 'device')[]> = {
  web: ['query', 'page', 'country', 'device'],
  news: ['query', 'page', 'country', 'device'],
  discover: ['page', 'country'],
  googleNews: ['page', 'country', 'device'],
};

export interface SearchTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null; // null for Discover and Google News, which record none
}
export interface SearchRow extends SearchTotals {
  key: string;
}
export interface SearchDay extends SearchTotals {
  date: string;
  final: boolean;
}
export interface SourceSplit {
  type: SearchType;
  totals?: SearchTotals;
  previous?: SearchTotals;
  error?: string;
}
/** One site and one search type: what GET /api/seo/performance returns. */
export interface SeoReport {
  siteUrl: string;
  days: number;
  type?: SearchType;
  hasPosition?: boolean;
  sources?: SourceSplit[];
  empty?: boolean;
  summary?: string;
  lastFinal?: string;
  start?: string;
  totals?: SearchTotals;
  previous?: SearchTotals;
  daily?: SearchDay[];
  queries?: SearchRow[];
  pages?: SearchRow[];
  countries?: SearchRow[];
  devices?: SearchRow[];
}

export const LAST_FINAL = addDays(LAST_DAY, -2);
export const siteUrlOf = (s: Site) => `https://${s.domain}/`;

// ---------- one rule for "worth a look", used on every SEO screen ----------
/** Clicks down this much on the period before counts as a drop that needs a look. */
export const DROP_ALERT = -0.2;
export const changeOf = (now: number, before: number) => (before ? (now - before) / before : 0);
/** "bad" only when the drop rule is met, "good" for a clear rise, otherwise neutral. */
export const changeTone = (change: number) => (change <= DROP_ALERT ? 'bad' : change >= 0.1 ? 'good' : '');

/** Click rate by position: a steep curve, as in every published study. Only shapes the sample. */
const ctrAt = (pos: number) => Math.min(0.42, 0.3 / Math.pow(Math.max(1, pos), 0.95));

export function totalsOf(rows: SearchTotals[]): SearchTotals {
  const clicks = rows.reduce((a, r) => a + r.clicks, 0);
  const impressions = rows.reduce((a, r) => a + r.impressions, 0);
  const withPos = rows.filter((r) => r.position != null);
  const posImpr = withPos.reduce((a, r) => a + r.impressions, 0);
  const posW = withPos.reduce((a, r) => a + r.position! * r.impressions, 0);
  return { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: posImpr ? posW / posImpr : null };
}

/** How big each source is next to web search, per site, and how its click rate behaves. Sample only. */
function shape(s: Site, type: SearchType) {
  const v = seeded(`seo-shape:${s.id}:${type}`);
  if (type === 'news') return { factor: 0.04 + v() * 0.05, posFactor: 0.7, ctr: 0, spiky: 0.2 };
  if (type === 'discover') return { factor: 0.12 + v() * 0.35, posFactor: 0, ctr: 0.035 + v() * 0.03, spiky: 1.4 };
  if (type === 'googleNews') return { factor: 0.03 + v() * 0.06, posFactor: 0, ctr: 0.02 + v() * 0.02, spiky: 0.6 };
  return { factor: 1, posFactor: 1, ctr: 0, spiky: 0 };
}

/** Day by day for the whole sample period, including the 2 newest days that are still being counted. */
function sampleDays(s: Site, type: SearchType): SearchDay[] {
  const vary = seeded(`seo-days:${s.id}:${type}`);
  const sh = shape(s, type);
  const google = 0.84 + seeded(`seo-days:${s.id}:web`)() * 0.08; // Google's share of organic visits
  const fresh = [0.55, 0.25]; // the newest days are only partly counted
  return s.days.map((d, i) => {
    const age = s.days.length - 1 - i; // 0 = LAST_DAY
    const counted = age < 2 ? fresh[1 - age] : 1;
    // Sites that are growing climb a little over the months, so position changes between periods.
    const drift = 1 - (d.organic ? 0.0009 : 0) * (i - s.days.length / 2) * (s.seo.avgPosition > 10 ? 1 : 0.5);
    const spike = sh.spiky ? Math.max(0.2, 1 + (vary() - 0.5) * sh.spiky + (vary() < 0.04 ? sh.spiky * 2 : 0)) : 1;
    const clicks = Math.round(d.organic * google * sh.factor * spike * counted);
    const position = hasPosition(type) ? Math.max(1, s.seo.avgPosition * sh.posFactor * drift * (0.92 + vary() * 0.16)) : null;
    const ctr = position != null ? ctrAt(position) * (0.85 + vary() * 0.3) : sh.ctr * (0.85 + vary() * 0.3);
    const impressions = clicks ? Math.round(clicks / ctr) : 0;
    return { date: d.date, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position, final: age >= 2 };
  });
}

function queryNames(s: Site, type: SearchType) {
  const who = subjectOf(s).toLowerCase();
  const brand = s.domain.split('.')[0].replace(/-/g, ' ');
  if (type === 'news')
    return [
      { q: `${who} news`, pos: 0.4, w: 30 },
      { q: `${who} today`, pos: 0.6, w: 18 },
      { q: `${who} council`, pos: 0.8, w: 12 },
      { q: `${who} police`, pos: 1.1, w: 9 },
      { q: `${who} traffic`, pos: 1.3, w: 7 },
      { q: `${who} weather warning`, pos: 1.6, w: 5 },
    ];
  // The first few match the sample Google Ads keywords, so the paid-vs-free check has something to find.
  return [
    { q: who, pos: 0.35, w: 22 },
    { q: brand, pos: 0.1, w: 14 },
    { q: `${who} news`, pos: 0.3, w: 16 },
    { q: `${who} events`, pos: 0.6, w: 9 },
    { q: `things to do ${who}`, pos: 1.1, w: 8 },
    { q: `what's on ${who}`, pos: 0.9, w: 6 },
    { q: `${who} today`, pos: 0.7, w: 6 },
    { q: `${who} guide`, pos: 1.4, w: 4 },
    { q: `${who} weather`, pos: 2.2, w: 3 },
    { q: `${who} restaurants`, pos: 1.8, w: 3 },
    { q: `${who} jobs`, pos: 2.6, w: 2 },
    { q: `${who} traffic`, pos: 1.5, w: 2 },
  ];
}

function rows(names: string[], weights: number[], t: SearchTotals, positions: (number | null)[]): SearchRow[] {
  const clicks = split(t.clicks, weights);
  return names
    .map((key, i) => {
      const p = positions[i];
      const position = p == null ? null : Math.max(1, p);
      const rate = position == null ? t.ctr || 0.03 : ctrAt(position);
      const impressions = Math.max(clicks[i], Math.round(clicks[i] / rate));
      return { key, clicks: clicks[i], impressions, ctr: impressions ? clicks[i] / impressions : 0, position };
    })
    .filter((r) => r.impressions > 0)
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
}

const COUNTRY3: Record<Site['country'], string> = { Portugal: 'prt', Spain: 'esp', Italy: 'ita', UK: 'gbr', US: 'usa' };
export const COUNTRY_NAME: Record<string, string> = { prt: 'Portugal', esp: 'Spain', ita: 'Italy', gbr: 'United Kingdom', usa: 'United States', bra: 'Brazil', fra: 'France', deu: 'Germany', irl: 'Ireland', can: 'Canada', che: 'Switzerland', mex: 'Mexico', arg: 'Argentina' };
const NEAR: Record<Site['country'], string[]> = { Portugal: ['bra', 'fra', 'gbr'], Spain: ['mex', 'arg', 'fra'], Italy: ['che', 'deu', 'fra'], UK: ['irl', 'usa', 'esp'], US: ['can', 'gbr', 'mex'] };
export const DEVICE_NAME: Record<string, string> = { MOBILE: 'Mobile', DESKTOP: 'Computer', TABLET: 'Tablet' };

const cache = new Map<string, SeoReport>();
const periodSlices = (all: SearchDay[], n: number) => {
  const lastIdx = all.length - 3; // LAST_FINAL
  return { lastIdx, cur: all.slice(Math.max(0, lastIdx - n + 1), lastIdx + 1), prev: all.slice(Math.max(0, lastIdx - 2 * n + 1), Math.max(0, lastIdx - n + 1)) };
};

/** Clicks by source on the same dates. */
function sampleSources(s: Site, n: number): SourceSplit[] {
  return SEARCH_TYPES.map(({ key }) => {
    const { cur, prev } = periodSlices(sampleDays(s, key), n);
    return { type: key, totals: totalsOf(cur), previous: totalsOf(prev) };
  });
}

/** The sample report for one site, one search type, over `n` days ending on the newest finished day. */
export function sampleReport(s: Site, n: number, type: SearchType = 'web'): SeoReport {
  const key = `${s.id}:${n}:${type}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const all = sampleDays(s, type);
  const { lastIdx, cur, prev } = periodSlices(all, n);
  const siteUrl = siteUrlOf(s);
  const totals = totalsOf(cur);
  const base = { siteUrl, days: n, type, hasPosition: hasPosition(type) };
  if (!totals.impressions) {
    const r: SeoReport = { ...base, empty: true, summary: s.state === 'Building' ? "This site isn't live yet, so Google has no search data for it." : 'No search data in this period.' };
    cache.set(key, r);
    return r;
  }
  const vary = seeded(`seo:${s.id}:${type}`);
  const dims = DIMS[type];
  const pos = (f: number) => (hasPosition(type) ? s.seo.avgPosition * shape(s, type).posFactor * f : null);
  let queries: SearchRow[] | undefined;
  if (dims.includes('query')) {
    const names = queryNames(s, type);
    // Google hides rare searches and returns only the top rows: here 25–45% of clicks can't be named.
    const named = 0.55 + vary() * 0.2;
    queries = rows(
      names.map((x) => x.q),
      names.map((x) => x.w * (0.7 + vary() * 0.6)),
      { ...totals, clicks: Math.round(totals.clicks * named) },
      names.map((x, i) => (type === 'web' && i === 1 ? 1 + vary() * 0.4 : pos(x.pos * (0.7 + vary() * 0.6)))),
    );
  }
  const slug = s.domain.split('.')[0];
  const paths = type === 'web' || type === 'news'
    ? ['', 'news/', 'events/', 'whats-on/', 'guide/', `news/${slug}-council-budget-vote`, 'events/weekend/', 'about/', 'contact/']
    : [`news/${slug}-council-budget-vote`, `news/${slug}-new-bridge-opens`, `news/${slug}-best-cafes`, `news/${slug}-storm-damage`, `news/${slug}-school-results`, 'events/weekend/'];
  const pages = rows(
    paths.map((p) => siteUrl + p),
    paths.map((_, i) => (paths.length - i) ** 2 * (0.7 + vary() * 0.6)),
    totals,
    paths.map((_, i) => (type === 'web' && i === 0 ? 1.5 : pos(0.6 + vary() * 0.9))),
  );
  const home = COUNTRY3[s.country];
  const countries = rows([home, ...NEAR[s.country]], [86 + vary() * 8, 4, 3, 2], totals, [0, 1, 2, 3].map((i) => pos(i ? 1.6 : 0.95)));
  const devices = dims.includes('device') ? rows(['MOBILE', 'DESKTOP', 'TABLET'], [64 + vary() * 10, 30, 4], totals, [1, 1.15, 1.05].map((f) => pos(f))) : undefined;
  const start = cur[0].date;
  const r: SeoReport = {
    ...base,
    sources: sampleSources(s, n),
    lastFinal: LAST_FINAL,
    start,
    totals,
    previous: totalsOf(prev),
    daily: all.slice(Math.max(0, lastIdx - n + 1)),
    queries,
    pages,
    countries,
    devices,
    summary: `Search data ${start} to ${LAST_FINAL} (Pacific Time).`,
  };
  cache.set(key, r);
  return r;
}

/** What visits are worth on this site: (AdSense + sponsor revenue) ÷ visits over the same days. Sample. */
export function revenuePerVisit(s: Site, n: number) {
  const m = siteMetrics(s, n);
  return m.visits ? m.revenue / m.visits : 0;
}

export interface Overlap {
  query: string;
  position: number;
  freeClicks: number;
  paidClicks: number;
  paidSpend: number;
  campaign: string;
  campaignId: string;
}
/**
 * Web searches where the site already ranks in the top 3 for free and also pays for Google Ads clicks.
 * Not a verdict: ads can still add clicks on top of the free ones, so a budget test decides.
 */
export function paidOverlap(siteId: string, report: SeoReport, range: number): Overlap[] {
  const out: Overlap[] = [];
  const s = siteById.get(siteId);
  if (!s || !report.queries || (report.type ?? 'web') !== 'web') return out;
  for (const c of campaignsBySite.get(siteId) ?? []) {
    if (c.type !== 'Search') continue;
    for (const k of googleDetail(c, range).keywords) {
      const q = report.queries.find((x) => x.key === k.name);
      if (q && q.position != null && q.position <= 3 && k.clicks > 0) out.push({ query: k.name, position: q.position, freeClicks: q.clicks, paidClicks: k.clicks, paidSpend: k.spend, campaign: c.name, campaignId: c.id });
    }
  }
  return out.sort((a, b) => b.paidSpend - a.paidSpend);
}

/** Index check: what POST /api/seo/inspect returns. */
export interface Inspection {
  pageUrl: string;
  verdict: 'PASS' | 'FAIL' | 'NEUTRAL' | 'VERDICT_UNSPECIFIED' | string;
  coverageState: string | null;
  indexingState: string | null;
  robotsTxtState: string | null;
  pageFetchState: string | null;
  lastCrawlTime: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  crawledAs: string | null;
  link: string | null;
  checksToday?: number;
  checksLimit?: number;
}
let sampleChecks = 0;
/** Sample index check. The states are real ones from Google's Page indexing report. */
export function sampleInspection(siteUrl: string, pageUrl: string): Inspection {
  const vary = seeded(`ins:${pageUrl}`);
  const roll = vary();
  const crawled = `${addDays(LAST_DAY, -Math.round(1 + vary() * 12))}T0${Math.round(vary() * 9)}:14:00Z`;
  sampleChecks++;
  const base = { pageUrl, robotsTxtState: 'ALLOWED', crawledAs: 'MOBILE', userCanonical: pageUrl, lastCrawlTime: crawled, pageFetchState: 'SUCCESSFUL', indexingState: 'INDEXING_ALLOWED', link: `https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(siteUrl)}&id=${encodeURIComponent(pageUrl)}`, checksToday: sampleChecks, checksLimit: 2000 };
  if (roll < 0.7) return { ...base, verdict: 'PASS', coverageState: 'Submitted and indexed', googleCanonical: pageUrl };
  if (roll < 0.8) return { ...base, verdict: 'NEUTRAL', coverageState: 'Crawled - currently not indexed', googleCanonical: null };
  if (roll < 0.88) return { ...base, verdict: 'NEUTRAL', coverageState: "Excluded by 'noindex' tag", indexingState: 'BLOCKED_BY_META_TAG', googleCanonical: null };
  if (roll < 0.95) return { ...base, verdict: 'NEUTRAL', coverageState: 'Alternate page with proper canonical tag', userCanonical: siteUrl, googleCanonical: siteUrl };
  return { ...base, verdict: 'FAIL', coverageState: 'Not found (404)', pageFetchState: 'NOT_FOUND', googleCanonical: null };
}
