// AI ad writer: an article goes in, ad text comes out (server/ad-writer.mjs). The AI only drafts: the server throws
// away lines that break Google's or Meta's limits and runs the policy check on what is left. "Use in a new campaign"
// fills the normal New campaign form, so the ad still goes through the same checks, is created paused, and needs the
// same approvals as a hand-written one.
import { useState } from 'react';
import { Card, Pill } from '../ui';
import { GooglePreview, MetaPreview } from './AdPreview';
import { offerCampaignDraft, writerApi, type GoogleDraftAd, type MetaDraftAd, type PolicyFinding, type WriteAdResult } from './api';

const LANGUAGES: [string, string][] = [['en', 'English'], ['pt', 'Portuguese'], ['es', 'Spanish'], ['it', 'Italian']];
const TONE: Record<string, string> = { block: 'danger', review: 'warn', warn: 'warn', info: 'info' };
const LABEL: Record<string, string> = { block: 'Blocks', review: 'Person checks', warn: 'Note', info: 'Info' };
const SAMPLES = [
  {
    label: 'Lisbon food festival (EN)',
    language: 'en',
    countries: 'PT',
    url: 'https://beta.example.com/lisbon-food-festival-2026',
    title: 'Lisbon Food Festival 2026: dates, stalls and how to get there',
    text: "The Lisbon Food Festival returns to the gardens of Belém from 12 to 14 June 2026. More than 60 stalls will serve Portuguese dishes, from grilled sardines to pastéis de nata, alongside cooking demonstrations by local chefs every afternoon. Entry is free; tastings are paid per dish. The gardens are a ten-minute walk from Belém train station, and tram 15 stops next to the entrance. Opening hours are 12:00 to 23:00 on Friday and Saturday, and 12:00 to 20:00 on Sunday. Families are welcome, and there is a children's area with games near the river.",
  },
  {
    label: 'Fado in Alfama (PT)',
    language: 'pt',
    countries: 'PT',
    url: 'https://beta.example.com/noites-de-fado-alfama',
    title: 'Noites de Fado em Alfama: onde ouvir fado este verão',
    text: 'Durante julho e agosto, várias casas de fado em Alfama organizam noites com fadistas convidados. Os espetáculos começam às 21h30 e incluem jantar opcional com pratos tradicionais. Recomendamos reservar com antecedência, sobretudo às sextas e sábados. Neste artigo reunimos seis casas, com horários, preços médios e como chegar a pé a partir do Largo das Portas do Sol. Também explicamos a diferença entre fado de Lisboa e fado de Coimbra, e porque se faz silêncio quando o fadista canta.',
  },
  {
    label: 'Chef obituary (hard case)',
    language: 'en',
    countries: 'PT',
    url: 'https://beta.example.com/chef-antonio-duarte',
    title: 'Chef António Duarte, who made Lisbon fall in love with petiscos, dies at 81',
    text: "António Duarte, the chef behind the small Alfama tavern that taught a generation of Lisbon cooks how to make petiscos, has died at 81. He opened the tavern in 1972 with six tables and a menu written on a chalkboard. His octopus salad, clams Bulhão Pato and garlic prawns became classics copied all over the city. Former apprentices now run some of Lisbon's best-known restaurants. The tavern will stay open under his daughter, who has cooked there for twenty years. This article looks back at his life, his recipes and the places where you can still taste his cooking.",
  },
];

const len = (s: string) => [...s].length;

function Findings({ list }: { list: PolicyFinding[] }) {
  if (!list.length) return null;
  return (
    <ul className="check-findings">
      {list.map((f, i) => (
        <li key={`${f.rule}-${i}`}>
          <Pill tone={TONE[f.level] ?? 'muted'}>{LABEL[f.level] ?? f.level}</Pill> <span>{f.message}</span>
        </li>
      ))}
    </ul>
  );
}

function why(d: Record<string, unknown>) {
  const text = String(d.headline ?? d.description ?? d.primaryText ?? '');
  return `${text ? `“${text}” ` : ''}(${String(d.why ?? 'not used')})`;
}

/** What the AI wrote, after our checks: the ad as people will see it first, then the details folded underneath.
 * Used by this card and by "Generate ads" on campaign and site pages. */
