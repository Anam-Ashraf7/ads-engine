// Forms that create real things in the connected Google Ads account: a new Search campaign (always paused) and a
// new ad in an existing campaign. The counts here match the server's checks; the server checks again regardless.
import { useState } from 'react';
import { Modal } from '../ui';
import { api, money, takeCampaignDraft, type StepResult, type PolicyResult } from './api';

const LIMIT = { headline: 30, description: 90, path: 15 };
const COUNTRIES: [string, string][] = [
  ['US', 'United States'],
  ['GB', 'United Kingdom'],
  ['IE', 'Ireland'],
  ['CA', 'Canada'],
  ['AU', 'Australia'],
  ['PT', 'Portugal'],
  ['ES', 'Spain'],
  ['IT', 'Italy'],
];
const EU = new Set(['IE', 'PT', 'ES', 'IT']);
const LANGUAGES: [string, string][] = [
  ['en', 'English'],
  ['pt', 'Portuguese'],
  ['es', 'Spanish'],
  ['it', 'Italian'],
];

const lines = (s: string) => s.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
const wide = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
const count = (s: string) => [...s].reduce((n, c) => n + (wide.test(c) ? 2 : 1), 0);

/** A box with one line per item, and a live count per line against Google's limit. */
function LinesField({ label, hint, value, onChange, max, min, most }: { label: string; hint: string; value: string; onChange: (v: string) => void; max: number; min: number; most: number }) {
  const items = lines(value);
  const over = items.filter((l) => count(l) > max).length;
  const tone = items.length < min || items.length > most || over ? 'bad' : 'good';
  return (
    <label>
      <span>
        {label} <span className={`chg ${tone}`}>{items.length} of {min}–{most}</span>
      </span>
      <textarea rows={Math.min(8, Math.max(3, items.length + 1))} value={value} onChange={(e) => onChange(e.target.value)} spellCheck />
      <span className="form-hint">{hint}</span>
      {items.some((l) => count(l) > max - 5) && (
        <ul className="line-counts">
          {items.map((l, i) => (
            <li key={i} className={count(l) > max ? 'bad' : ''}>
              {count(l)}/{max} · {l}
            </li>
          ))}
        </ul>
      )}
    </label>
  );
}

interface AdDraft {
  finalUrl: string;
  headlines: string;
  descriptions: string;
  path1: string;
  path2: string;
}
const emptyAd: AdDraft = { finalUrl: '', headlines: '', descriptions: '', path1: '', path2: '' };
const adBody = (a: AdDraft) => ({ finalUrl: a.finalUrl.trim(), headlines: lines(a.headlines), descriptions: lines(a.descriptions), path1: a.path1.trim(), path2: a.path2.trim() });
const adReady = (a: AdDraft) => {
  const b = adBody(a);
  return /^https:\/\/[^/]+\.[^/]+/.test(b.finalUrl) && b.headlines.length >= 3 && b.headlines.length <= 15 && b.headlines.every((h) => count(h) <= LIMIT.headline) && b.descriptions.length >= 2 && b.descriptions.length <= 4 && b.descriptions.every((d) => count(d) <= LIMIT.description) && count(b.path1) <= LIMIT.path && count(b.path2) <= LIMIT.path;
};

function AdFields({ ad, set }: { ad: AdDraft; set: (a: AdDraft) => void }) {
  return (
    <>
      <label>
        Landing page
        <input type="url" value={ad.finalUrl} onChange={(e) => set({ ...ad, finalUrl: e.target.value })} placeholder="https://yoursite.com/page" spellCheck={false} />
        <span className="form-hint">The page people land on. Must be an original page, not one full of ads.</span>
      </label>
      <LinesField label="Headlines" hint="One per line, up to 30 characters each. Google mixes them." value={ad.headlines} onChange={(v) => set({ ...ad, headlines: v })} max={LIMIT.headline} min={3} most={15} />
      <LinesField label="Descriptions" hint="One per line, up to 90 characters each." value={ad.descriptions} onChange={(v) => set({ ...ad, descriptions: v })} max={LIMIT.description} min={2} most={4} />
      <div className="form-row">
        <label>
          <span>
            Display path 1 <span className="muted">(optional)</span>
          </span>
          <input value={ad.path1} maxLength={30} onChange={(e) => set({ ...ad, path1: e.target.value })} placeholder="events" spellCheck={false} />
        </label>
        <label>
          <span>
            Display path 2 <span className="muted">(optional)</span>
          </span>
          <input value={ad.path2} maxLength={30} onChange={(e) => set({ ...ad, path2: e.target.value })} placeholder="this-week" spellCheck={false} />
        </label>
      </div>
    </>
  );
}

