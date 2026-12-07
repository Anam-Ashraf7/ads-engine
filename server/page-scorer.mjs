// Page scorer: decides whether an article page may receive PAID visitors. Reads the page; changes nothing.
// Google disapproves ads that send people to pages "with more ads than original content", copied content, doorway pages,
// parked or "coming soon" pages, and pages that don't work (https://support.google.com/adspolicy/answer/16427718 ,
// https://support.google.com/adspolicy/answer/6368661). AdSense won't approve sites without enough unique content
// (https://support.google.com/adsense/answer/12176698). None of these pages gives numbers, so the thresholds below are
// OURS and open (spec: questions Q-S1, Q-S2).
//
// Result: verdict ok | warn | fail, the findings behind it, and the measurements, so a person can see why.
import { hits, NEGATIVE_EVENTS, SOCIAL_ISSUES } from './policy-words.mjs';
import { photoFromHtml } from './image-maker.mjs';

export const THRESHOLDS = {
  minWords: 300, // below: fail (thin page)
  goodWords: 500, // below: warn
  minWordsPerAd: 150, // fewer words per ad slot written in the page: fail (too many ads)
  goodWordsPerAd: 250, // below: warn
};
const FETCH_TIMEOUT_MS = 10_000;
const MAX_HTML = 3_000_000;
const PARKED = /(under construction|coming soon|domain (is )?for sale|buy this domain|this domain is parked|em construcao|brevemente|en construccion|proximamente|in costruzione|prossimamente)/i;

const decode = (s) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const strip = (html) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const first = (html, re) => (re.exec(html)?.[1] ?? '').trim();

