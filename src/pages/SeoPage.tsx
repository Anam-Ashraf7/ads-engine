// PROTOTYPE: Google Search (SEO) for every site, from Search Console. The 200 sample sites use made-up numbers in the
// API's own shape (src/data/seo.ts); "Search Console" shows real sites through server/gsc.mjs once GSC_ENABLED=true.
// Read-only: nothing here changes a site or Search Console. Definitions follow Google's own help pages:
// https://support.google.com/webmasters/answer/7042828 (clicks, impressions, CTR, position)
// https://support.google.com/webmasters/answer/96568 (data delay) · https://support.google.com/webmasters/answer/7440203 (indexing)
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { LineChart, Meter, Spark } from '../charts';
import { SITE_KINDS, sites, siteById, type Country, type Site, type SiteKind } from '../data/mock';
import {
  COUNTRY_NAME,
  DEVICE_NAME,
  DROP_ALERT,
  SEARCH_TYPES,
  changeOf,
  changeTone,
  hasPosition,
  paidOverlap,
  revenuePerVisit,
  sampleInspection,
  sampleReport,
  totalsOf,
  typeLabel,
  type Inspection,
  type SearchRow,
  type SearchType,
  type SeoReport,
} from '../data/seo';
import { compact, delta, eur, longDate, num, pct, shortDate } from '../format';
import { seoApi, type SeoHealth, type SeoOverviewSite } from '../live/api';
import type { Explain } from '../provenance';
import { useApp } from '../state';
import { Card, Kpi, Modal, Pill, Select, Tabs } from '../ui';
import { DataTable, FactRow, NeedsLook, type Column } from './CampaignDetail';

const SAMPLE_NOTE = 'Sample numbers in the exact shape Search Console returns. Real sites show under "Search Console" once it is connected.';
const LAG = 'Google Search data runs about 2–3 days behind.';
const DOCS = {
  metrics: 'https://support.google.com/webmasters/answer/7042828',
  delay: 'https://support.google.com/webmasters/answer/96568',
  hidden: 'https://developers.google.com/search/blog/2022/10/performance-data-deep-dive',
  indexing: 'https://support.google.com/webmasters/answer/7440203',
};
const scLink = (siteUrl: string) => `https://search.google.com/search-console/performance/search-analytics?resource_id=${encodeURIComponent(siteUrl)}`;