export function Problem({ result }: { result: StepResult | null }) {
  if (!result || result.ok) return null;
  const errors = (result.errors as string[] | undefined) ?? [];
  const pol = result.policy as PolicyResult | undefined;
  const review = pol?.findings.filter((f) => f.level !== 'block') ?? [];
  return (
    <div className="form-problem" role="alert">
      {pol && <strong>Not sent: our policy check found a problem.</strong>}
      {errors.length ? (
        <ul>
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : (
        result.summary
      )}
      {review.length > 0 && (
        <>
          <p className="small">Also worth a look (these alone would not stop it):</p>
          <ul className="small">
            {review.map((f) => (
              <li key={f.rule}>{f.message}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const noAdvice = 'Avoid sensational headlines about deaths, accidents, illness or arrests: Google can suspend an account for those without warning.';

export function NewCampaignModal({ maxDaily, currency, onClose, onDone }: { maxDaily: number; currency: string; onClose: () => void; onDone: (r: StepResult) => void }) {
  // Filled in when the AI ad writer sent its draft here ("Use in a new campaign"); otherwise empty.
  const [draft] = useState(takeCampaignDraft);
  const known = (draft?.countries ?? []).filter((c) => COUNTRIES.some(([k]) => k === c));
  const [name, setName] = useState(draft?.name ?? '');
  const [ad, setAd] = useState<AdDraft>(draft ? { finalUrl: draft.finalUrl, headlines: draft.headlines.join('\n'), descriptions: draft.descriptions.join('\n'), path1: draft.path1, path2: draft.path2 } : emptyAd);
  const [keywords, setKeywords] = useState('');
  const [matchType, setMatchType] = useState('PHRASE');
  const [countries, setCountries] = useState<string[]>(known.length ? known : ['GB']);
  const [language, setLanguage] = useState(draft && LANGUAGES.some(([k]) => k === draft.language) ? draft.language : 'en');
  const [daily, setDaily] = useState(String(Math.min(3, maxDaily)));
  const [maxCpc, setMaxCpc] = useState('0.5');
  const [notPolitical, setNotPolitical] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<StepResult | null>(null);

  const kws = lines(keywords);
  const ready = name.trim() && adReady(ad) && kws.length > 0 && countries.length > 0 && Number(daily) > 0 && Number(daily) <= maxDaily && Number(maxCpc) > 0 && Number(maxCpc) <= Number(daily) && notPolitical && !busy;

  const submit = async () => {
    setBusy(true);
    const r = await api.createCampaign({ name: name.trim(), ...adBody(ad), keywords: kws.map((text) => ({ text, matchType })), countries, language, dailyBudget: Number(daily), maxCpc: Number(maxCpc), notPolitical });
    setBusy(false);
    if (r.ok) onDone(r);
    else setResult(r);
  };

  return (
    <Modal title="New Search campaign" wide confirm={busy ? 'Creating…' : 'Create paused campaign'} confirmDisabled={!ready} onClose={onClose} onConfirm={submit}>
      <p className="form-lead">It is created paused, so nothing runs or spends until someone switches it on.</p>
      <label>
        Campaign name
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Lisbon events, November" maxLength={100} />
      </label>
      <AdFields ad={ad} set={setAd} />
      <label>
        <span>
          Keywords <span className={`chg ${kws.length ? 'good' : 'bad'}`}>{kws.length}</span>
        </span>
        <textarea rows={4} value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder={'lisbon events\nthings to do in lisbon'} spellCheck={false} />
        <span className="form-hint">One per line, without [ ] or quotes.</span>
      </label>
      <label>
        Match type for these keywords
        <select value={matchType} onChange={(e) => setMatchType(e.target.value)}>
          <option value="PHRASE">Phrase: searches that include the meaning</option>
          <option value="EXACT">Exact: searches with the same meaning</option>
          <option value="BROAD">Broad: related searches too</option>
        </select>
      </label>
      <fieldset className="form-checks">
        <legend>Countries</legend>
        {COUNTRIES.map(([code, label]) => (
          <label key={code} className="check">
            <input type="checkbox" checked={countries.includes(code)} onChange={(e) => setCountries((c) => (e.target.checked ? [...c, code] : c.filter((x) => x !== code)))} />
            {label}
          </label>
        ))}
      </fieldset>
      {countries.some((c) => EU.has(c)) && <p className="form-hint warn">EU country picked: no ads about politics, elections or social issues there.</p>}
      <label>
        Language of the people searching
        <select value={language} onChange={(e) => setLanguage(e.target.value)}>
          {LANGUAGES.map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="form-row">
        <label>
          Daily budget ({currency})
          <input type="number" min="0.5" max={maxDaily} step="0.5" value={daily} onChange={(e) => setDaily(e.target.value)} />
          <span className="form-hint">Up to {money(maxDaily, currency)}, the server's cap.</span>
        </label>
        <label>
          Highest price per click
          <input type="number" min="0.01" step="0.05" value={maxCpc} onChange={(e) => setMaxCpc(e.target.value)} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={notPolitical} onChange={(e) => setNotPolitical(e.target.checked)} />
        These ads are not about politics, elections or social issues.
      </label>
      <p className="form-hint">{noAdvice}</p>
      <Problem result={result} />
    </Modal>
  );
}

export function AddAdModal({ campaign, live, running, onClose, onDone }: { campaign: { id: string; name: string }; live: boolean; running: boolean; onClose: () => void; onDone: (r: StepResult) => void }) {
  const [ad, setAd] = useState<AdDraft>(emptyAd);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<StepResult | null>(null);
  const needsConfirm = live && running;
  const ready = adReady(ad) && (!needsConfirm || typed.trim() === campaign.name) && !busy;

  const submit = async () => {
    setBusy(true);
    const r = await api.addAd(campaign.id, adBody(ad), needsConfirm ? `ENABLE ${campaign.id}` : undefined);
    setBusy(false);
    if (r.ok) onDone(r);
    else setResult(r);
  };

  return (
    <Modal title={`New ad · ${campaign.name}`} wide confirm={busy ? 'Adding…' : needsConfirm ? 'Add ad · real money' : 'Add ad'} danger={needsConfirm} confirmDisabled={!ready} onClose={onClose} onConfirm={submit}>
      <p className="form-lead">{needsConfirm ? 'This campaign is running in a real account: the ad starts showing as soon as Google approves it.' : 'Google reviews every new ad before it shows. An ad group can have 3 active ads.'}</p>
      <AdFields ad={ad} set={setAd} />
      <p className="form-hint">{noAdvice}</p>
      {needsConfirm && (
        <label className="confirm-type">
          <span>
            Type the campaign name to confirm: <code>{campaign.name}</code>
          </span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} />
        </label>
      )}
      <Problem result={result} />
    </Modal>
  );
}
