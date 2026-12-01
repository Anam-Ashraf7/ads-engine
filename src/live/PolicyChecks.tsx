// Ad and page checks: try ad text against our policy word check, and score an article page before paying to send people
// to it. Both are read-only on the server (server/policy-check.mjs, server/page-scorer.mjs). The same policy check also
// runs on every create, so this card is for trying text out before writing it into a campaign.
import { useState } from 'react';
import { Card, Pill } from '../ui';
import { checksApi, type PageScore, type PolicyFinding, type PolicyResult, type StepResult } from './api';

const TONE: Record<string, string> = { block: 'danger', fail: 'danger', review: 'warn', warn: 'warn', info: 'info', ok: 'ok' };
const LABEL: Record<string, string> = { block: 'Blocks', fail: 'Fails', review: 'Person checks', warn: 'Note', info: 'Info' };
const EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);

function Findings({ list }: { list: PolicyFinding[] }) {
  if (!list.length) return null;
  return (
    <ul className="check-findings">
      {list.map((f, i) => (
        <li key={`${f.rule}-${i}`}>
          <Pill tone={TONE[f.level] ?? 'muted'}>{LABEL[f.level] ?? f.level}</Pill> <span>{f.message}</span>
          {f.source && (
            <>
              {' '}
              <a href={f.source} target="_blank" rel="noreferrer" className="small">
                rule
              </a>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export function PolicyChecks() {
  const [platform, setPlatform] = useState<'google' | 'meta'>('google');
  const [text, setText] = useState('');
  const [finalUrl, setFinalUrl] = useState('');
  const [countries, setCountries] = useState('PT');
  const [adResult, setAdResult] = useState<StepResult | null>(null);
  const [pageUrl, setPageUrl] = useState('');
  const [page, setPage] = useState<PageScore | null>(null);
  const [busy, setBusy] = useState<'ad' | 'page' | null>(null);

  const codes = countries.toUpperCase().split(/[\s,]+/).filter((c) => /^[A-Z]{2}$/.test(c));
  const checkAd = async () => {
    setBusy('ad');
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const ad = platform === 'google' ? { headlines: lines, finalUrl: finalUrl.trim() || undefined } : { primaryText: lines.join('\n'), link: finalUrl.trim() || undefined };
    setAdResult(await checksApi.ad(ad, platform, codes));
    setBusy(null);
  };
  const scorePage = async () => {
    setBusy('page');
    setPage(await checksApi.page(pageUrl.trim()));
    setBusy(null);
  };
  const pol = adResult?.policy as PolicyResult | undefined;

  return (
    <Card title="Ad and page checks" extra={<span className="small muted">word rules from Google and Meta policy pages · a first pass, not a guarantee</span>} className="checks-card">
      <div className="checks-grid">
        <div className="check-box">
          <h3>Ad text</h3>
          <p className="small muted">The same check runs on every create: "Blocks" stops the ad, the rest is shown to a person.</p>
          <div className="seg" role="group" aria-label="Platform">
            <button className={platform === 'google' ? 'on' : ''} onClick={() => setPlatform('google')}>Google</button>
            <button className={platform === 'meta' ? 'on' : ''} onClick={() => setPlatform('meta')}>Meta</button>
          </div>
          <label>
            <span>{platform === 'google' ? 'Headlines and descriptions, one per line' : 'Ad text'}</span>
            <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="Lisbon events this weekend" spellCheck />
          </label>
          <div className="check-row">
            <label>
              <span>Landing page</span>
              <input value={finalUrl} onChange={(e) => setFinalUrl(e.target.value)} placeholder="https://…" spellCheck={false} />
            </label>
            <label className="narrow">
              <span>Countries</span>
              <input value={countries} onChange={(e) => setCountries(e.target.value)} placeholder="PT, ES" spellCheck={false} />
            </label>
          </div>
          {platform === 'meta' && codes.some((c) => EU.has(c)) && <p className="small muted">EU country: social-issue topics are blocked on Meta.</p>}
          <button className="btn primary" disabled={!text.trim() || busy === 'ad'} onClick={checkAd}>
            {busy === 'ad' ? 'Checking…' : 'Check ad text'}
          </button>
          {adResult && !adResult.ok && <p className="warn-text">{adResult.summary}</p>}
          {pol && (
            <div className="check-result">
              <Pill tone={!pol.ok ? 'danger' : pol.findings.length ? 'warn' : 'ok'}>{!pol.ok ? 'Would be refused' : pol.findings.length ? 'Can be sent, look first' : 'No problems found'}</Pill>
              <Findings list={pol.findings} />
              <p className="small muted">
                {pol.ai?.used
                  ? `Checked by the word rules and the AI check (${pol.ai.model}).`
                  : pol.ai?.reason === 'off' || !pol.ai
                    ? 'Checked by the word rules only. The AI check is off (no TypeSafe key yet).'
                    : `Checked by the word rules only. The AI check failed: ${pol.ai.error ?? pol.ai.reason}`}
              </p>
            </div>
          )}
        </div>

        <div className="check-box">
          <h3>Article page</h3>
          <p className="small muted">Before paying to send people to a page: does it load, is it ours, is there enough original text for the ads on it?</p>
          <label>
            <span>Page address</span>
            <input value={pageUrl} onChange={(e) => setPageUrl(e.target.value)} placeholder="https://oursite.com/article" spellCheck={false} />
          </label>
          <button className="btn primary" disabled={!pageUrl.trim() || busy === 'page'} onClick={scorePage}>
            {busy === 'page' ? 'Opening page…' : 'Score page'}
          </button>
          {page && !page.ok && <p className="warn-text">{page.summary}</p>}
          {page?.ok && page.measures && (
            <div className="check-result">
              <Pill tone={TONE[page.verdict ?? 'ok']}>{page.verdict === 'ok' ? 'OK for paid visitors' : page.verdict === 'warn' ? 'OK, with notes' : 'Not OK for paid visitors'}</Pill>
              <p className="small">
                {page.measures.words} words of article text · {page.measures.adSlots} ad slot{page.measures.adSlots === 1 ? '' : 's'} in the page
                {page.measures.wordsPerAd != null && ` · ${page.measures.wordsPerAd} words per ad`}
                {page.measures.title && <> · “{page.measures.title}”</>}
              </p>
              <Findings list={page.findings ?? []} />
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
