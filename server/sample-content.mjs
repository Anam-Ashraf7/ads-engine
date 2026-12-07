// Made-up articles for the dashboard's sample sites (server/sample-content.json). When the server can't read a real
// article page (sample sites aren't real, so it never can), the ad writer and image maker use one of these instead,
// so they have something specific to sell. Never used for a page we *can* read, and never sent anywhere but the AI.
import { existsSync, readFileSync } from 'node:fs';

/** @returns {{ find(url: string): null | { title: string, text: string, url: string, sample: true } , count: number }} */
export function loadSampleContent(file) {
  let sites = {};
  try {
    if (existsSync(file)) sites = JSON.parse(readFileSync(file, 'utf8')).sites ?? {};
  } catch {
    sites = {}; // a broken sample file must never stop the server
  }
  const find = (url) => {
    let u;
    try {
      u = new URL(String(url));
    } catch {
      return null;
    }
    const site = sites[u.hostname.replace(/^www\./, '')];
    const articles = site?.articles ?? [];
    if (!articles.length) return null;
    // The exact article if the address names one, else the site's most popular one.
    const a = articles.find((x) => x.url === u.href || new URL(x.url).pathname === u.pathname) ?? articles.find((x) => x.popular) ?? articles[0];
    const aboutSite = [site.about, site.newsletter].filter(Boolean).join(' ');
    // The file marks made-up businesses as fictional (the repo is public); those notes are for people, not for the ad.
    const body = String(a.text).split(/\n\s*\n/).filter((p) => !/fictional|sample site|fittizi|fictíci/i.test(p)).join('\n\n');
    return { title: a.title, url: a.url, text: `${body}\n\nAbout the site (${site.name}): ${aboutSite}`, sample: true };
  };
  /** All made-up pages of one sample site (About + articles), for the voice card. Null if it isn't a sample site. */
  const pagesOf = (host) => {
    const site = sites[String(host ?? '').replace(/^www\./, '')];
    if (!site) return null;
    const strip = (t) => String(t).split(/\n\s*\n/).filter((p) => !/fictional|sample site|fittizi|fictÃ­ci/i.test(p)).join('\n\n');
    return [{ kind: 'about', title: `About ${site.name}`, url: null, text: [site.about, site.newsletter].filter(Boolean).join('\n\n') }, ...(site.articles ?? []).map((a) => ({ kind: 'post', title: a.title, url: a.url, text: strip(a.text) }))];
  };
  return { find, pagesOf, count: Object.keys(sites).length };
}
