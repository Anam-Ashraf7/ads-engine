// PROTOTYPE: AdSense setup checker, read-only, switched OFF until ADSENSE_ENABLED=true in server/.env.local.
// gads-server.mjs serves these routes under /api/adsense/. For every site in our list it answers one question:
// "what is the next step before this site shows ads?" It reads two things and changes nothing:
//   1. Each site's own pages: is our AdSense code in the page, and is our line in /ads.txt?
//   2. The AdSense account (Management API, read-only scope): is the domain added, what is its review state, is Auto ads on?
//
// What Google's docs say, and what follows from it here:
// - Head code: <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-…"
//   crossorigin="anonymous"></script>. Ownership can also be shown with <meta name="google-adsense-account"
//   content="ca-pub-…"> or the ads.txt line. https://support.google.com/adsense/answer/12169212
// - ads.txt line: "google.com, pub-…, DIRECT, f08c47fec0942fa0", in the root directory of the site.
//   https://support.google.com/adsense/answer/12171612
// - Sites API: only get and list (no add). Fields: name, reportingDimensionId, domain, state, autoAdsEnabled.
//   States: REQUIRES_REVIEW, GETTING_READY (a few days, sometimes 2-4 weeks), READY, NEEDS_ATTENTION.
//   List: up to 10,000 per page with nextPageToken. Scope adsense.readonly is enough.
//   https://developers.google.com/adsense/management/reference/rest/v2/accounts.sites
// - Since March 2023 subdomains can't be added as their own site; only domains can.
//   https://support.google.com/adsense/answer/12170421 . Whether a new subdomain shows ads under an approved domain is
//   not stated by Google, so a subdomain is shown as "covered by <domain> (not confirmed)", never as plain Ready.
// - Adding a site, requesting review and turning on Auto ads are done by a person in AdSense: the normal API can't.
//   https://support.google.com/adsense/answer/9130110 , https://support.google.com/adsense/answer/9261307
import { readFileSync, existsSync } from 'node:fs';

export const ADSENSE_SCOPE = 'https://www.googleapis.com/auth/adsense.readonly';
const API = 'https://adsense.googleapis.com/v2';
const CACHE_MS = 30 * 60_000;
const FETCH_TIMEOUT_MS = 8000;
const PARALLEL = 8;
export const PLATFORMS = ['custom', 'wordpress', 'webflow', 'other'];
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** What a person does to put the code in, per kind of site. Shown next to each site that is missing it. */
export const HOW_TO_INSTALL = {
  custom: 'Paste the code once into the shared page layout, inside <head>. Every page built from it gets the code.',
  wordpress: 'In WordPress admin, install "Site Kit by Google", connect AdSense and allow it to place the code. Needs an admin login.',
  webflow: 'In Webflow: Site settings → Custom code → Head code, paste the code, then publish. Needs edit access to the site.',
  other: "Use the platform's \"custom code\" or \"head code\" setting, then publish. Needs edit access to the site.",
};

export const normalizePub = (v) => {
  const m = String(v ?? '').trim().match(/^(?:ca-)?pub-(\d{10,20})$/);
  return m ? `pub-${m[1]}` : null;
};
const bare = (d) => d.toLowerCase().replace(/^www\./, '');

/** Reads and checks the site list. Each entry: { domain, platform, access, note? }. */
export function parseSites(list) {
  if (!Array.isArray(list)) throw new Error('The site list must be a JSON array of { "domain", "platform", "access" }.');
  const seen = new Set();
  return list.map((s, i) => {
    const domain = String(s?.domain ?? '').trim().toLowerCase();
    if (!DOMAIN_RE.test(domain)) throw new Error(`Site list, entry ${i + 1}: "${s?.domain}" is not a domain like example.com (no https://, no path).`);
    if (seen.has(domain)) throw new Error(`Site list: ${domain} is listed twice.`);
    seen.add(domain);
    const platform = String(s?.platform ?? 'other').toLowerCase();
    if (!PLATFORMS.includes(platform)) throw new Error(`Site list, ${domain}: platform must be one of ${PLATFORMS.join(', ')}.`);
    if (typeof s?.access !== 'boolean') throw new Error(`Site list, ${domain}: "access" must be true or false (can we edit this site?).`);
    return { domain, platform, access: s.access, note: s?.note ? String(s.note).slice(0, 200) : undefined };
  });
}