// ---------- formatting ----------
/** Change in average position, in places. Lower is better, so "−1.2" is good news. */
const placeChange = (now: number | null, before: number | null) => {
  if (!before || !now) return undefined;
  const d = now - before;
  // Under 0.3 places is day-to-day noise, so it stays neutral instead of red or green.
  if (Math.abs(d) < 0.3) return 'about the same';
  return `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}`;
};
/** Change in a rate, in percentage points ("+0.3 pts"), not a percent of a percent. */
const ptsChange = (now: number, before: number) => {
  if (!before) return undefined;
  const d = (now - before) * 100;
  if (Math.abs(d) < 0.2) return 'about the same';
  return `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pts`;
};
const pos = (p: number | null | undefined) => (p ? p.toFixed(1) : '—');
const shortUrl = (u: string) => u.replace(/^https?:\/\/[^/]+/, '') || '/';
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${num(Math.abs(n))}`;
const SPARK = { bad: 'var(--danger)', good: 'var(--ok)', '': 'var(--text-3)' } as const;

function useType(): [SearchType, (t: SearchType) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get('type');
  const type = SEARCH_TYPES.some((t) => t.key === raw) ? (raw as SearchType) : 'web';
  const set = (t: SearchType) => {
    const n = new URLSearchParams(params);
    if (t === 'web') n.delete('type');
    else n.set('type', t);
    setParams(n, { replace: true });
  };
  return [type, set];
}

function TypeSwitch({ type, onChange }: { type: SearchType; onChange: (t: SearchType) => void }) {
  return (
    <div className="seg seg-scroll" role="group" aria-label="Where in Google">
      {SEARCH_TYPES.map((t) => (
        <button key={t.key} className={type === t.key ? 'on' : ''} aria-pressed={type === t.key} title={t.long} onClick={() => onChange(t.key)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

function useSeoHealth() {
  const [health, setHealth] = useState<SeoHealth | null>(null);
  useEffect(() => {
    seoApi.health().then(setHealth);
  }, []);
  return health;
}

const Loading = ({ children }: { children: ReactNode }) => (
  <Card>
    <p className="small muted loading-line" style={{ margin: 0 }}>
      {children}
    </p>
  </Card>
);

// ---------- where the numbers come from ----------
const period = (r: { start?: string; lastFinal?: string; days: number }) => (r.start && r.lastFinal ? `${shortDate(r.start)} – ${longDate(r.lastFinal)} · ${r.days} days, Pacific Time` : `${r.days} days`);
function info(kind: 'clicks' | 'impressions' | 'ctr' | 'position' | 'positionNetwork', type: SearchType, r: { start?: string; lastFinal?: string; days: number }, sample: boolean): Explain {
  const where = typeLabel(type);
  const base = { sources: ['gsc' as const], period: period(r), origin: sample ? 'Sample numbers in Search Console’s shape.' : undefined };
  const what: Record<typeof kind, { title: string; what: string; note?: string }> = {
    clicks: { title: 'Clicks', what: `Clicks from ${where} that took someone to the site. Google counts a click on a link that leads outside Google Search.`, note: `Definition: ${DOCS.metrics}` },
    impressions: { title: 'Impressions', what: type === 'discover' || type === 'googleNews' ? `Times a link to the site was scrolled into view in ${where}. Google counts one per result per session.` : `Times a link to the site appeared in ${where} results, even if nobody scrolled down to it.`, note: `Definition: ${DOCS.metrics}` },
    ctr: { title: 'Click rate', what: 'Clicks ÷ impressions. The change is in percentage points.', note: `Definition: ${DOCS.metrics}` },
    position: { title: 'Average position', what: 'The topmost spot a link to the site held in the results, averaged across every search it appeared in. 1 is the top; lower is better.', note: `Definition: ${DOCS.metrics}` },
    positionNetwork: { title: 'Average position (approximate)', what: "Each site's average position, weighted by its impressions. Google has no rule for averaging position across separate sites, so this is the dashboard's own approximation.", note: `Per-site definition: ${DOCS.metrics}` },
  };
  return { ...base, key: `seo-${kind}-${type}`, ...what[kind] };
}
function valueInfo(clicks: number, perVisit: number, r: { start?: string; lastFinal?: string; days: number }, of: string): Explain {
  return {
    key: 'seo-value',
    title: 'What these visits are worth',
    what: `Search clicks priced at what an average visit earns ${of} (AdSense plus sponsors, ÷ all visits) over the same days. A rough value, not money Google pays.`,
    sources: ['gsc', 'ga4', 'adsense'],
    period: period(r),
    origin: 'Sample numbers.',
    formula: [
      { label: 'Search clicks', value: num(clicks) },
      { op: '÷', label: '… times revenue per visit', value: eur(perVisit, 3) },
    ],
    result: { label: 'Value', value: eur(clicks * perVisit) },
  };
}

// ---------- the network ----------
interface SiteRow {
  s: Site;
  r: SeoReport;
  change: number;
  lost: number;
  peers: number;
}
type SortKey = 'lost' | 'clicks' | 'position';
const COUNTRIES: Country[] = ['Portugal', 'Spain', 'Italy', 'UK', 'US'];
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : 0;
};

export function SeoPage() {
  const { range } = useApp();
  const [params, setParams] = useSearchParams();
  const source = params.get('source') === 'live' ? 'live' : 'sample';
  const health = useSeoHealth();
  const connected = !!health?.enabled && health.ok;
  const setSource = (v: 'sample' | 'live') => {
    const n = new URLSearchParams(params);
    if (v === 'live') n.set('source', 'live');
    else n.delete('source');
    setParams(n);
  };
  return (
    <>
      <div className="page-head">
        <div style={{ flex: 1 }}>
          <h1>SEO</h1>
          <p>How each site does in Google: Search, the News tab, Discover and Google News, from Search Console · last {range} days</p>
        </div>
        {health && (
          <span className={`pill t-${connected ? 'ok' : 'muted'}`}>
            <i className="risk-dot" />
            {connected ? 'Search Console connected' : 'Search Console not connected'}
          </span>
        )}
        <div className="seg" role="group" aria-label="Data source">
          <button className={source === 'sample' ? 'on' : ''} aria-pressed={source === 'sample'} onClick={() => setSource('sample')}>
            Sample sites
          </button>
          <button className={source === 'live' ? 'on' : ''} aria-pressed={source === 'live'} onClick={() => setSource('live')}>
            Search Console
          </button>
        </div>
      </div>
      {source === 'sample' ? <SampleNetwork /> : <LiveNetwork health={health} />}
    </>
  );
}

function SampleNetwork() {
  const { range } = useApp();
  const [type, setType] = useType();
  const [q, setQ] = useState('');
  const [country, setCountry] = useState<Country | ''>('');
  const [kind, setKind] = useState<SiteKind | ''>('');
  const [sortRaw, setSort] = useState<SortKey>('lost');
  const [all, setAll] = useState(false);
  const withPos = hasPosition(type);
  const sort = !withPos && sortRaw === 'position' ? 'lost' : sortRaw;

  const rows: SiteRow[] = useMemo(() => {
    const base = sites
      .filter((s) => s.state !== 'Building')
      .map((s) => {
        const r = sampleReport(s, range, type);
        const now = r.totals?.clicks ?? 0;
        const before = r.previous?.clicks ?? 0;
        return { s, r, change: changeOf(now, before), lost: now - before, peers: 0 };
      })
      .filter((x) => !x.r.empty);
    // Peers: the median change of sites of the same kind, so one site's dip can be read against its group.
    const byKind = new Map<string, number>();
    for (const k of SITE_KINDS) byKind.set(k, median(base.filter((x) => x.s.kind === k).map((x) => x.change)));
    return base.map((x) => ({ ...x, peers: byKind.get(x.s.kind) ?? 0 }));
  }, [range, type]);
  const overlaps = useMemo(() => (type === 'web' ? rows.flatMap((x) => paidOverlap(x.s.id, x.r, range)) : []), [rows, range, type]);
  const net = totalsOf(rows.map((x) => x.r.totals!));
  const before = totalsOf(rows.map((x) => x.r.previous!));
  const value = rows.reduce((a, x) => a + x.r.totals!.clicks * revenuePerVisit(x.s, range), 0);
  const ref = rows[0]?.r ?? { days: range };
  const shown = rows
    .filter((x) => (!country || x.s.country === country) && (!kind || x.s.kind === kind) && (!q || `${x.s.name} ${x.s.domain}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (sort === 'lost' ? a.lost - b.lost : sort === 'clicks' ? b.r.totals!.clicks - a.r.totals!.clicks : (b.r.totals!.position ?? 0) - (a.r.totals!.position ?? 0)));
  const dropping = rows.filter((x) => x.change <= DROP_ALERT).length;
  const list = all ? shown : shown.slice(0, 40);
  const sorts: { key: SortKey; label: string }[] = [
    { key: 'lost', label: 'Most clicks lost' },
    { key: 'clicks', label: 'Most clicks' },
    ...(withPos ? [{ key: 'position' as const, label: 'Worst position' }] : []),
  ];

  return (
    <>
      <p className="small muted meta-note">
        {SAMPLE_NOTE} {LAG}
      </p>
      <div className="filters">
        <TypeSwitch type={type} onChange={setType} />
      </div>
      <div className="kpis">
        <Kpi label={`${typeLabel(type)} clicks`} value={compact(net.clicks)} change={delta(net.clicks, before.clicks)} sub={`${rows.length} sites`} info={info('clicks', type, ref, true)} />
        <Kpi label="Impressions" value={compact(net.impressions)} change={delta(net.impressions, before.impressions)} info={info('impressions', type, ref, true)} />
        <Kpi label="Click rate" value={pct(net.ctr, 1)} change={ptsChange(net.ctr, before.ctr)} info={info('ctr', type, ref, true)} />
        {withPos && <Kpi label="Average position" value={pos(net.position)} change={placeChange(net.position, before.position)} goodWhenUp={false} sub="approximate · lower is better" info={info('positionNetwork', type, ref, true)} />}
        <Kpi label="Worth about" value={eur(value)} sub="at each site's revenue per visit" info={valueInfo(net.clicks, net.clicks ? value / net.clicks : 0, ref, 'across these sites')} />
        <Kpi label={`Sites down ${pct(-DROP_ALERT)}+`} value={dropping} sub="clicks vs the period before" />
        {type === 'web' && <Kpi label="Paid on top-3 searches" value={eur(overlaps.reduce((a, o) => a + o.paidSpend, 0))} sub={`${new Set(overlaps.map((o) => o.query + o.campaignId)).size} search terms`} />}
      </div>
      <div className="filters">
        <input className="search" placeholder="Search site" aria-label="Search site" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select label="Country" value={country} options={COUNTRIES} onChange={setCountry} />
        <Select label="Site kind" value={kind} options={SITE_KINDS} onChange={setKind} />
        <label className="filter">
          <span>Sort</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            {sorts.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Card flush>
        <DataTable
          rows={list}
          columns={[
            {
              label: 'Site',
              value: (x) => (
                <>
                  <Link className="site-name" to={`/seo/${x.s.id}${type === 'web' ? '' : `?type=${type}`}`}>
                    {x.s.name}
                  </Link>
                  <span className="sub">
                    {x.s.kind} · <Link to={`/sites/${x.s.id}`}>site page</Link>
                  </span>
                </>
              ),
            },
            { label: 'Clicks', num: true, value: (x) => num(x.r.totals!.clicks) },
            {
              label: 'Change',
              num: true,
              value: (x) => (
                <span className={`chg ${changeTone(x.change)}`}>
                  {signed(x.lost)} <span className="muted">· {delta(x.r.totals!.clicks, x.r.previous!.clicks)}</span>
                </span>
              ),
            },
            { label: 'Peers', num: true, hideSm: true, value: (x) => <span className="muted" title={`Median change of ${x.s.kind} sites`}>{delta(1 + x.peers, 1)}</span> },
            { label: 'Impressions', num: true, hideSm: true, value: (x) => compact(x.r.totals!.impressions) },
            { label: 'Click rate', num: true, hideSm: true, value: (x) => pct(x.r.totals!.ctr, 1) },
            ...(withPos ? [{ label: 'Avg position', num: true, value: (x: SiteRow) => pos(x.r.totals!.position) }] : []),
            { label: 'Trend', hideSm: true, value: (x) => <Spark values={x.r.daily!.filter((d) => d.final).map((d) => d.clicks)} color={SPARK[changeTone(x.change)]} /> },
          ]}
          foot={
            shown.length > list.length ? (
              <>
                Showing {list.length} of {shown.length} sites.
                <button className="btn sm" onClick={() => setAll(true)}>
                  Show all
                </button>
              </>
            ) : (
              `${shown.length} sites. Red means clicks fell ${pct(-DROP_ALERT)} or more; Peers is the median change for sites of the same kind.`
            )
          }
        />
      </Card>
    </>
  );
}

