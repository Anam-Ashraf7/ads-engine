// Step 1 of "Generate ads": the site's voice card, said in plain words, and the switch that decides whether ads use it.
// Also VoiceProof: the line under every result that shows, measured by code, whether the voice was really used.
import { useState } from 'react';
import { Pill } from '../ui';
import { useApp } from '../state';
import { voiceApi, type VoiceCard, type VoiceUse } from './api';

const dayOf = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const pathOf = (u: string) => {
  try {
    const p = new URL(u);
    return p.pathname === '/' ? `${p.hostname} (home page)` : p.pathname;
  } catch {
    return u;
  }
};

/** What the card says, one plain row per thing it learned. */
function Learned({ card }: { card: VoiceCard }) {
  const words = [...card.hobby_words, ...card.local_words];
  const never = [...card.never_does, ...card.banned.map((w) => `the word “${w}”`)];
  return (
    <dl className="voice-learned">
      <dt>Who is talking</dt>
      <dd>{card.pov}</dd>
      <dt>Sentence length</dt>
      <dd>
        About <span className="num">{card.sentence.avg}</span> words, rarely over <span className="num">{card.sentence.max}</span>
        <span className="muted"> · counted by code, not guessed</span>
      </dd>
      <dt>Humour</dt>
      <dd>
        {card.humour.kind === 'none' ? 'None, so the ads make no jokes' : card.humour.kind}
        {card.humour.evidence[0] && <span className="muted"> · e.g. “{card.humour.evidence[0]}”</span>}
      </dd>
      {card.examples_on.length > 0 && (
        <>
          <dt>Real lines from the site</dt>
          <dd>
            <ul className="voice-quotes">
              {card.examples_on.map((e) => (
                <li key={e}>“{e}”</li>
              ))}
            </ul>
          </dd>
        </>
      )}
      {(words.length > 0 || card.signature_phrases.length > 0) && (
        <>
          <dt>Its own words</dt>
          <dd className="voice-chips">
            {card.signature_phrases.map((p) => (
              <span key={p} className="tag">{p}</span>
            ))}
            {words.map((w) => (
              <span key={w} className="tag">{w}</span>
            ))}
          </dd>
        </>
      )}
      {(never.length > 0 || card.examples_off.length > 0) && (
        <>
          <dt>Ads will never use</dt>
          <dd>
            {never.join(', ')}
            {card.examples_off.length > 0 && <span className="muted">{never.length ? '; ' : ''}lines like “{card.examples_off[0]}”</span>}
          </dd>
        </>
      )}
      <dt>Its photos</dt>
      <dd>{card.visual.known ? `${card.visual.subjects.join(', ')}; people: ${card.visual.people || 'not clear'}` : <span className="muted">Not known yet (too few photo captions)</span>}</dd>
      {card.owner_notes && (
        <>
          <dt>Your notes</dt>
          <dd>{card.owner_notes}</dd>
        </>
      )}
      <dt>Read from</dt>
      <dd className="muted">
        {card.pages.map(pathOf).join(', ')} · {dayOf(card.builtAt)}
      </dd>
    </dl>
  );
}