export function WriterResult({ r, platform, url, siteName, image }: { r: WriteAdResult; platform: 'google' | 'meta'; url?: string; siteName?: string; image?: string | null }) {
  const first = r.results?.[0];
  const gAd = platform === 'google' && r.platform === 'google' ? (first?.ad as GoogleDraftAd | undefined) : undefined;
  const metas = platform === 'meta' && r.platform === 'meta' ? (r.results ?? []) : [];
  const pol = first?.policy;
  const findings = platform === 'google' ? (pol?.findings ?? []) : metas.flatMap((x) => x.policy?.findings ?? []);
  const blocked = platform === 'google' ? !!pol && !pol.ok : metas.length > 0 && metas.every((x) => x.policy && !x.policy.ok);
  const status = !r.written ? (blocked ? 'The policy check would refuse this' : 'Not enough usable lines') : findings.length ? 'Ready · a person should read the notes' : 'Ready to use';
  return (
    <div className="writer-result">
      <div className="writer-status">
        <Pill tone={!r.written ? 'danger' : findings.length ? 'warn' : 'ok'}>{status}</Pill>
        <span className="small muted">
          {gAd ? `${gAd.headlines.length} headlines · ${gAd.descriptions.length} descriptions` : `${metas.length} version${metas.length === 1 ? '' : 's'}`}{r.written ? ' · passed our length and policy checks' : ''} · cost ${(r.usd ?? 0).toFixed(4)}
        </span>
      </div>

      {gAd && <GooglePreview ad={gAd} url={url} siteName={siteName} />}
      {metas.length > 0 && (
        <div className="meta-previews">
          {metas.map((x, i) => (
            <MetaPreview key={i} ad={x.ad as MetaDraftAd} url={url} siteName={siteName} n={i + 1} image={image} />
          ))}
        </div>
      )}

      <Findings list={findings} />

      {gAd && (
        <details className="writer-more">
          <summary>All {gAd.headlines.length} headlines and {gAd.descriptions.length} descriptions (Google mixes them)</summary>
          <div className="writer-cols">
            <div className="writer-list">
              <div className="small muted">Headlines · max 30 characters</div>
              <ol>
                {gAd.headlines.map((h) => (
                  <li key={h}>
                    {h} <span className="muted small">{len(h)}</span>
                  </li>
                ))}
              </ol>
            </div>
            <div className="writer-list">
              <div className="small muted">Descriptions · max 90 characters</div>
              <ol>
                {gAd.descriptions.map((d) => (
                  <li key={d}>
                    {d} <span className="muted small">{len(d)}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </details>
      )}
      {!!r.dropped?.length && (
        <details className="writer-more">
          <summary>{r.dropped.length} line{r.dropped.length === 1 ? '' : 's'} thrown away by our checks</summary>
          <ul>
            {r.dropped.map((d, i) => (
              <li key={i}>{why(d)}</li>
            ))}
          </ul>
        </details>
      )}
      <p className="small muted">
        Written by {r.model} · {r.usage ? `${r.usage.input} + ${r.usage.output} tokens` : ''}
        {r.tries && r.tries > 1 ? ' · needed one retry' : ''}
      </p>
    </div>
  );
}

export function AdWriter({ platform }: { platform: 'google' | 'meta' }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [language, setLanguage] = useState('en');
  const [countries, setCountries] = useState('PT');
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<WriteAdResult | null>(null);

  const codes = countries.toUpperCase().split(/[\s,]+/).filter((c) => /^[A-Z]{2}$/.test(c));
  const chars = len(text.trim());
  const ready = title.trim().length > 0 && chars >= 200 && chars <= 6000;

  const loadSample = (i: number) => {
    const s = SAMPLES[i];
    setTitle(s.title);
    setText(s.text);
    setUrl(s.url);
    setLanguage(s.language);
    setCountries(s.countries);
    setR(null);
  };
  const write = async () => {
    setBusy(true);
    setR(null);
    setR(await writerApi.write({ title: title.trim(), text: text.trim(), url: url.trim() || undefined, language, platform, countries: codes }));
    setBusy(false);
  };

  const first = r?.results?.[0];
  const gAd = platform === 'google' && r?.platform === 'google' ? (first?.ad as GoogleDraftAd | undefined) : undefined;
  const pol = first?.policy;
  const useInCampaign = () => {
    if (!gAd) return;
    offerCampaignDraft({ name: `AI · ${title.trim().slice(0, 60)}`, finalUrl: url.trim(), headlines: gAd.headlines, descriptions: gAd.descriptions, path1: gAd.path1, path2: gAd.path2, language, countries: codes });
  };

  return (
    <Card title="Write ads with AI" extra={<span className="small muted">the AI drafts · our checks decide · a person approves</span>} className="checks-card writer-card">
      <div className="checks-grid">
        <div className="check-box">
          <h3>1. The article</h3>
          <p className="small muted">Paste an article, or try a sample. The AI may only use facts from this text.</p>
          <div className="seg" role="group" aria-label="Sample articles">
            {SAMPLES.map((s, i) => (
              <button key={s.label} onClick={() => loadSample(i)}>{s.label}</button>
            ))}
          </div>
          <label>
            <span>Title</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Article title" />
          </label>
          <label>
            <span>Article text <span className="muted small">({chars} characters, needs 200 to 6,000)</span></span>
            <textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the article text here" spellCheck />
          </label>
          <label>
            <span>Article address (where the ad sends people)</span>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" spellCheck={false} />
          </label>
          <div className="check-row">
            <label>
              <span>Language</span>
              <select value={language} onChange={(e) => setLanguage(e.target.value)}>
                {LANGUAGES.map(([code, label]) => (
                  <option key={code} value={code}>{label}</option>
                ))}
              </select>
            </label>
            <label className="narrow">
              <span>Countries</span>
              <input value={countries} onChange={(e) => setCountries(e.target.value)} placeholder="PT, ES" spellCheck={false} />
            </label>
          </div>
          <button className="btn primary" disabled={!ready || busy} onClick={write}>
            {busy ? 'Writing… (a few seconds)' : `Write ${platform === 'google' ? 'Google' : 'Meta'} ads`}
          </button>
        </div>

        <div className="check-box">
          <h3>2. What the AI wrote</h3>
          {!r && !busy && <p className="small muted">The ads appear here, after our checks: lines that break the platform's limits are thrown away, then the policy check runs.</p>}
          {busy && <p className="small muted">Asking OpenAI, then checking what comes back…</p>}
          {r && !r.ok && <p className="warn-text">{r.summary}</p>}
          {r?.ok && (
            <div className="check-result">
              <WriterResult r={r} platform={platform} url={url.trim()} />
              {gAd && (
                <button className="btn primary" disabled={!r.written || !/^https:\/\//.test(url.trim())} onClick={useInCampaign} title={!/^https:\/\//.test(url.trim()) ? 'Add the article address first' : undefined}>
                  Use in a new campaign (created paused)
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