/** The page's own reading text: the largest <article>, else <main>, else <body>, without menus, scripts and footers. */
export function mainText(html) {
  const clean = String(html ?? '').replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const articles = [...clean.matchAll(/<article[\s\S]*?<\/article>/gi)].map((m) => m[0]).sort((a, b) => b.length - a.length);
  let h = articles[0] || first(clean, /<main[^>]*>([\s\S]*?)<\/main>/i) || first(clean, /<body[^>]*>([\s\S]*?)<\/body>/i) || clean;
  h = h.replace(/<(nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ');
  return strip(h);
}
export const countWords = (text) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

/** Scores one fetched page. Pure, so it can be tested without the network. */
export function scorePage({ url, finalUrl, status, html }) {
  const findings = [];
  const add = (rule, level, message) => findings.push({ rule, level, message });
  const asked = new URL(url);
  const landed = new URL(finalUrl || url);
  const bare = (h) => h.toLowerCase().replace(/^www\./, '');
  const page = String(html ?? '');

  if (status >= 400 || status === 0) add('not-working', 'fail', `The page answered HTTP ${status || 'nothing'}. Google disapproves ads to pages that don't work.`);
  if (landed.protocol !== 'https:') add('not-https', 'fail', 'The page is not on https.');
  if (bare(landed.hostname) !== bare(asked.hostname)) add('redirects-away', 'fail', `The address redirects to another site (${landed.hostname}). Google disapproves redirects to a different domain.`);

  const title = strip(first(page, /<title[^>]*>([\s\S]*?)<\/title>/i));
  const h1 = strip(first(page, /<h1[^>]*>([\s\S]*?)<\/h1>/i));
  const text = mainText(page);
  const words = countWords(text);
  const canonical = first(page, /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) || first(page, /<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["']/i);
  const noindex = /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(page);
  const adSlots = (page.match(/<ins[^>]+class=["'][^"']*adsbygoogle/gi) ?? []).length + (page.match(/<iframe[^>]+src=["'][^"']*(googlesyndication|doubleclick)\./gi) ?? []).length;
  const autoAds = /adsbygoogle\.js\?client=ca-pub-/i.test(page);
  const wordsPerAd = adSlots ? Math.round(words / adSlots) : null;

  if (status > 0 && status < 400 && PARKED.test(`${title} ${h1} ${text.slice(0, 600)}`)) add('parked', 'fail', 'Looks like a parked, "coming soon" or "under construction" page.');
  if (status > 0 && status < 400 && words < THRESHOLDS.minWords) add('thin', 'fail', `Only ${words} words of article text (our minimum is ${THRESHOLDS.minWords}). Google and AdSense reject pages with little original content.`);
  else if (status > 0 && status < 400 && words < THRESHOLDS.goodWords) add('short', 'warn', `${words} words of article text: short (we aim for ${THRESHOLDS.goodWords}+).`);
  if (canonical) {
    try {
      const c = new URL(canonical, landed);
      if (bare(c.hostname) !== bare(landed.hostname)) add('copied', 'fail', `The page says its original is on ${c.hostname} (canonical link). Google rejects content copied from another source.`);
    } catch {
      /* a broken canonical link is not our concern here */
    }
  }
  if (wordsPerAd !== null && wordsPerAd < THRESHOLDS.minWordsPerAd) add('too-many-ads', 'fail', `${adSlots} ad slots for ${words} words (${wordsPerAd} words per ad; our minimum is ${THRESHOLDS.minWordsPerAd}). Google calls pages with more ads than content arbitrage.`);
  else if (wordsPerAd !== null && wordsPerAd < THRESHOLDS.goodWordsPerAd) add('many-ads', 'warn', `${adSlots} ad slots for ${words} words: on the heavy side.`);
  if (autoAds) add('auto-ads', 'info', 'Auto ads is on: Google adds ads when the page runs, so the real number of ads can be higher than counted here.');
  if (noindex) add('noindex', 'warn', 'The page asks search engines not to index it. Fine for ads, but check it is not a thin or duplicate page.');

  const topic = `${title} ${h1} ${text.slice(0, 2000)}`;
  const neg = hits(topic, NEGATIVE_EVENTS);
  if (neg.length) add('sensitive-negative', 'warn', `The article is about ${neg.slice(0, 4).join(', ')}. Ads for it must not use this as the hook (Google can suspend for it).`);
  const social = hits(topic, SOCIAL_ISSUES);
  if (social.length) add('sensitive-social', 'warn', `The article touches ${social.slice(0, 4).join(', ')}. Meta does not allow social-issue ads in the EU, and needs authorization elsewhere.`);

  const verdict = findings.some((f) => f.level === 'fail') ? 'fail' : findings.some((f) => f.level === 'warn') ? 'warn' : 'ok';
  return {
    url: landed.href,
    verdict,
    findings,
    measures: { status, title, h1, words, adSlots, wordsPerAd, autoAds, canonical: canonical || null, noindex },
    topics: { negativeEvents: neg, socialIssues: social, metaEuAllowed: social.length === 0 },
  };
}

export function createPageScorer({ sites, fetchImpl = fetch }) {
  const bare = (h) => h.toLowerCase().replace(/^www\./, '');
  const ours = (host) => sites.some((s) => bare(host) === bare(s.domain) || bare(host).endsWith('.' + bare(s.domain)));

  async function score(rawUrl) {
    let u;
    try {
      u = new URL(String(rawUrl ?? '').trim());
    } catch {
      throw Object.assign(new Error('That is not a web address. Paste the full article link, starting with https://'), { httpCode: 400 });
    }
    if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Only http and https pages can be scored.'), { httpCode: 400 });
    if (!sites.length) throw Object.assign(new Error('No sites listed yet. Add our sites to server/sites.json: only pages on our own sites are scored.'), { httpCode: 409 });
    if (!ours(u.hostname)) throw Object.assign(new Error(`${u.hostname} is not one of our sites (server/sites.json). Only our own pages are scored.`), { httpCode: 403 });
    let status = 0;
    let html = '';
    let finalUrl = u.href;
    try {
      const r = await fetchImpl(u.href, { redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { 'User-Agent': 'ads-engine-page-scorer/1.0', Accept: 'text/html' } });
      status = r.status;
      finalUrl = r.url || u.href;
      html = (await r.text()).slice(0, MAX_HTML);
    } catch (err) {
      const out = scorePage({ url: u.href, finalUrl, status: 0, html: '' });
      out.findings.unshift({ rule: 'not-working', level: 'fail', message: `Could not open the page: ${String(err?.message ?? err).slice(0, 120)}` });
      out.findings = out.findings.filter((f, i, a) => a.findIndex((x) => x.rule === f.rule) === i);
      return out;
    }
    return scorePage({ url: u.href, finalUrl, status, html });
  }

  /** The article's title and reading text, for the ad writer. Same guard: only pages on our own sites are opened. */
  async function read(rawUrl) {
    let u;
    try {
      u = new URL(/^https?:\/\//i.test(String(rawUrl ?? '').trim()) ? String(rawUrl).trim() : `https://${String(rawUrl ?? '').trim()}`);
    } catch {
      return { ok: false, reason: 'not a web address' };
    }
    if (!sites.length) return { ok: false, reason: 'no sites in our site list yet, so no page is opened' };
    if (!ours(u.hostname)) return { ok: false, reason: `${u.hostname} is not in our site list` };
    try {
      const r = await fetchImpl(u.href, { redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { 'User-Agent': 'ads-engine-ad-writer/1.0', Accept: 'text/html' } });
      if (!r.ok) return { ok: false, reason: `the page answered HTTP ${r.status}` };
      const html = (await r.text()).slice(0, MAX_HTML);
      const title = decode(first(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() || decode(first(html, /<title[^>]*>([\s\S]*?)<\/title>/i)).trim();
      return { ok: true, url: r.url || u.href, title, text: mainText(html), photo: photoFromHtml(html, r.url || u.href) };
    } catch (err) {
      return { ok: false, reason: `could not open it (${String(err?.message ?? err).slice(0, 80)})` };
    }
  }

  const routes = [
    [
      'POST',
      /^\/api\/checks\/page$/,
      'score-page',
      async (cid, m, b) => {
        const r = await score(b.url);
        return { ok: true, httpStatus: 200, ...r, summary: `${r.verdict === 'ok' ? 'OK for paid visitors' : r.verdict === 'warn' ? 'OK with warnings' : 'Not OK for paid visitors'}: ${r.measures.words} words, ${r.measures.adSlots} ad slots in the page.` };
      },
    ],
  ];
  return { score, read, routes };
}