function LiveNetwork({ health }: { health: SeoHealth | null }) {
  const { range } = useApp();
  const [data, setData] = useState<{ sites?: SeoOverviewSite[]; summary: string; ok: boolean } | null>(null);
  const connected = !!health?.enabled && health.ok;
  useEffect(() => {
    if (connected) seoApi.overview(range).then(setData);
  }, [connected, range]);

  if (!health) return <Loading>Checking the Search Console connection…</Loading>;
  if (!connected) return <ConnectSteps health={health} />;
  return (
    <>
      <p className="small muted meta-note">Real Google Search data from Search Console, read-only. {LAG}</p>
      <Card flush title={`Sites this login can read (${health.sites?.length ?? 0})`}>
        {!data ? (
          <div className="card-pad small muted">Reading Search Console…</div>
        ) : !data.ok ? (
          <div className="card-pad small bad">{data.summary}</div>
        ) : (
          <DataTable
            rows={data.sites ?? []}
            columns={[
              { label: 'Site', value: (x) => <Link className="site-name" to={`/seo/live?site=${encodeURIComponent(x.siteUrl)}`}>{x.siteUrl}</Link> },
              { label: 'Clicks', num: true, value: (x) => (x.totals ? num(x.totals.clicks) : '—') },
              { label: 'Change', num: true, value: (x) => (x.totals && x.previous ? <span className={`chg ${changeTone(changeOf(x.totals.clicks, x.previous.clicks))}`}>{delta(x.totals.clicks, x.previous.clicks)}</span> : '—') },
              { label: 'Impressions', num: true, value: (x) => (x.totals ? compact(x.totals.impressions) : '—') },
              { label: 'Avg position', num: true, value: (x) => (x.totals ? pos(x.totals.position) : '—') },
              { label: 'Data to', value: (x) => (x.last ? longDate(x.last) : x.error ? '—' : <span className="muted small">No data yet</span>) },
              { label: 'Problem', value: (x) => (x.error ? <span className="bad small">{x.error}{x.hint ? ` ${x.hint}` : ''}</span> : '—') },
            ]}
            foot="A new site can take up to a week to show any data."
          />
        )}
      </Card>
      {!!health.others?.length && (
        <Card title="Listed but not readable">
          <p className="small muted" style={{ marginTop: 0 }}>
            These sites are in Search Console for this login, but it can't read them yet{health.sites?.length ? ', or they are left out by GSC_SITES' : ''}. "siteUnverifiedUser" means ownership isn't verified.
          </p>
          <ul className="small">
            {health.others.map((o) => (
              <li key={o.siteUrl}>
                <span className="mono">{o.siteUrl}</span> · {o.permissionLevel}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function ConnectSteps({ health }: { health: SeoHealth }) {
  return (
    <Card title="Connect Search Console">
      <p className="small" style={{ marginTop: 0 }}>
        <b>Now:</b> {health.summary}
        {health.hint && <> {health.hint}</>}
      </p>
      <ol className="small steps">
        <li>In Search Console, add each site and verify you own it, with the same Google account the dashboard signs in with.</li>
        <li>
          In Google Cloud Console, open Google Auth Platform → Data Access and add the scope <span className="mono">…/auth/webmasters.readonly</span>.
        </li>
        <li>
          Add <span className="mono">GSC_ENABLED=true</span> to the server settings (locally <span className="mono">server/.env.local</span>, on Render the <span className="mono">server.env</span> secret file).
        </li>
        <li>
          Run <span className="mono">npm run login</span> again and allow Search Console, then put the new login in the <span className="mono">refresh-token</span> file.
        </li>
        <li>Restart the server. Real sites then appear here.</li>
      </ol>
      <p className="small muted">Read-only: the dashboard can't change anything in Search Console.</p>
    </Card>
  );
}

// ---------- one site ----------
export function SeoSitePage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const { range } = useApp();
  const [type] = useType();
  if (id === 'live') return <LiveSite key={`${params.get('site')}:${range}:${type}`} siteUrl={params.get('site') ?? ''} />;
  const s = siteById.get(id);
  if (!s)
    return (
      <div className="card">
        That site wasn't found. <Link to="/seo">Back to SEO</Link>
      </div>
    );
  return <SiteReport report={sampleReport(s, range, type)} site={s} />;
}

function LiveSite({ siteUrl }: { siteUrl: string }) {
  const { range } = useApp();
  const [type] = useType();
  const [r, setR] = useState<(SeoReport & { ok: boolean; hint?: string }) | null>(null);
  useEffect(() => {
    seoApi.performance(siteUrl, range, type).then((x) => setR(x as unknown as SeoReport & { ok: boolean }));
  }, [siteUrl, range, type]);
  if (!r) return <Loading>Reading Search Console for {siteUrl}…</Loading>;
  if (!r.ok)
    return (
      <div className="card">
        <b>Couldn't read {siteUrl}.</b> {r.summary} {r.hint} <Link to="/seo?source=live">Back to SEO</Link>
      </div>
    );
  return <SiteReport report={r} live />;
}

type Tab = 'queries' | 'pages' | 'countries' | 'devices' | 'paid';
const rowColumns = (first: string, show: (k: string) => ReactNode, withPos: boolean): Column<SearchRow>[] => [
  { label: first, value: (r) => show(r.key) },
  { label: 'Clicks', num: true, value: (r) => num(r.clicks) },
  { label: 'Impressions', num: true, hideSm: true, value: (r) => num(r.impressions) },
  { label: 'Click rate', num: true, hideSm: true, value: (r) => pct(r.ctr, 1) },
  ...(withPos ? [{ label: 'Avg position', num: true, value: (r: SearchRow) => pos(r.position) }] : []),
];

function SiteReport({ report: r, site, live }: { report: SeoReport; site?: Site; live?: boolean }) {
  const { range } = useApp();
  const [type, setType] = useType();
  const [tabRaw, setTab] = useState<Tab>('queries');
  const [metricRaw, setMetric] = useState<'clicks' | 'impressions' | 'position'>('clicks');
  const [checking, setChecking] = useState<string | null>(null);
  const name = site?.name ?? r.siteUrl;
  const withPos = r.hasPosition ?? hasPosition(type);
  const metric = !withPos && metricRaw === 'position' ? 'clicks' : metricRaw;

  const head = (
    <>
      <div className="page-head">
        <div style={{ flex: 1, minWidth: 280 }}>
          <div className="crumbs">
            <Link to={live ? '/seo?source=live' : '/seo'}>SEO</Link>
            {site && (
              <>
                {' '}/ <Link to={`/sites/${site.id}`}>{site.name}</Link>
              </>
            )}
          </div>
          <div className="row" style={{ gap: 10 }}>
            <h1>{name}</h1>
            <Pill tone={live ? 'ok' : 'muted'}>{live ? 'Search Console' : 'Sample'}</Pill>
          </div>
          <div className="small muted" style={{ marginTop: 6 }}>
            <span className="mono">{r.siteUrl}</span>
            {r.lastFinal && (
              <>
                {' '}· {longDate(r.start!)} to {longDate(r.lastFinal)} · {LAG}
              </>
            )}
          </div>
        </div>
        <a className="btn" href={scLink(r.siteUrl)} target="_blank" rel="noreferrer" title={live ? undefined : "Sample site: opens Search Console, where it won't be listed"}>
          Open in Search Console
        </a>
      </div>
      {!live && <p className="small muted meta-note">{SAMPLE_NOTE}</p>}
      <div className="filters">
        <TypeSwitch type={type} onChange={setType} />
      </div>
    </>
  );
  if (r.empty || !r.totals || !r.previous || !r.daily)
    return (
      <>
        {head}
        <Card>{r.summary}</Card>
        {r.sources && <Sources sources={r.sources} current={type} onPick={setType} />}
      </>
    );

  const t = r.totals;
  const p = r.previous;
  const queries = r.queries;
  const named = (queries ?? []).reduce((a, q) => a + q.clicks, 0);
  const hidden = queries ? Math.max(0, t.clicks - named) : 0;
  const overlap = site && type === 'web' ? paidOverlap(site.id, r, range) : [];
  const fresh = r.daily.filter((d) => !d.final);
  const lastFinalIdx = r.daily.findIndex((d) => !d.final) - 1;
  const perVisit = site ? revenuePerVisit(site, range) : 0;

  const tabs: { key: Tab; label: string }[] = [
    ...(queries ? [{ key: 'queries' as const, label: 'Search terms' }] : []),
    { key: 'pages', label: 'Pages' },
    { key: 'countries', label: 'Countries' },
    ...(r.devices ? [{ key: 'devices' as const, label: 'Devices' }] : []),
    ...(type === 'web' ? [{ key: 'paid' as const, label: `Paid vs free${site ? ` (${overlap.length})` : ''}` }] : []),
  ];
  const tab = tabs.some((x) => x.key === tabRaw) ? tabRaw : tabs[0].key;

  const look: { tone: string; text: string }[] = [];
  const change = changeOf(t.clicks, p.clicks);
  if (change <= DROP_ALERT) look.push({ tone: change <= -0.35 ? 'danger' : 'warn', text: `${typeLabel(type)} clicks are down ${pct(-change)} (${signed(t.clicks - p.clicks)}) on the ${range} days before. The Pages tab shows where they went.` });
  if (withPos && p.position && t.position && t.position - p.position >= 1.5) look.push({ tone: 'warn', text: `Average position slipped from ${pos(p.position)} to ${pos(t.position)}.` });
  if (overlap.length) look.push({ tone: 'warn', text: `${overlap.length} search term${overlap.length > 1 ? 's already rank' : ' already ranks'} in the top 3 for free and also ${overlap.length > 1 ? 'get' : 'gets'} paid Google Ads clicks (${eur(overlap.reduce((a, o) => a + o.paidSpend, 0))}). See "Paid vs free".` });

  const options = [{ key: 'clicks', label: 'Clicks' } as const, { key: 'impressions', label: 'Impressions' } as const, ...(withPos ? [{ key: 'position', label: 'Position' } as const] : [])];
  const values = r.daily.map((d) => (metric === 'position' ? d.position ?? NaN : d[metric]));
  // Finished days solid; the newest days, still being counted, dashed and grey so they don't read as a crash.
  const solid = values.map((v, i) => (r.daily![i].final ? v : NaN));
  const counting = values.map((v, i) => (!r.daily![i].final || i === lastFinalIdx ? v : NaN));

  return (
    <>
      {head}
      <div className="kpis">
        <Kpi label="Clicks" value={num(t.clicks)} change={delta(t.clicks, p.clicks)} info={info('clicks', type, r, !live)} />
        <Kpi label="Impressions" value={compact(t.impressions)} change={delta(t.impressions, p.impressions)} info={info('impressions', type, r, !live)} />
        <Kpi label="Click rate" value={pct(t.ctr, 1)} change={ptsChange(t.ctr, p.ctr)} info={info('ctr', type, r, !live)} />
        {withPos && <Kpi label="Average position" value={pos(t.position)} change={placeChange(t.position, p.position)} goodWhenUp={false} sub="lower is better" info={info('position', type, r, !live)} />}
        {site && <Kpi label="Worth about" value={eur(t.clicks * perVisit)} sub={`at ${eur(perVisit, 3)} a visit`} info={valueInfo(t.clicks, perVisit, r, 'on this site')} />}
      </div>
      <NeedsLook items={look} />
      <div className="grid g-side">
        <Card
          title="Day by day"
          extra={
            <div className="seg" role="group" aria-label="Number to chart">
              {options.map((o) => (
                <button key={o.key} className={metric === o.key ? 'on' : ''} aria-pressed={metric === o.key} onClick={() => setMetric(o.key)}>
                  {o.label}
                </button>
              ))}
            </div>
          }
        >
          <LineChart
            labels={r.daily.map((d) => shortDate(d.date))}
            height={190}
            format={metric === 'position' ? (n) => n.toFixed(1) : compact}
            series={[
              { name: options.find((o) => o.key === metric)!.label, values: solid, color: 'var(--c3)' },
              ...(fresh.length ? [{ name: 'Still being counted', values: counting, color: 'var(--text-3)', dashed: true }] : []),
            ]}
          />
          <p className="small muted" style={{ margin: '6px 0 0' }}>
            {fresh.length ? `The dashed end is the ${fresh.length} newest day${fresh.length > 1 ? 's' : ''}: Google is still counting, so the numbers may still change. Totals above leave ${fresh.length > 1 ? 'them' : 'it'} out.` : 'Every day shown is final.'}
            {metric === 'position' && ' For position, lower is better.'}{' '}
            <a href={DOCS.delay} target="_blank" rel="noreferrer">
              Google on data delays
            </a>
          </p>
        </Card>
        {r.sources && <Sources sources={r.sources} current={type} onPick={setType} named={queries && t.clicks ? named / t.clicks : null} topCountry={r.countries?.[0]} total={t.clicks} />}
      </div>
      <Card flush>
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
        {tab === 'queries' && queries && (
          <DataTable
            rows={[...queries, ...(hidden ? [{ key: '', clicks: hidden, impressions: 0, ctr: 0, position: null }] : [])]}
            columns={[
              { label: 'What people searched', value: (x) => (x.key ? <b>{x.key}</b> : <span className="muted">Searches Google doesn't name</span>) },
              { label: 'Clicks', num: true, value: (x) => num(x.clicks) },
              { label: 'Impressions', num: true, hideSm: true, value: (x) => (x.key ? num(x.impressions) : '—') },
              { label: 'Click rate', num: true, hideSm: true, value: (x) => (x.key ? pct(x.ctr, 1) : '—') },
              ...(withPos ? [{ label: 'Avg position', num: true, value: (x: SearchRow) => (x.key ? pos(x.position) : '—') }] : []),
            ]}
            foot={
              <span>
                The last row is the rest of the total. Google keeps rare searches private (ones not made by more than a few dozen people over two to three months) and lists only its top rows.{' '}
                <a href={DOCS.hidden} target="_blank" rel="noreferrer">
                  Google's explanation
                </a>
              </span>
            }
          />
        )}
        {tab === 'pages' && (
          <DataTable
            rows={r.pages ?? []}
            columns={[
              { label: 'Page', value: (x) => <b className="mono">{shortUrl(x.key)}</b> },
              ...rowColumns('', () => null, withPos).slice(1),
              {
                label: 'In Google?',
                value: (x) => (
                  <button className="btn sm" onClick={() => setChecking(x.key)} aria-label={`Check whether ${shortUrl(x.key)} is in Google`}>
                    Check
                  </button>
                ),
              },
            ]}
            foot="Google counts these rows per page, so they may not add up to the site total. Check uses Google's URL Inspection: up to 2,000 checks a day per site."
          />
        )}
        {tab === 'countries' && <DataTable rows={r.countries ?? []} columns={rowColumns('Country', (k) => <b>{COUNTRY_NAME[k] ?? k.toUpperCase()}</b>, withPos)} />}
        {tab === 'devices' && r.devices && <DataTable rows={r.devices} columns={rowColumns('Device', (k) => <b>{DEVICE_NAME[k] ?? k}</b>, withPos)} />}
        {tab === 'paid' &&
          (site ? (
            overlap.length ? (
              <DataTable
                rows={overlap}
                columns={[
                  { label: 'Search term', value: (o) => <b>{o.query}</b> },
                  { label: 'Free position', num: true, value: (o) => pos(o.position) },
                  { label: 'Free clicks', num: true, value: (o) => num(o.freeClicks) },
                  { label: 'Paid clicks', num: true, value: (o) => num(o.paidClicks) },
                  { label: 'Paid spend', num: true, value: (o) => eur(o.paidSpend) },
                  { label: 'Campaign', hideSm: true, value: (o) => <Link to={`/campaigns/google/${o.campaignId}`}>{o.campaign}</Link> },
                ]}
                foot="Not a verdict: an ad can still win extra clicks above a free result. Lower the bid on one term for a few weeks and compare total clicks before cutting it."
              />
            ) : (
              <div className="card-pad small muted">No search term here both ranks in the top 3 for free and gets paid Google Ads clicks.</div>
            )
          ) : (
            <div className="card-pad small muted">Paid vs free needs to know which Google Ads campaigns belong to this site. That link is made once real sites and real ad accounts exist.</div>
          ))}
      </Card>
      {!withPos && (
        <p className="small muted meta-note">
          Google doesn't record a position for {typeLabel(type)}, so there is none here.{' '}
          <a href={DOCS.metrics} target="_blank" rel="noreferrer">
            Google's definitions
          </a>
        </p>
      )}
      {checking && <InspectModal siteUrl={r.siteUrl} pageUrl={checking} live={!!live} onClose={() => setChecking(null)} />}
    </>
  );
}

/** Clicks by where they came from, on the same dates. Click a row to switch to it. */
function Sources({ sources, current, onPick, named, topCountry, total }: { sources: NonNullable<SeoReport['sources']>; current: SearchType; onPick: (t: SearchType) => void; named?: number | null; topCountry?: SearchRow; total?: number }) {
  const all = sources.reduce((a, s) => a + (s.totals?.clicks ?? 0), 0);
  return (
    <Card title="Where the clicks came from">
      <div className="src-list">
        {sources.map((s) => {
          const c = s.totals?.clicks ?? 0;
          const ch = s.previous ? changeOf(c, s.previous.clicks) : 0;
          return (
            <button key={s.type} className={`src-row${s.type === current ? ' on' : ''}`} onClick={() => onPick(s.type)} aria-pressed={s.type === current}>
              <span className="src-name">{typeLabel(s.type)}</span>
              <b>{s.error ? '—' : num(c)}</b>
              <span className={`chg small ${changeTone(ch)}`}>{s.error ? 'not available' : s.previous?.clicks ? delta(c, s.previous.clicks) : ''}</span>
              <span className="src-bar">
                <Meter value={all ? c / all : 0} tone="muted" />
              </span>
            </button>
          );
        })}
      </div>
      <div className="facts" style={{ marginTop: 14 }}>
        {named != null && <FactRow label="Clicks from named searches" value={pct(named)} note="The rest are private or outside Google's top rows" />}
        {topCountry && total ? <FactRow label="Top country" value={COUNTRY_NAME[topCountry.key] ?? topCountry.key.toUpperCase()} note={`${pct(topCountry.clicks / total)} of clicks`} /> : null}
      </div>
      <p className="small muted" style={{ margin: '10px 0 0' }}>
        Discover appears in Search Console only after a site reaches a minimum number of Discover impressions.
      </p>
    </Card>
  );
}

// ---------- page check ----------
function indexReason(i: Inspection): { tone: string; label: string; why: string } {
  const state = i.coverageState ?? '';
  if (i.indexingState === 'BLOCKED_BY_META_TAG' || i.indexingState === 'BLOCKED_BY_HTTP_HEADER')
    return { tone: 'muted', label: 'Left out: noindex found', why: 'The page tells Google not to index it. Fine if that was on purpose; remove the noindex if it should show in Google.' };
  if (i.verdict === 'PASS') return { tone: 'ok', label: 'In Google', why: 'Google has this page in its index, so it can show in results.' };
  if (/alternate|duplicate/i.test(state)) return { tone: 'muted', label: 'Left out: another version is used', why: 'Google indexes a main version of this page instead. Usually nothing to fix.' };
  if (/crawled - currently not indexed/i.test(state)) return { tone: 'muted', label: 'Left out by Google for now', why: "Google read the page but chose not to index it yet. Google says this doesn't necessarily signal a problem; it may be indexed later." };
  if (/discovered - currently not indexed/i.test(state)) return { tone: 'muted', label: 'Not read yet', why: 'Google knows the page exists but hasn’t crawled it yet.' };
  if (i.verdict === 'FAIL') return { tone: 'danger', label: 'Problem', why: 'Google tried but could not index the page. The reason is below.' };
  return { tone: 'muted', label: 'Left out by Google', why: state || 'Google gives no more detail.' };
}
const words = (s: string | null) => (s ? s.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : '—');

function InspectModal({ siteUrl, pageUrl, live, onClose }: { siteUrl: string; pageUrl: string; live: boolean; onClose: () => void }) {
  const [res, setRes] = useState<{ ok: boolean; summary?: string; hint?: string; i?: Inspection } | null>(live ? null : { ok: true, i: sampleInspection(siteUrl, pageUrl) });
  useEffect(() => {
    if (live) seoApi.inspect(siteUrl, pageUrl).then((x) => setRes(x.ok ? { ok: true, i: x as unknown as Inspection } : { ok: false, summary: x.summary, hint: x.hint as string | undefined }));
  }, [live, siteUrl, pageUrl]);
  const i = res?.i;
  const v = i ? indexReason(i) : null;
  const canonical = i?.googleCanonical ? (i.googleCanonical === i.pageUrl ? 'Same as this page' : shortUrl(i.googleCanonical)) : '—';
  return (
    <Modal title="Is this page in Google?" onClose={onClose}>
      <p className="mono small" style={{ marginTop: 0, wordBreak: 'break-all' }}>
        {pageUrl}
      </p>
      {!res && <p className="small muted">Asking Google…</p>}
      {res && !res.ok && (
        <p className="small bad">
          {res.summary} {res.hint}
        </p>
      )}
      {i && v && (
        <>
          <p style={{ marginBottom: 4 }}>
            <Pill tone={v.tone}>{v.label}</Pill>
          </p>
          <p className="small" style={{ marginTop: 0 }}>
            {v.why} {i.coverageState && <span className="muted">Google's status: “{i.coverageState}”.</span>}
          </p>
          <div className="facts">
            <FactRow label="Last crawled" value={i.lastCrawlTime ? new Date(i.lastCrawlTime).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never'} />
            <FactRow label="Could Google fetch it?" value={words(i.pageFetchState)} />
            <FactRow label="Blocked by robots.txt?" value={i.robotsTxtState === 'DISALLOWED' ? 'Yes' : i.robotsTxtState === 'ALLOWED' ? 'No' : '—'} />
            <FactRow label="Version Google uses" value={canonical} note={i.googleCanonical && i.userCanonical && i.googleCanonical !== i.userCanonical ? 'Different from the one the page asks for' : undefined} />
          </div>
          <p className="small muted">
            This is the version in Google's index, not a live test of the page today.
            {i.checksToday != null && ` ${num(i.checksToday)} of ${num(i.checksLimit ?? 2000)} checks used today for this site${live ? ' by this dashboard' : ' (sample)'}.`}{' '}
            <a href={DOCS.indexing} target="_blank" rel="noreferrer">
              What the statuses mean
            </a>
          </p>
          {i.link && (
            <div>
              <a className="btn sm" href={i.link} target="_blank" rel="noreferrer">
                Open in Search Console
              </a>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
