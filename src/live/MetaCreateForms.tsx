// Forms that create real things in the connected Meta ad account: a new campaign (image, campaign, ad set, creative,
// ad, all paused) and a new ad in an existing campaign. The server checks everything again.
import { useState } from 'react';
import { Modal } from '../ui';
import { metaApi, money, takeMetaDraft, type StepResult } from './api';
import { Problem } from './CreateForms';

// Meta lists these as recommended lengths, not limits: longer text is cut off or folded behind "See more".
const RECOMMENDED = { headline: 25, primaryText: 90 };
const MAX_IMAGE = 8 * 1024 * 1024; // our limit, not Meta's
const CTAS: [string, string][] = [
  ['LEARN_MORE', 'Learn more'],
  ['SIGN_UP', 'Sign up'],
  ['SHOP_NOW', 'Shop now'],
  ['BOOK_NOW', 'Book now'],
  ['CONTACT_US', 'Contact us'],
];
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
const len = (s: string) => [...s.trim()].length;

interface Draft {
  link: string;
  primaryText: string;
  headline: string;
  description: string;
  cta: string;
  image: { type: string; data: string; name: string; size: number } | null;
}
const empty: Draft = { link: '', primaryText: '', headline: '', description: '', cta: 'LEARN_MORE', image: null };
const body = (d: Draft) => ({ link: d.link.trim(), primaryText: d.primaryText.trim(), headline: d.headline.trim(), description: d.description.trim(), cta: d.cta, image: d.image && { type: d.image.type, data: d.image.data } });
const ready = (d: Draft) => /^https:\/\/[^/]+\.[^/]+/.test(d.link.trim()) && len(d.primaryText) > 0 && len(d.headline) > 0 && !!d.image;

function Count({ n, rec }: { n: number; rec: number }) {
  return <span className={`chg ${n > rec ? 'warn' : 'good'}`}>{n}/{rec} recommended</span>;
}

function AdFields({ d, set }: { d: Draft; set: (d: Draft) => void }) {
  const [imgError, setImgError] = useState<string | null>(null);
  const pick = (file: File | undefined) => {
    setImgError(null);
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) return setImgError('Use a JPG or PNG.');
    if (file.size > MAX_IMAGE) return setImgError(`That file is ${(file.size / 1048576).toFixed(1)} MB; our limit is 8 MB.`);
    const reader = new FileReader();
    reader.onload = () => set({ ...d, image: { type: file.type, data: String(reader.result).replace(/^data:[^,]*,/, ''), name: file.name, size: file.size } });
    reader.onerror = () => setImgError('That file could not be read.');
    reader.readAsDataURL(file);
  };
  return (
    <>
      <label>
        Landing page
        <input type="url" value={d.link} onChange={(e) => set({ ...d, link: e.target.value })} placeholder="https://yoursite.com/page" spellCheck={false} />
        <span className="form-hint">Must be an original page, not one full of ads.</span>
      </label>
      <label>
        Image
        <input type="file" accept="image/jpeg,image/png" onChange={(e) => pick(e.target.files?.[0])} />
        <span className="form-hint">JPG or PNG, up to 8 MB. Use your own photo or one you have the rights to. No real people made with AI.</span>
        {imgError && <span className="form-hint warn">{imgError}</span>}
      </label>
      <label>
        <span>
          Primary text <Count n={len(d.primaryText)} rec={RECOMMENDED.primaryText} />
        </span>
        <textarea rows={3} value={d.primaryText} onChange={(e) => set({ ...d, primaryText: e.target.value })} placeholder="The text above the image." />
      </label>
      <div className="form-row">
        <label>
          <span>
            Headline <Count n={len(d.headline)} rec={RECOMMENDED.headline} />
          </span>
          <input value={d.headline} onChange={(e) => set({ ...d, headline: e.target.value })} placeholder="Under the image" />
        </label>
        <label>
          <span>
            Description <span className="muted">(optional)</span>
          </span>
          <input value={d.description} onChange={(e) => set({ ...d, description: e.target.value })} placeholder="Under the headline" />
        </label>
      </div>
      <label>
        Button
        <select value={d.cta} onChange={(e) => set({ ...d, cta: e.target.value })}>
          {CTAS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <Preview d={d} />
    </>
  );
}

/** A rough look at the feed ad. Meta's own preview may crop or fold text differently. */
function Preview({ d }: { d: Draft }) {
  if (!d.image && !d.primaryText && !d.headline) return null;
  let host = '';
  try {
    host = new URL(d.link).hostname.replace(/^www\./, '');
  } catch {
    /* not a full address yet */
  }
  return (
    <div className="fb-preview" aria-label="Rough preview of the ad">
      <span className="form-hint">Rough preview. Meta shows the real one in Ads Manager.</span>
      <div className="fb-card">
        {d.primaryText && <p className="fb-text">{d.primaryText}</p>}
        {d.image ? <img src={`data:${d.image.type};base64,${d.image.data}`} alt="" /> : <div className="fb-noimg">Image</div>}
        <div className="fb-foot">
          <div>
            <span className="fb-host">{host.toUpperCase()}</span>
            <b>{d.headline || 'Headline'}</b>
            {d.description && <span>{d.description}</span>}
          </div>
          <span className="fb-cta">{CTAS.find(([v]) => v === d.cta)?.[1]}</span>
        </div>
      </div>
    </div>
  );
}

