// "Generate ads" on a campaign or site page. It gathers what the dashboard already knows (the site, its place and
// language, the campaign, keywords, what people searched, past ads and how they did), sends it with the article
// address to the AI ad writer, and shows what came back after our checks. Three steps: site voice, text, images. Nothing is created or sent to Google/Meta.
import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Pill } from '../ui';
import { Icon } from '../icons';
import { VoiceProof, VoiceStep } from './SiteVoice';
import { WriterResult } from './AdWriter';
import { ImageMaker } from './ImageMaker';
import { voiceApi, writerApi, type GoogleDraftAd, type MetaDraftAd, type VoiceCard, type WriteAdResult } from './api';
import type { Campaign, Country, Site } from '../data/mock';
import type { MetaCampaign } from '../data/meta';

const LANG: Record<Country, string> = { Portugal: 'pt', Spain: 'es', Italy: 'it', UK: 'en', US: 'en' };
const ISO: Record<Country, string> = { Portugal: 'PT', Spain: 'ES', Italy: 'IT', UK: 'GB', US: 'US' };
const LANG_NAME: Record<string, string> = { pt: 'Portuguese', es: 'Spanish', it: 'Italian', en: 'English' };

/** One labelled fact the AI reads. Shown to the person too, so they see exactly what went in. */
export interface Fact {
  label: string;
  value: string;
}
export interface AdBrief {
  platform: 'google' | 'meta';
  what: string; // "campaign Lisbon events" or "site Lisbon Voices"
  title: string;
  url: string;
  site: Site;
  facts: Fact[];
}

const place = (s: Site) => [s.city, s.region, s.country].filter(Boolean).join(', ');
export function siteFacts(s: Site): Fact[] {
  return [
    { label: 'Site', value: `${s.name} (${s.domain})` },
    { label: 'Kind of site', value: s.kind === 'Local' ? `local news and guide site for ${place(s)}` : `${s.kind.toLowerCase()} site${s.group ? ` about ${s.group}` : ''}, ${s.country}` },
  ];
}
const pct = (n: number) => `${n.toFixed(2)}%`;

export function googleBrief(c: Campaign, s: Site, extra: { keywords: { name: string; quality: number }[]; terms: { term: string; clicks: number; hidden?: boolean }[] }): AdBrief {
  const live = c.creatives.filter((x) => x.status === 'Active');
  const best = [...(live.length ? live : c.creatives)].sort((a, b) => b.ctr - a.ctr);
  const url = best[0]?.landingPage ?? s.domain;
  return {
    platform: 'google',
    what: `campaign “${c.name}”`,
    title: best[0]?.name ?? c.name,
    url: /^https?:\/\//.test(url) ? url : `https://${url}`,
    site: s,
    facts: [
      ...siteFacts(s),
      { label: 'Campaign', value: `${c.name} (${c.type})` },
      ...(extra.keywords.length ? [{ label: 'Keywords', value: extra.keywords.slice(0, 12).map((k) => k.name).join(', ') }] : []),
      ...(extra.terms.length ? [{ label: 'What people searched', value: extra.terms.filter((t) => !t.hidden).sort((a, b) => b.clicks - a.clicks).slice(0, 8).map((t) => t.term).join(', ') }] : []),
      ...(best.length ? [{ label: 'What worked so far', value: best.slice(0, 4).map((x) => `“${x.name}” ${pct(x.ctr)} click rate, ${pct(x.convRate)} conversion rate`).join('; ') }] : []),
    ],
  };
}

export function metaBrief(c: MetaCampaign, s: Site): AdBrief {
  const ads = c.adSets.flatMap((a) => a.ads).sort((a, b) => b.ctr - a.ctr);
  return {
    platform: 'meta',
    what: `campaign “${c.name}”`,
    title: ads[0]?.name ?? c.name,
    url: `https://${s.domain}`,
    site: s,
    facts: [
      ...siteFacts(s),
      { label: 'Campaign', value: c.name },
      { label: 'Who sees it', value: c.adSets.map((a) => a.audience).filter((x, i, all) => all.indexOf(x) === i).join('; ') },
      ...(ads.length ? [{ label: 'What worked so far', value: ads.slice(0, 4).map((x) => `“${x.name}” ${pct(x.ctr)} click rate`).join('; ') }] : []),
    ],
  };
}

/** Meta ads for a whole site: its Meta campaign's facts when it has one, else the site's own facts. */
export function siteMetaBrief(s: Site, mc: MetaCampaign | undefined): AdBrief {
  if (mc) return { ...metaBrief(mc, s), what: `site “${s.name}”` };
  return { platform: 'meta', what: `site “${s.name}”`, title: s.name, url: `https://${s.domain}`, site: s, facts: siteFacts(s) };
}