export function VoiceStep({ url, card, onCard, use, onUse, open, onOpen }: { url: string; card: VoiceCard | null | undefined; onCard: (c: VoiceCard) => void; use: boolean; onUse: (v: boolean) => void; open: boolean; onOpen: (v: boolean) => void }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState<'build' | 'confirm' | null>(null);
  const [note, setNote] = useState('');
  const build = async () => {
    setBusy('build');
    const r = await voiceApi.build(url);
    setBusy(null);
    if (r.card) {
      onCard(r.card);
      onUse(true);
      onOpen(true);
    }
    toast(r.summary);
  };
  const confirm = async () => {
    setBusy('confirm');
    const r = await voiceApi.confirm({ url, notes: note });
    setBusy(null);
    if (r.card) {
      onCard(r.card);
      onOpen(false);
    }
    toast(r.summary);
  };
  const loading = card === undefined;
  return (
    <>
      <div className="step-head">
        <h3 id="step-voice">Site voice</h3>
        {loading ? <span className="small muted">Checking…</span> : card ? <Pill tone={card.confirmed ? 'ok' : 'warn'}>{card.confirmed ? 'Confirmed' : 'Not confirmed yet'}</Pill> : <Pill>None yet</Pill>}
        <label className={`voice-use${card ? '' : ' off'}`} title={card ? undefined : 'Read the site first'}>
          <input type="checkbox" checked={!!card && use} disabled={!card} onChange={(e) => onUse(e.target.checked)} />
          Use it in the ads
        </label>
      </div>
      <div className="step-body">
        {!loading && !card && (
          <>
            <p className="step-lead">
              We read a few of the site's own pages and write down how it talks: who speaks, how long its sentences are, the words it uses. Ads then sound like the site, not like an AI. You can skip this.
            </p>
            <div className="gen-actions">
              <button className="btn primary" disabled={!!busy} onClick={build}>
                {busy === 'build' ? 'Reading the site…' : 'Read the site'}
              </button>
              <span className="small muted">One AI call, about $0.01. Kept for next time.</span>
            </div>
          </>
        )}
        {card && (
          <>
            {card.source === 'sample' && <p className="warn-text">Built from our made-up sample pages, so this is an AI-written voice. It shows how the step works; test quality on a real site.</p>}
            {card.confirmed && !open ? (
              <p className="step-lead">
                {card.pov}, sentences of about {card.sentence.avg} words{card.examples_on[0] ? <>, sounds like “{card.examples_on[0]}”</> : null}.{' '}
                <button className="link-btn" onClick={() => onOpen(true)}>Show everything it learned</button>
              </p>
            ) : (
              <>
                <Learned card={card} />
                {card.warnings.filter((w) => !/sample text/.test(w)).length > 0 && (
                  <ul className="voice-warn warn-text">
                    {card.warnings.filter((w) => !/sample text/.test(w)).map((w) => (
                      <li key={w}>{w[0].toUpperCase() + w.slice(1)}.</li>
                    ))}
                  </ul>
                )}
                <p className="small muted voice-how">
                  When “Use it in the ads” is on, these notes go into every text and image ad request (about 400 more words, under $0.001 a request). The banned words are also checked after writing. Each result below says what was used.
                </p>
                {!card.confirmed && (
                  <label className="voice-note">
                    <span>{card.questions.length ? card.questions.join(' ') : 'Anything wrong or missing?'} <span className="muted">(optional)</span></span>
                    <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={600} placeholder="e.g. We write as “we”, never “I”." />
                  </label>
                )}
                <div className="gen-actions">
                  {!card.confirmed && (
                    <button className="btn primary" disabled={!!busy} onClick={confirm}>
                      {busy === 'confirm' ? 'Saving…' : 'Yes, this sounds like the site'}
                    </button>
                  )}
                  <button className="btn" disabled={!!busy} onClick={build}>
                    {busy === 'build' ? 'Reading the site…' : 'Read the site again'}
                  </button>
                  {card.confirmed && (
                    <button className="btn ghost" onClick={() => onOpen(false)}>
                      Hide
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** Under each result: was the voice used, and what in these ads shows it. Measured by code on the ads' own words. */
export function VoiceProof({ v, asked }: { v: VoiceUse | null | undefined; asked: boolean }) {
  if (v === undefined) return null;
  if (!v)
    return (
      <div className="voice-proof">
        <Pill>Site voice not used</Pill>
        <span className="small muted">{asked ? 'This site has no voice card, so the ads were written in a plain voice.' : 'Switched off in step 1.'}</span>
      </div>
    );
  const found = [...v.phrases, ...v.words];
  return (
    <div className="voice-proof">
      <Pill tone="info">{v.confirmed ? 'Written in the site voice' : 'Written in the site voice (not confirmed)'}</Pill>
      <span className="small">
        {found.length ? (
          <>
            Uses the site's own words: <b>{found.join(', ')}</b>.
          </>
        ) : (
          <span className="muted">None of the site's own words made it in; the voice shows only in tone.</span>
        )}{' '}
        Sentences about <span className="num">{v.sentenceAvg}</span> words (site: <span className="num">{v.siteSentenceAvg ?? '?'}</span>).{' '}
        {v.banned.length ? <span className="danger-text">Banned word found: {v.banned.join(', ')}.</span> : 'No banned words.'}
      </span>
    </div>
  );
}