/** Our site list (server/sites.json, or ADSENSE_SITES_FILE). A missing file is an empty list. Used by the AdSense
 *  checker, the page scorer and the policy check (which pages count as ours). */
export function readSites(env, { readFile = readFileSync, exists = existsSync, resolvePath = (p) => p } = {}) {
  const name = env.ADSENSE_SITES_FILE || 'sites.json';
  const file = resolvePath(name);
  if (!exists(file)) return [];
  let raw;
  try {
    raw = JSON.parse(readFile(file, 'utf8'));
  } catch (err) {
    throw new Error(`The site list ${name} is not valid JSON: ${err.message}`);
  }
  return parseSites(raw);
}

export function adsenseConfig(env, io = {}) {
  const enabled = String(env.ADSENSE_ENABLED ?? '').toLowerCase() === 'true';
  if (!enabled) return { enabled, pub: null, sites: [] };
  const pub = normalizePub(env.ADSENSE_PUBLISHER_ID);
  if (!pub) throw new Error('ADSENSE_PUBLISHER_ID must be your publisher ID, like pub-1234567890123456 (AdSense → Account → Account information).');
  return { enabled, pub, sites: readSites(env, io) };
}

/** Looks for our code in a page's HTML. Pure, so it can be tested. */
export function findCode(html, pub) {
  const id = pub.slice('pub-'.length);
  const text = String(html ?? '');
  const script = new RegExp(`adsbygoogle\\.js\\?client=ca-pub-${id}(?!\\d)`).test(text);
  const meta = new RegExp(`<meta[^>]+name=["']google-adsense-account["'][^>]+content=["']ca-pub-${id}["']|<meta[^>]+content=["']ca-pub-${id}["'][^>]+name=["']google-adsense-account["']`, 'i').test(text);
  const other = !script && /adsbygoogle\.js\?client=ca-pub-\d+/.test(text);
  return { script, meta, otherPublisher: other };
}

/** Looks for our line in ads.txt. Pure. Comments after # are ignored, as the ads.txt format allows. */
export function findAdsTxt(text, pub) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*/, '').split(',').map((x) => x.trim().toLowerCase()))
    .some((f) => f[0] === 'google.com' && f[1] === pub && f[2] === 'direct');
}

/** The single next step for one site, from everything we know about it. Pure. */
export function nextStep(site) {
  const { access, code, adsTxt, adsense } = site;
  const blockers = [];
  if (!access) return { stage: 'no-access', ready: false, step: 'Get edit access to this site (its code, WordPress admin or Webflow). Without it we cannot add the AdSense code.' };
  if (code?.error) blockers.push(`Could not open the site: ${code.error}`);
  const hasCode = !!(code?.script || code?.meta);
  if (code?.otherPublisher) return { stage: 'other-publisher', ready: false, step: 'The page has AdSense code with a different publisher ID. Replace it with ours.' };
  if (!adsense) {
    if (!hasCode) return { stage: 'no-code', ready: false, step: `Add our AdSense code to the site. ${HOW_TO_INSTALL[site.platform]}`, blockers };
    return { stage: 'not-in-adsense', ready: false, step: 'Add this domain in AdSense → Sites → New site, verify, then click "Request review".', blockers };
  }
  if (adsense.coveredBy) {
    if (!hasCode) return { stage: 'no-code', ready: false, step: `Add our AdSense code to the site. ${HOW_TO_INSTALL[site.platform]}`, blockers };
    return { stage: 'subdomain', ready: false, step: `Subdomain of ${adsense.coveredBy} (${adsense.state.replace(/_/g, ' ').toLowerCase()}). Google doesn't say whether ads show here without their own approval: check the live page.`, blockers };
  }
  if (adsense.state === 'REQUIRES_REVIEW') return { stage: 'requires-review', ready: false, step: hasCode ? 'In AdSense → Sites, verify this site and click "Request review".' : `Add our AdSense code first, then request review in AdSense. ${HOW_TO_INSTALL[site.platform]}`, blockers };
  if (adsense.state === 'GETTING_READY') return { stage: 'getting-ready', ready: false, step: 'Google is reviewing it. Nothing to do: usually a few days, sometimes 2–4 weeks.', blockers };
  if (adsense.state === 'NEEDS_ATTENTION') return { stage: 'needs-attention', ready: false, step: 'AdSense says this site needs fixing. Open AdSense → Sites to see why.', blockers };
  if (adsense.state !== 'READY') return { stage: 'unknown', ready: false, step: `AdSense reports state "${adsense.state}". Check AdSense → Sites.`, blockers };
  if (!hasCode) return { stage: 'no-code', ready: false, step: `Approved, but our code is not on the page. ${HOW_TO_INSTALL[site.platform]}`, blockers };
  if (!adsense.autoAdsEnabled) return { stage: 'auto-ads-off', ready: false, step: 'Approved. Turn on Auto ads: AdSense → Ads → Edit next to this site → Auto ads on → Apply to site. (Or place ad units by hand.)', blockers };
  if (!adsTxt) blockers.push('Add our line to /ads.txt (AdSense recommends it).');
  return { stage: 'showing', ready: true, step: 'Ready, code in place, Auto ads on: Google can show ads here.', blockers };
}