export function siteBrief(s: Site, campaigns: Campaign[]): AdBrief {
  const creatives = campaigns.flatMap((c) => c.creatives).filter((x) => x.status === 'Active').sort((a, b) => b.ctr - a.ctr);
  const url = creatives[0]?.landingPage ?? s.domain;
  return {
    platform: 'google',
    what: `site “${s.name}”`,
    title: creatives[0]?.name ?? s.name,
    url: /^https?:\/\//.test(url) ? url : `https://${url}`,
    site: s,
    facts: [
      ...siteFacts(s),
      ...(campaigns.length ? [{ label: 'Running campaigns', value: campaigns.map((c) => `${c.name} (${c.type})`).join('; ') }] : []),
      ...(creatives.length ? [{ label: 'What worked so far', value: creatives.slice(0, 4).map((x) => `“${x.name}” ${pct(x.ctr)} click rate`).join('; ') }] : []),
    ],
  };
}

function copyText(r: WriteAdResult) {
  return (r.results ?? [])
    .map((x) => {
      if (r.platform === 'google') {
        const a = x.ad as GoogleDraftAd;
        return `Headlines:\n${a.headlines.join('\n')}\n\nDescriptions:\n${a.descriptions.join('\n')}\n\nPath: /${a.path1}/${a.path2}`;
      }
      const m = x.ad as MetaDraftAd;
      return `${m.headline}\n${m.primaryText}\n${m.description}`;
    })
    .join('\n\n---\n\n');
}

type StepState = 'todo' | 'now' | 'done' | 'off';
function Step({ n, state, label, children }: { n: number; state: StepState; label: string; children: ReactNode }) {
  return (
    <li className={`gen-step ${state}`} aria-labelledby={label} aria-current={state === 'now' ? 'step' : undefined}>
      <span className="step-mark" aria-hidden>
        {state === 'done' ? Icon.check(13) : n}
      </span>
      <div className="step-main">{children}</div>
    </li>
  );
}

/**
 * The pop-up, in three steps: 1 the site's voice (optional, read once per site), 2 text ads, 3 image ads (Meta).
 * Nothing runs by itself: each step is one click, so the person decides about the voice before paying for ads.
 */
