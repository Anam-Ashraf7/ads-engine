// PROTOTYPE: one campaign in depth, for a site team asking why it's doing well or badly. Sample numbers, and no button
// calls an ad platform. Anything not here is one click away on the platform itself.
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { LineChart } from '../charts';
import { googleDays, googleDetail, metaDays, metaDetail, type DayPoint, type Slice } from '../data/details';
import { alertsBySite, campaignById, campaignMetrics, siteById, type Campaign } from '../data/mock';
import { budgetOfSet, frequencyOf, LEARNING_TARGET, learningOf, metaCampaigns, platformStopped, setMetrics, TIRED_AT, weeklyResults, type MetaCampaign } from '../data/meta';
import { compact, delta, eur, num, pct, shortDate } from '../format';
import { periodOf, type Explain } from '../provenance';
import { useApp } from '../state';
import { Act, Card, Kpi, Modal, Pill, Tabs } from '../ui';
import { cmpInfo } from './CampaignsPage';
import { LearningCell } from './MetaAds';
import { GenerateAdsModal, googleBrief, metaBrief } from '../live/GenerateAds';

const SAMPLE = 'Sample numbers. Real ones appear here once a real ad account is connected.';
const rate = (part: number, whole: number) => (whole ? part / whole : 0);

export interface Column<T> {
  label: string;
  num?: boolean;
  /** Left out of the phone card view, where only the main numbers fit. */
  hideSm?: boolean;
  value: (row: T) => ReactNode;
}
export function DataTable<T>({ columns, rows, foot }: { columns: Column<T>[]; rows: T[]; foot?: ReactNode }) {
  return (
    <>
      <div className="table-wrap">
        <table className="cards-sm detail-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.label} className={[c.num && 'num', c.hideSm && 'hide-sm'].filter(Boolean).join(' ') || undefined}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {columns.map((c) => {
                  const value = c.value(r);
                  // On a phone each row is a card, so an empty field is only noise.
                  return (
                    <td key={c.label} className={`${c.num ? 'num' : ''}${value === '—' || c.hideSm ? ' hide-sm' : ''}`} data-label={c.label}>
                      {value}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {foot && <div className="table-foot">{foot}</div>}
    </>
  );
}

const sliceColumns = (first: string, resultLabel: string): Column<Slice>[] => [
  { label: first, value: (s) => <b>{s.name}</b> },
  { label: 'Spend', num: true, value: (s) => eur(s.spend) },
  { label: 'Impressions', num: true, value: (s) => num(s.impressions) },
  { label: 'Clicks', num: true, value: (s) => num(s.clicks) },
  { label: 'Click rate', num: true, value: (s) => pct(rate(s.clicks, s.impressions), 2) },
  { label: resultLabel, num: true, value: (s) => num(s.results) },
  { label: `Cost / ${resultLabel.toLowerCase().replace(/s$/, '')}`, num: true, value: (s) => (s.results ? eur(s.spend / s.results, 2) : '—') },
];

function Trend({ days, resultLabel }: { days: DayPoint[]; resultLabel: string }) {
  const [metric, setMetric] = useState<'spend' | 'clicks' | 'results'>('spend');
  const options = [
    { key: 'spend', label: 'Spend' },
    { key: 'clicks', label: 'Clicks' },
    { key: 'results', label: resultLabel },
  ] as const;
  return (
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
        labels={days.map((d) => shortDate(d.date))}
        height={190}
        format={metric === 'spend' ? (n) => eur(n) : compact}
        series={[{ name: options.find((o) => o.key === metric)!.label, values: days.map((d) => d[metric]), color: 'var(--c1)' }]}
      />
    </Card>
  );
}

export function FactRow({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div className="fact">
      <span>{label}</span>
      <b>{value}</b>
      {note && <small>{note}</small>}
    </div>
  );
}

export function NeedsLook({ items }: { items: { tone: string; text: string }[] }) {
  if (!items.length) return null;
  return (
    <Card flush title="Worth a look">
      <div className="list">
        {items.map((x) => (
          <div className="item" key={x.text}>
            <Pill tone={x.tone}>{x.tone === 'danger' ? 'Problem' : 'Check'}</Pill>
            <div className="item-main">{x.text}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Head({ platform, name, siteId, sub, pills, actions, href, hrefLabel }: { platform: string; name: string; siteId: string; sub: string; pills: ReactNode; actions: ReactNode; href: string; hrefLabel: string }) {
  const s = siteById.get(siteId)!;
  return (
    <>
      <div className="page-head">
        <div style={{ flex: 1, minWidth: 280 }}>
          <div className="crumbs">
            <Link to="/campaigns">Campaigns</Link> / <Link to={`/campaigns?platform=${platform === 'Meta' ? 'meta' : 'google'}`}>{platform}</Link> / <Link to={`/sites/${s.id}`}>{s.name}</Link>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <h1>{name}</h1>
            {pills}
          </div>
          <div className="small muted" style={{ marginTop: 6 }}>
            {platform} · {sub}
          </div>
        </div>
        {actions}
        <a className="btn" href={href} target="_blank" rel="noreferrer" title="Opens the platform's home page until a real account is connected">
          {hrefLabel}
        </a>
      </div>
      <p className="small muted meta-note">{SAMPLE}</p>
    </>
  );
}

function GoogleDetail({ c }: { c: Campaign }) {
  const { range, overrides, override, siteState, globalPause } = useApp();
  const [tab, setTab] = useState<'ads' | 'keywords' | 'terms' | 'devices'>('ads');
  const [generating, setGenerating] = useState(false);
  const s = siteById.get(c.siteId)!;
  const d = googleDetail(c, range);
  const m = d.m;
  const prev = campaignMetrics(c, range, 1);
  const stopped = platformStopped(s.id, siteState(s.id, s.state), 'google', overrides, globalPause);
  const status = (overrides[`cmp:${c.id}`] as Campaign['status']) ?? c.status;
  const shown = stopped ? 'Paused' : status;
  const isSearch = c.type === 'Search';
  const adImpressions = c.creatives.reduce((n, x) => n + x.impressions, 0) || 1;

  const look: { tone: string; text: string }[] = (alertsBySite.get(s.id) ?? []).filter((a) => a.campaignId === c.id).map((a) => ({ tone: a.severity === 'Critical' ? 'danger' : 'warn', text: a.message }));
  if (d.lostToBudget >= 0.2) look.push({ tone: 'warn', text: `Budget is costing this campaign ${pct(d.lostToBudget)} of the times its ads could have shown.` });
  if (d.keywords.some((k) => k.quality <= 4)) look.push({ tone: 'warn', text: 'At least one keyword has a Quality Score of 4 or lower, so its clicks probably cost more than they need to.' });

  const tabs = [
    { key: 'ads' as const, label: `Ads (${c.creatives.length})` },
    ...(isSearch ? [{ key: 'keywords' as const, label: `Keywords (${d.keywords.length})` }, { key: 'terms' as const, label: 'Search terms' }] : []),
    { key: 'devices' as const, label: 'Devices' },
  ];

  return (
    <>
      <Head
        platform="Google Ads"
        name={c.name}
        siteId={s.id}
        sub={`${c.type} · ${s.country}`}
        pills={
          <>
            <Pill tone={shown === 'Enabled' ? 'ok' : 'muted'}>{shown}</Pill>
            {c.platformStatus !== 'Eligible' && <Pill tone={c.platformStatus === 'Limited by budget' ? 'warn' : c.platformStatus === 'Learning' ? 'info' : 'danger'}>{c.platformStatus}</Pill>}
          </>
        }
        actions={
          <>
            <Act action="writeAds" kind="primary" onClick={() => setGenerating(true)}>
              Generate ads
            </Act>
            {!stopped && (
              <Act action="pauseCampaign" onClick={() => override(`cmp:${c.id}`, status === 'Enabled' ? 'Paused' : 'Enabled', `${c.name} ${status === 'Enabled' ? 'paused' : 'restarted'} (mockup: no Google Ads call)`)}>
                {status === 'Enabled' ? 'Pause' : 'Restart'}
              </Act>
            )}
          </>
        }
        href="https://ads.google.com/"
        hrefLabel="Open in Google Ads"
      />
      <div className="kpis">
        <Kpi label="Spend" value={eur(m.spend)} change={delta(m.spend, prev.spend)} goodWhenUp={false} info={cmpInfo('spend', c, m, range)} />
        <Kpi label="Impressions" value={compact(m.impressions)} change={delta(m.impressions, prev.impressions)} />
        <Kpi label="Clicks" value={compact(m.clicks)} change={delta(m.clicks, prev.clicks)} />
        <Kpi label="Click rate" value={pct(rate(m.clicks, m.impressions), 2)} />
        <Kpi label="Cost per click" value={m.clicks ? eur(m.cpc, 2) : '—'} change={prev.cpc && m.cpc ? delta(m.cpc, prev.cpc) : undefined} goodWhenUp={false} />
        <Kpi label="Conversions" value={num(m.conversions)} change={delta(m.conversions, prev.conversions)} info={cmpInfo('conv', c, m, range)} />
        <Kpi label="Cost per conversion" value={m.cpa ? eur(m.cpa, 2) : '—'} change={prev.cpa && m.cpa ? delta(m.cpa, prev.cpa) : undefined} goodWhenUp={false} info={cmpInfo('cpa', c, m, range)} />
      </div>
      <NeedsLook items={look} />
      <div className="grid g-side">
        <Trend days={googleDays(c, s.days.slice(-range), range)} resultLabel="Conversions" />
        <Card title="Budget and reach">
          <div className="facts">
            <FactRow label="Daily budget" value={eur(c.dailyBudget)} />
            <FactRow label="Monthly cap" value={eur(Number(overrides[`cap-cmp:${c.id}`] ?? c.monthlyCap))} />
            <FactRow label="Impression share" value={pct(d.impressionShare)} note="How often the ads showed when they could have" />
            <FactRow label="Lost to budget" value={pct(d.lostToBudget)} note="Ran out of budget" />
            <FactRow label="Lost to ad rank" value={pct(d.lostToRank)} note="Bid or quality too low" />
            <FactRow label={isSearch ? 'Quality Score' : 'Ad strength'} value={c.quality} />
          </div>
        </Card>
      </div>
      <Card flush>
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
        {tab === 'ads' && (
          <DataTable
            rows={c.creatives}
            columns={[
              { label: 'Ad', value: (x) => (<><span className="tag">{x.kind}</span> <b>{x.name}</b><span className="sub mono">{x.landingPage}</span></>) },
              { label: 'Status', value: (x) => (overrides[`cr:${x.id}`] === 'Retired' || x.status === 'Retired' ? <Pill>Retired</Pill> : c.platformStatus === 'Ad disapproved' ? <Pill tone="danger">Check policy</Pill> : <Pill tone="ok">Active</Pill>) },
              { label: 'Impressions', num: true, value: (x) => num((m.impressions * x.impressions) / adImpressions) },
              { label: 'Click rate', num: true, value: (x) => `${x.ctr.toFixed(2)}%` },
              { label: 'Conversion rate', num: true, value: (x) => `${x.convRate.toFixed(2)}%` },
            ]}
          />
        )}
        {tab === 'keywords' && (
          <DataTable
            rows={d.keywords}
            columns={[
              { label: 'Keyword', value: (k) => (<><b>{k.name}</b><span className="sub">{k.match} match</span></>) },
              { label: 'Quality Score', num: true, value: (k) => <span className={k.quality <= 4 ? 'bad' : ''}>{k.quality}/10</span> },
              ...sliceColumns('', 'Conversions').slice(1),
            ]}
          />
        )}
        {tab === 'terms' && (
          <DataTable
            rows={d.terms}
            columns={[
              { label: 'What people searched', value: (t) => (t.hidden ? <span className="muted">{t.term}</span> : <b>{t.term}</b>) },
              { label: 'Matched keyword', value: (t) => t.keyword || '—' },
              { label: 'Clicks', num: true, value: (t) => num(t.clicks) },
              { label: 'Conversions', num: true, value: (t) => num(t.results) },
            ]}
            foot="Google doesn't report every search, so part of the total can't be named."
          />
        )}
        {tab === 'devices' && <DataTable rows={d.devices} columns={sliceColumns('Device', 'Conversions')} />}
      </Card>
      {generating && <GenerateAdsModal briefs={[googleBrief(c, s, { keywords: d.keywords, terms: d.terms })]} onClose={() => setGenerating(false)} />}
    </>
  );
}

function MetaDetail({ c }: { c: MetaCampaign }) {
  const { range, overrides, override, siteState, globalPause } = useApp();
  const [tab, setTab] = useState<'sets' | 'placements' | 'audience' | 'devices'>('sets');
  const [pausing, setPausing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const s = siteById.get(c.siteId)!;
  const d = metaDetail(c, range);
  const t = d.t;
  const stopped = platformStopped(s.id, siteState(s.id, s.state), 'meta', overrides, globalPause);
  const status = overrides[`meta-status:${c.id}`] ?? c.status;
  const shown = stopped ? 'Paused' : status;
  const freq = frequencyOf(t);
  const prevDays = s.days.slice(-range * 2, -range);
  const prevSpend = prevDays.reduce((n, x) => n + x.metaSpend, 0);
  const prevClicks = prevDays.reduce((n, x) => n + x.metaClicks, 0);
  const prevVisits = prevDays.reduce((n, x) => n + x.metaPaid, 0);
  const explain = (key: string, title: string, what: string): Explain => ({ key, title, what, sources: ['meta'], origin: SAMPLE, period: periodOf(range) });

  const look: { tone: string; text: string }[] = (alertsBySite.get(s.id) ?? []).filter((a) => a.campaignId === c.id).map((a) => ({ tone: a.severity === 'Critical' ? 'danger' : 'warn', text: a.message }));
  for (const a of c.adSets) {
    if (learningOf(a) === 'Learning limited') look.push({ tone: 'warn', text: `"${a.name}" gets about ${weeklyResults(a)} results a week. Meta needs about ${LEARNING_TARGET} to finish learning.` });
    for (const ad of a.ads) if (ad.frequency >= TIRED_AT) look.push({ tone: 'warn', text: `"${ad.name}" has been seen ${ad.frequency.toFixed(1)} times per person on average, so it may be wearing out.` });
  }

  const setRows = c.adSets.flatMap((a) => {
    const m = setMetrics(a, range);
    return [{ kind: 'set' as const, a, m }, ...a.ads.map((ad) => ({ kind: 'ad' as const, a, m, ad }))];
  });

  return (
    <>
      <Head
        platform="Meta"
        name={c.name}
        siteId={s.id}
        sub={`${c.adSets.length} ad set${c.adSets.length > 1 ? 's' : ''} · ${s.country}`}
        pills={<Pill tone={shown === 'Running' ? 'ok' : 'muted'}>{shown}</Pill>}
        actions={
          <>
          <Act action="writeAds" kind="primary" onClick={() => setGenerating(true)}>
            Generate ads
          </Act>
          {!stopped &&
          (status === 'Running' ? (
            <Act action="pauseCampaign" onClick={() => setPausing(true)}>
              Pause
            </Act>
          ) : (
            <Act action="pauseCampaign" onClick={() => override(`meta-status:${c.id}`, 'Running', `${c.name} restarted (mockup: no Meta call)`)}>
              Restart
            </Act>
          ))}
          </>
        }
        href="https://adsmanager.facebook.com/"
        hrefLabel="Open in Ads Manager"
      />
      <div className="kpis">
        <Kpi label="Spend" value={eur(t.spend)} change={delta(t.spend, prevSpend)} goodWhenUp={false} info={explain('detail-meta-spend', 'Spend', `What Meta charged for ${c.name}.`)} />
        <Kpi label="People reached" value={compact(t.reach)} />
        <Kpi label="Times seen per person" value={`${freq.toFixed(1)}×`} sub={freq >= TIRED_AT ? 'may be wearing out' : undefined} />
        <Kpi label="Impressions" value={compact(t.impressions)} />
        <Kpi label="Cost per 1,000 views" value={eur(rate(t.spend, t.impressions) * 1000, 2)} />
        <Kpi label="Link clicks" value={compact(t.clicks)} change={delta(t.clicks, prevClicks)} />
        <Kpi label="Cost per click" value={eur(rate(t.spend, t.clicks), 2)} goodWhenUp={false} />
        <Kpi label="Visits" value={num(t.visits)} change={delta(t.visits, prevVisits)} sub="sample result" info={explain('detail-meta-visits', 'Visits', "Meta's count of people who clicked and the page loaded. Visits stand in as the result until Meta's goal is decided.")} />
        <Kpi label="Cost per visit" value={eur(rate(t.spend, t.visits), 2)} />
      </div>
      <NeedsLook items={look} />
      <div className="grid g-side">
        <Trend days={metaDays(s.days.slice(-range))} resultLabel="Visits" />
        <Card title="Facebook and Instagram">
          <div className="facts">
            <FactRow label="Facebook" value={eur(d.facebookSpend)} note={`${pct(rate(d.facebookSpend, t.spend))} of spend`} />
            <FactRow label="Instagram" value={eur(d.instagramSpend)} note={`${pct(rate(d.instagramSpend, t.spend))} of spend`} />
            <FactRow label="Daily budget" value={eur(c.adSets.reduce((n, a) => n + budgetOfSet(a, overrides), 0), 2)} note="All ad sets" />
            <FactRow label="Ad sets" value={c.adSets.length} />
            <FactRow label="Ads" value={c.adSets.reduce((n, a) => n + a.ads.length, 0)} />
          </div>
        </Card>
      </div>
      <Card flush>
        <Tabs
          tabs={[
            { key: 'sets', label: 'Ad sets and ads' },
            { key: 'placements', label: 'Placements' },
            { key: 'audience', label: 'Age and gender' },
            { key: 'devices', label: 'Devices' },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'sets' && (
          <DataTable
            rows={setRows}
            columns={[
              { label: 'Ad set or ad', value: (r) => (r.kind === 'set' ? <b>{r.a.name}</b> : <span className="detail-ad">{r.ad.name}</span>) },
              { label: 'Learning', value: (r) => (r.kind === 'set' ? <LearningCell set={r.a} /> : overrides[`meta-ad:${r.ad.id}`] === 'Retired' ? <Pill>Retired</Pill> : r.ad.frequency >= TIRED_AT ? <Pill tone="warn">May be wearing out</Pill> : '—') },
              { label: 'Daily budget', num: true, value: (r) => (r.kind === 'set' ? eur(budgetOfSet(r.a, overrides), 2) : '—') },
              { label: 'Spend', num: true, value: (r) => (r.kind === 'set' ? eur(r.m.spend) : '—') },
              { label: 'Click rate', num: true, value: (r) => (r.kind === 'set' ? pct(rate(r.m.clicks, r.m.impressions), 2) : `${r.ad.ctr.toFixed(2)}%`) },
              { label: 'Visits', num: true, value: (r) => (r.kind === 'set' ? num(r.m.visits) : '—') },
              { label: 'Seen per person', num: true, value: (r) => `${(r.kind === 'set' ? frequencyOf(r.m) : r.ad.frequency).toFixed(1)}×` },
            ]}
          />
        )}
        {tab === 'placements' && <DataTable rows={d.placements} columns={sliceColumns('Placement', 'Visits')} />}
        {tab === 'audience' && (
          <>
            <DataTable rows={d.ages} columns={sliceColumns('Age', 'Visits')} />
            <DataTable rows={d.genders} columns={sliceColumns('Gender', 'Visits')} />
          </>
        )}
        {tab === 'devices' && <DataTable rows={d.devices} columns={sliceColumns('Device', 'Visits')} />}
      </Card>
      {generating && <GenerateAdsModal briefs={[metaBrief(c, s)]} onClose={() => setGenerating(false)} />}
      {pausing && (
        <Modal
          title={`Pause ${c.name}?`}
          confirm="Pause campaign"
          onClose={() => setPausing(false)}
          onConfirm={() => {
            override(`meta-status:${c.id}`, 'Paused', `${c.name} paused (mockup: no Meta call)`);
            setPausing(false);
          }}
        >
          Meta stops showing its ads. Pausing counts as a major edit, so learning starts again after you restart it.
        </Modal>
      )}
    </>
  );
}

export function CampaignDetailPage() {
  const { platform, id = '' } = useParams();
  const google = platform === 'google' ? campaignById.get(id) : undefined;
  const meta = platform === 'meta' ? metaCampaigns.find((c) => c.id === id) : undefined;
  if (google) return <GoogleDetail key={id} c={google} />;
  if (meta) return <MetaDetail key={id} c={meta} />;
  return (
    <div className="card">
      That campaign wasn't found. <Link to="/campaigns">Back to Campaigns</Link>
    </div>
  );
}

