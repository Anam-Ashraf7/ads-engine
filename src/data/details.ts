// PROTOTYPE: made-up breakdowns for the campaign details page. Each list is split from the campaign's own totals, so the
// parts add up to what the campaign shows. A real connection replaces this file with Google Ads and Meta reports.
import { campaignMetrics, siteById, type Campaign, type Day } from './mock';
import { campaignTotals, subjectOf, type MetaCampaign } from './meta';

export function seeded(key: string) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x9e3779b9;
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };
}

/** Splits a total by weights. Whole numbers still add up to the total. */
export function split(total: number, weights: number[], whole = true) {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const parts = weights.map((w) => (total * w) / sum);
  if (!whole) return parts;
  const out = parts.map(Math.floor);
  const left = Math.round(total) - out.reduce((a, b) => a + b, 0);
  [...parts.keys()].sort((a, b) => parts[b] - out[b] - (parts[a] - out[a])).slice(0, Math.max(0, left)).forEach((i) => out[i]++);
  return out;
}

export interface Slice {
  name: string;
  spend: number;
  impressions: number;
  clicks: number;
  results: number;
}
function slices(names: string[], weights: number[], t: Omit<Slice, 'name'>, vary: () => number): Slice[] {
  const clickW = weights.map((w) => w * (0.8 + vary() * 0.4));
  const resultW = weights.map((w) => w * (0.7 + vary() * 0.6));
  const spend = split(t.spend, weights, false);
  const impressions = split(t.impressions, weights);
  const clicks = split(t.clicks, clickW);
  const results = split(t.results, resultW);
  return names.map((name, i) => ({ name, spend: spend[i], impressions: impressions[i], clicks: clicks[i], results: results[i] }));
}

export interface DayPoint {
  date: string;
  spend: number;
  clicks: number;
  results: number;
}

// ---------- Google Ads ----------
export interface Keyword extends Slice {
  match: 'Exact' | 'Phrase' | 'Broad';
  quality: number;
}
export interface SearchTerm {
  term: string;
  keyword: string;
  clicks: number;
  results: number;
  hidden?: boolean;
}

export function googleDays(c: Campaign, days: Day[], range: number): DayPoint[] {
  const on = c.status === 'Enabled' || range > 7;
  return days.map((d) => ({
    date: d.date,
    spend: on ? (d.spend - d.metaSpend) * c.share : 0,
    clicks: on ? ((d.clicks - d.metaClicks) * c.share) / c.cpcFactor : 0,
    results: on ? d.conversions * c.share * c.convFactor : 0,
  }));
}

export function googleDetail(c: Campaign, range: number) {
  const s = siteById.get(c.siteId)!;
  const who = subjectOf(s).toLowerCase();
  const m = campaignMetrics(c, range);
  const vary = seeded(c.id);
  const totals = { spend: m.spend, impressions: m.impressions, clicks: m.clicks, results: m.conversions };

  const limited = c.platformStatus === 'Limited by budget';
  const share = 0.35 + vary() * 0.45;
  const lost = 1 - share;
  const lostToBudget = lost * (limited ? 0.75 : 0.15 + vary() * 0.3);

  const baseScore = Number(c.quality.split('/')[0]) || 6;
  const words: [string, Keyword['match']][] = [
    [`${who}`, 'Exact'],
    [`${who} news`, 'Phrase'],
    [`things to do ${who}`, 'Phrase'],
    [`${who} events`, 'Exact'],
    [`${who} guide`, 'Broad'],
    [`what's on ${who}`, 'Broad'],
  ];
  const keywords: Keyword[] = c.type === 'Search'
    ? slices(words.map(([w]) => w), [34, 23, 16, 12, 9, 6], totals, vary).map((k, i) => ({
        ...k,
        match: words[i][1],
        quality: Math.max(1, Math.min(10, baseScore + (i === 0 ? 1 : i > 3 ? -2 : 0))),
      }))
    : [];

  const terms: SearchTerm[] = [];
  keywords.slice(0, 4).forEach((k, i) => {
    const [a, b] = split(k.clicks * 0.8, [3, 2]);
    const [ra, rb] = split(k.results * 0.8, [3, 2]);
    terms.push({ term: k.name, keyword: k.name, clicks: a, results: ra });
    terms.push({ term: `${['latest', 'best', 'free', 'local'][i]} ${k.name}`, keyword: k.name, clicks: b, results: rb });
  });
  if (keywords.length) {
    const seenClicks = terms.reduce((n, t) => n + t.clicks, 0);
    const seenResults = terms.reduce((n, t) => n + t.results, 0);
    terms.sort((a, b) => b.clicks - a.clicks);
    terms.push({ term: "Other searches Google doesn't show", keyword: '', clicks: Math.max(0, m.clicks - seenClicks), results: Math.max(0, m.conversions - seenResults), hidden: true });
  }

  return {
    m,
    impressionShare: share,
    lostToBudget,
    lostToRank: lost - lostToBudget,
    keywords,
    terms,
    devices: slices(['Mobile', 'Computer', 'Tablet'], [62, 31, 7], totals, vary),
  };
}

// ---------- Meta ----------
export const metaDays = (days: Day[]): DayPoint[] => days.map((d) => ({ date: d.date, spend: d.metaSpend, clicks: d.metaClicks, results: d.metaPaid }));

export function metaDetail(c: MetaCampaign, range: number) {
  const t = campaignTotals(c, range);
  const vary = seeded(c.id);
  const totals = { spend: t.spend, impressions: t.impressions, clicks: t.clicks, results: t.visits };
  const placements = slices(['Facebook Feed', 'Instagram Feed', 'Instagram Reels', 'Instagram Stories', 'Facebook Reels'], [34 + vary() * 10, 26, 18, 12, 6], totals, vary);
  const sum = (list: Slice[]) => list.reduce((a, p) => a + p.spend, 0);
  return {
    t,
    placements,
    facebookSpend: sum(placements.filter((p) => p.name.startsWith('Facebook'))),
    instagramSpend: sum(placements.filter((p) => p.name.startsWith('Instagram'))),
    ages: slices(['18–24', '25–34', '35–44', '45–54', '55–64', '65+'], [8, 18, 22, 22 + vary() * 6, 17, 11], totals, vary),
    genders: slices(['Women', 'Men', 'Not known'], [52 + vary() * 8, 44, 2], totals, vary),
    devices: slices(['Mobile', 'Computer', 'Tablet'], [87, 10, 3], totals, vary),
  };
}