export function GenerateAdsModal({ briefs, onClose }: { briefs: AdBrief[]; onClose: () => void }) {
  const [which, setWhich] = useState(0);
  const brief = briefs[which];
  // Results are kept per platform, so switching Google ↔ Meta doesn't pay to write again.
  const [results, setResults] = useState<Record<number, (WriteAdResult & { askedVoice: boolean }) | null>>({});
  const [busyFor, setBusyFor] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const [card, setCard] = useState<VoiceCard | null | undefined>(undefined); // undefined = still loading
  const [useVoice, setUseVoice] = useState(true);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const language = LANG[brief.site.country];
  const r = results[which] ?? null;
  const busy = busyFor === which;

  useEffect(() => {
    let live = true;
    voiceApi
      .get(brief.url)
      .then((x) => {
        if (!live) return;
        setCard(x.card ?? null);
        setVoiceOpen(!!x.card && !x.card.confirmed);
      })
      .catch(() => live && setCard(null));
    return () => {
      live = false;
    };
  }, [brief.url]);

  const run = async (i: number) => {
    const b = briefs[i];
    setBusyFor(i);
    setResults((x) => ({ ...x, [i]: null }));
    setCopied(false);
    const context = b.facts.map((f) => `${f.label}: ${f.value}`).join('\n');
    const askedVoice = !!card && useVoice;
    const out = await writerApi.write({ title: b.title, text: '', url: b.url, context, language: LANG[b.site.country], platform: b.platform, countries: [ISO[b.site.country]], useVoice: askedVoice });
    setResults((x) => ({ ...x, [i]: { ...out, askedVoice } }));
    setBusyFor((cur) => (cur === i ? null : cur));
  };

  const page = r?.page as { read: boolean; reason: string | null; words: number } | null | undefined;
  const sample = (r as { sample?: { title: string } | null } | null)?.sample;
  const textDone = !!r?.ok;
  const meta = brief.platform === 'meta';
  const voiceState: StepState = card ? (card.confirmed ? 'done' : 'now') : 'now';
  const textState: StepState = textDone ? 'done' : card?.confirmed || card === null ? 'now' : 'todo';
  return (
    <Modal title={`New ads for ${brief.what.replace(/^(campaign|site) /, '')}`} onClose={onClose} wide>
      <div className="gen-ads">
        {briefs.length > 1 && (
          <div className="seg gen-switch" role="group" aria-label="Platform">
            {briefs.map((b, i) => (
              <button key={b.platform} className={i === which ? 'on' : ''} aria-pressed={i === which} onClick={() => setWhich(i)}>
                {b.platform === 'google' ? 'Google' : 'Meta (Facebook, Instagram)'}
              </button>
            ))}
          </div>
        )}
        <p className="small muted gen-sub">
          {meta ? 'Facebook and Instagram ad' : 'Google Search ad'} · in {LANG_NAME[language]} · for people in {brief.site.country} · from the article at <span className="mono">{brief.url.replace(/^https?:\/\//, '')}</span>
        </p>

        <ol className="gen-steps">
          <Step n={1} state={voiceState} label="step-voice">
            <VoiceStep url={brief.url} card={card} onCard={setCard} use={useVoice} onUse={setUseVoice} open={voiceOpen} onOpen={setVoiceOpen} />
          </Step>

          <Step n={2} state={textState} label="step-text">
            <div className="step-head">
              <h3 id="step-text">Text ads</h3>
              {r?.ok && <span className="small muted">{r.platform === 'google' ? 'Headlines and descriptions' : 'Post text, headline, description'}</span>}
            </div>
            <div className="step-body">
              {!r && !busy && <p className="step-lead">Reads the article and writes the ad text, then checks it against {meta ? "Meta's" : "Google's"} length and policy rules.</p>}
              <div className="gen-actions">
                <button className={`btn${textDone ? '' : ' primary'}`} disabled={busy} onClick={() => run(which)}>
                  {busy ? 'Writing…' : r ? 'Write again' : 'Write text ads'}
                </button>
                {r?.ok && (
                  <button
                    className="btn"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(copyText(r));
                        setCopied(true);
                      } catch {
                        setCopied(false);
                      }
                    }}
                  >
                    {copied ? 'Copied' : 'Copy the text'}
                  </button>
                )}
                {!busy && <span className="small muted">{card && useVoice ? 'With the site voice' : 'Without the site voice'} · under $0.01</span>}
              </div>
              {busy && (
                <div className="gen-busy">
                  <span className="spinner" aria-hidden /> Writing the ads, then checking them against {meta ? "Meta's" : "Google's"} rules…
                </div>
              )}
              {r && !r.ok && (
                <p className="warn-text">
                  {r.summary}
                  {/200 characters/.test(r.summary ?? '') && (
                    <span className="small">
                      {' '}This site has no article we can read: sample sites aren't real, and 160 of them have made-up articles. Sites named after real people, teams, museums, universities or branded events have none on purpose. Try one of those, or a real site.
                    </span>
                  )}
                </p>
              )}
              {r?.ok && <VoiceProof v={r.voice} asked={r.askedVoice} />}
              {r?.ok && <WriterResult r={r} platform={brief.platform} url={brief.url} siteName={brief.site.name} image={meta ? image : null} />}
              <details className="gen-facts">
                <summary>What the AI was given ({brief.facts.length + 1} facts{card && useVoice ? ' and the site voice' : ''})</summary>
                <ul>
                  <li>
                    <b>Article page:</b> <span className="mono">{brief.url}</span>
                    {sample && <span className="muted small"> (sample site: used the made-up article “{sample.title}”)</span>}
                    {page && (page.read ? <Pill tone="ok">read, {page.words} words</Pill> : <span className="muted small"> (not read: {page.reason})</span>)}
                  </li>
                  {brief.facts.map((f) => (
                    <li key={f.label}>
                      <b>{f.label}:</b> {f.value}
                    </li>
                  ))}
                  {card && useVoice && (
                    <li>
                      <b>Site voice:</b> the notes in step 1{card.confirmed ? '' : ' (not confirmed yet)'}
                    </li>
                  )}
                </ul>
              </details>
            </div>
          </Step>

          {meta && (
            <Step n={3} state={textDone ? 'now' : 'off'} label="step-images">
              <div className="step-head">
                <h3 id="step-images">Image ads</h3>
                <span className="small muted">4 different photo ads</span>
              </div>
              <div className="step-body">
                {textDone ? (
                  <ImageMaker
                    title={brief.title}
                    url={brief.url}
                    context={brief.facts.map((f) => `${f.label}: ${f.value}`).join('; ')}
                    language={language}
                    ad={(r?.results ?? []).find((x) => x.policy?.ok)?.ad as MetaDraftAd | undefined}
                    onUse={setImage}
                    useVoice={!!card && useVoice}
                    hasVoice={!!card}
                  />
                ) : (
                  <p className="step-lead muted">Write the text ads first: the pictures use their headline.</p>
                )}
              </div>
            </Step>
          )}
        </ol>
        <p className="small muted">Sample data: nothing is sent to {meta ? 'Meta' : 'Google'}. With a real account, these go into the normal create form: created paused, approved as usual.</p>
      </div>
    </Modal>
  );
}