const advice = 'Avoid sensational text about deaths, accidents, illness or arrests, and fake testimonials: these are the usual reasons ads are rejected or accounts restricted.';

export function NewMetaCampaignModal({ maxDaily, currency, onClose, onDone }: { maxDaily: number; currency: string; onClose: () => void; onDone: (r: StepResult) => void }) {
  const [name, setName] = useState('');
  // Filled in when the image maker's "Use" left a draft (image + ad text); empty otherwise.
  const [d, setD] = useState<Draft>(() => {
    const x = takeMetaDraft();
    return x ? { ...empty, ...x } : empty;
  });
  const [countries, setCountries] = useState<string[]>(['GB']);
  const [daily, setDaily] = useState(String(Math.min(3, maxDaily)));
  const [beneficiary, setBeneficiary] = useState('');
  const [payor, setPayor] = useState('');
  const [notPolitical, setNotPolitical] = useState(false);
  const [notSpecial, setNotSpecial] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<StepResult | null>(null);
  const eu = countries.some((c) => EU.has(c));
  const ok = name.trim() && ready(d) && countries.length > 0 && Number(daily) > 0 && Number(daily) <= maxDaily && (!eu || (beneficiary.trim() && payor.trim())) && notPolitical && notSpecial && !busy;

  const submit = async () => {
    setBusy(true);
    const r = await metaApi.createCampaign({ name: name.trim(), ...body(d), countries, dailyBudget: Number(daily), dsaBeneficiary: beneficiary.trim(), dsaPayor: payor.trim(), notPolitical, notSpecialCategory: notSpecial });
    setBusy(false);
    if (r.ok) onDone(r);
    else setResult(r);
  };

  return (
    <Modal title="New Meta campaign" wide confirm={busy ? 'Creating…' : 'Create paused campaign'} confirmDisabled={!ok} onClose={onClose} onConfirm={submit}>
      <p className="form-lead">Creates the campaign, its ad set and one ad, all paused. Nothing runs or spends until someone switches it on.</p>
      <label>
        Campaign name
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Lisbon events, November" maxLength={70} />
      </label>
      <AdFields d={d} set={setD} />
      <fieldset className="form-checks">
        <legend>Countries</legend>
        {COUNTRIES.map(([code, label]) => (
          <label key={code} className="check">
            <input type="checkbox" checked={countries.includes(code)} onChange={(e) => setCountries((c) => (e.target.checked ? [...c, code] : c.filter((x) => x !== code)))} />
            {label}
          </label>
        ))}
      </fieldset>
      {eu && (
        <>
          <p className="form-hint warn">EU country picked: EU law makes Meta ask who the ad is for and who pays. Meta doesn't allow ads about politics or social issues in the EU at all.</p>
          <div className="form-row">
            <label>
              Who the ad is for
              <input value={beneficiary} onChange={(e) => setBeneficiary(e.target.value)} placeholder="Site or brand name" />
            </label>
            <label>
              Who pays for it
              <input value={payor} onChange={(e) => setPayor(e.target.value)} placeholder="Company name" />
            </label>
          </div>
        </>
      )}
      <label>
        Daily budget ({currency})
        <input type="number" min="1" max={maxDaily} step="0.5" value={daily} onChange={(e) => setDaily(e.target.value)} />
        <span className="form-hint">Up to {money(maxDaily, currency)}, the server's cap.</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={notPolitical} onChange={(e) => setNotPolitical(e.target.checked)} />
        Not about politics, elections or social issues.
      </label>
      <label className="check">
        <input type="checkbox" checked={notSpecial} onChange={(e) => setNotSpecial(e.target.checked)} />
        Not about housing, jobs, credit or financial products.
      </label>
      <p className="form-hint">{advice}</p>
      <Problem result={result} />
    </Modal>
  );
}

export function AddMetaAdModal({ campaign, onClose, onDone }: { campaign: { id: string; name: string; status: string }; onClose: () => void; onDone: (r: StepResult) => void }) {
  const [d, setD] = useState<Draft>(empty);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<StepResult | null>(null);
  const running = campaign.status === 'ACTIVE';
  const ok = ready(d) && (!running || typed.trim() === campaign.name) && !busy;

  const submit = async () => {
    setBusy(true);
    const r = await metaApi.addAd(campaign.id, body(d), running ? `ENABLE ${campaign.id}` : undefined);
    setBusy(false);
    if (r.ok) onDone(r);
    else setResult(r);
  };

  return (
    <Modal title={`New ad · ${campaign.name}`} wide confirm={busy ? 'Adding…' : running ? 'Add ad · spends money' : 'Add paused ad'} danger={running} confirmDisabled={!ok} onClose={onClose} onConfirm={submit}>
      <p className="form-lead">{running ? 'This campaign is running: the ad starts showing as soon as Meta approves it.' : 'The ad is added paused and goes on together with the campaign.'}</p>
      <AdFields d={d} set={setD} />
      <p className="form-hint">{advice}</p>
      {running && (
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