export function hintFor(status, message = '') {
  if (status === 403 && /scope|insufficient/i.test(message)) return 'The saved Google login has no AdSense permission yet. Set ADSENSE_ENABLED=true, run "npm run login" again and tick the AdSense box.';
  if (status === 403) return 'This Google login has no access to the AdSense account. Sign in with a user of that AdSense account.';
  if (status === 401) return 'The saved Google login was refused. Run "npm run login" again.';
  return null;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

export function createAdsense({ cfg, accessToken, fetchImpl = fetch, now = () => new Date() }) {
  const cache = new Map();
  const cached = async (key, make) => {
    const hit = cache.get(key);
    if (hit && now().getTime() - hit.at < CACHE_MS) return hit.value;
    const value = await make();
    cache.set(key, { at: now().getTime(), value });
    return value;
  };

  async function call(url) {
    const r = await fetchImpl(url, { headers: { Authorization: `Bearer ${await accessToken()}` } });
    const text = await r.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text.slice(0, 500) };
    }
    if (!r.ok) {
      const msg = json.error?.message ?? `HTTP ${r.status}`;
      throw Object.assign(new Error(`AdSense: ${msg}`), { http: r.status, hint: hintFor(r.status, msg), google: json.error });
    }
    return json;
  }

  async function listAll(url, key) {
    const all = [];
    let token = '';
    do {
      const json = await call(`${url}?pageSize=10000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`);
      all.push(...(json[key] ?? []));
      token = json.nextPageToken ?? '';
    } while (token);
    return all;
  }

  /** The AdSense account for our publisher ID, and its sites. */
  const account = () =>
    cached('account', async () => {
      const accounts = await listAll(`${API}/accounts`, 'accounts');
      const mine = accounts.find((a) => String(a.name ?? '').endsWith(`/${cfg.pub}`));
      if (!mine) throw Object.assign(new Error(`This Google login can't see AdSense account ${cfg.pub}. It sees: ${accounts.map((a) => a.name).join(', ') || 'none'}.`), { httpCode: 403 });
      const sites = await listAll(`${API}/${mine.name}/sites`, 'sites');
      return { name: mine.name, displayName: mine.displayName ?? null, sites: sites.map((s) => ({ domain: String(s.domain ?? '').toLowerCase(), state: s.state ?? 'STATE_UNSPECIFIED', autoAdsEnabled: !!s.autoAdsEnabled })) };
    });

  async function fetchText(url) {
    const r = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { 'User-Agent': 'ads-engine-setup-check/1.0', Accept: 'text/html,text/plain,*/*' } });
    const text = r.ok ? (await r.text()).slice(0, 3_000_000) : '';
    return { status: r.status, text };
  }

  /** Opens the site's home page and /ads.txt. Only domains from our own list are ever opened. */
  const checkSite = (domain) =>
    cached(`site:${domain}`, async () => {
      const [home, txt] = await Promise.allSettled([fetchText(`https://${domain}/`), fetchText(`https://${domain}/ads.txt`)]);
      const code = home.status === 'fulfilled' ? (home.value.status < 400 ? findCode(home.value.text, cfg.pub) : { script: false, meta: false, otherPublisher: false, error: `home page answered HTTP ${home.value.status}` }) : { script: false, meta: false, otherPublisher: false, error: String(home.reason?.message ?? home.reason).slice(0, 120) };
      const adsTxt = txt.status === 'fulfilled' && txt.value.status < 400 ? findAdsTxt(txt.value.text, cfg.pub) : false;
      return { code, adsTxt, checkedAt: now().toISOString() };
    });

  /** Matches a site to its AdSense entry: same domain (ignoring www.), else a parent domain (subdomain). */
  function match(domain, adsSites) {
    const d = bare(domain);
    const same = adsSites.find((s) => bare(s.domain) === d);
    if (same) return same;
    const parent = adsSites.filter((s) => d.endsWith('.' + bare(s.domain))).sort((a, b) => b.domain.length - a.domain.length)[0];
    return parent ? { ...parent, coveredBy: parent.domain } : null;
  }

  const steps = {
    async health() {
      if (!cfg.enabled) return { ok: true, enabled: false, httpStatus: 200, summary: 'AdSense is not connected (ADSENSE_ENABLED is off). The AdSense tab shows sample data.' };
      const acc = await account();
      return { ok: true, enabled: true, httpStatus: 200, publisher: cfg.pub, account: acc.name, adsenseSites: acc.sites.length, listedSites: cfg.sites.length, summary: `AdSense account ${acc.displayName ?? acc.name}: ${acc.sites.length} sites in AdSense, ${cfg.sites.length} in our list.` };
    },

    /** One row per site: ours from the site list, plus any domain in AdSense that isn't in our list. */
    async sites(refresh = false) {
      if (refresh) cache.clear();
      const acc = await account();
      const listed = cfg.sites;
      const extra = acc.sites.filter((s) => !listed.some((l) => bare(l.domain) === bare(s.domain))).map((s) => ({ domain: s.domain, platform: 'other', access: null, unlisted: true }));
      const rows = await pool([...listed, ...extra], PARALLEL, async (s) => {
        const adsense = match(s.domain, acc.sites);
        const live = s.access === false ? null : await checkSite(s.domain);
        const row = { ...s, adsense, code: live?.code ?? null, adsTxt: live?.adsTxt ?? null, checkedAt: live?.checkedAt ?? null };
        return { ...row, ...nextStep({ ...row, access: s.access !== false }) };
      });
      const count = (st) => rows.filter((r) => r.stage === st).length;
      const showing = count('showing');
      return {
        ok: true,
        httpStatus: 200,
        publisher: cfg.pub,
        snippet: snippet(cfg.pub),
        howTo: HOW_TO_INSTALL,
        rows,
        totals: { sites: rows.length, showing, noAccess: count('no-access'), noCode: count('no-code'), waiting: count('getting-ready'), toDo: rows.length - showing - count('getting-ready') },
        summary: `${showing} of ${rows.length} sites can show ads. ${count('getting-ready')} waiting for Google, ${count('no-access')} without edit access.`,
      };
    },
  };

  const off = () => Object.assign(new Error('AdSense is not connected (ADSENSE_ENABLED is off).'), { httpCode: 409 });
  const on = (fn) => (...a) => (cfg.enabled ? fn(...a) : Promise.reject(off()));
  const routes = [
    ['GET', /^\/api\/adsense\/health$/, 'adsense-health', () => steps.health()],
    ['GET', /^\/api\/adsense\/sites$/, 'adsense-sites', on((cid, m, b, url) => steps.sites(url.searchParams.get('refresh') === '1'))],
  ];
  return { steps, routes };
}

/** The three things a person pastes, for our publisher ID. */
export function snippet(pub) {
  const id = pub.slice('pub-'.length);
  return {
    head: `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-${id}" crossorigin="anonymous"></script>`,
    meta: `<meta name="google-adsense-account" content="ca-pub-${id}">`,
    adsTxt: `google.com, pub-${id}, DIRECT, f08c47fec0942fa0`,
  };
}
