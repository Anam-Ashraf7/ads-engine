// "Make 4 ads" in the Generate ads window (Meta). The server's creative director plans 4 different concepts for the
// article (each a different format: story photo, list cover, notes screenshot, sign in the scene...), checks their
// words before paying for pictures, makes one image per concept and a strict judge checks each one.
// Failed images are made again once. "Use" puts the image in the preview and in Meta's "New campaign" form.
import { useEffect, useState } from 'react';
import { Pill } from '../ui';
import { useApp } from '../state';
import { imagesApi, imageUrl, offerMetaDraft, voiceApi, type MadeImage, type MakeImagesResult, type MetaDraftAd, type VoiceCard } from './api';

/** The site's voice card: how it writes, quoted from its own pages. The owner checks it and says yes. */
function VoicePanel({ url }: { url: string }) {
  const { toast } = useApp();
  const [card, setCard] = useState<VoiceCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!url) return;
    voiceApi
      .get(url)
      .then((r) => {
        setCard(r.card ?? null);
        setOpen(!r.card || !r.card.confirmed);
      })
      .catch(() => setCard(null));
  }, [url]);
  if (!url) return null;
  const build = async () => {
    setBusy(true);
    const r = await voiceApi.build(url);
    setBusy(false);
    if (r.card) {
      setCard(r.card);
      setOpen(true);
    }
    toast(r.summary);
  };
  const confirm = async () => {
    setBusy(true);
    const r = await voiceApi.confirm({ url, notes: note });
    setBusy(false);
    if (r.card) setCard(r.card);
    toast(r.summary);
  };
  return (
    <details className="gen-facts voice-card" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        Site voice {card ? <Pill tone={card.confirmed ? 'ok' : 'warn'}>{card.confirmed ? 'Confirmed' : 'Not confirmed'}</Pill> : <span className="small muted">· none yet</span>}
      </summary>
      {!card && <p className="small muted">Read the site's own pages once and describe how it writes, with real sentences from the site, so ads sound like you and not like an AI. About $0.01.</p>}
      {card && (
        <div className="small">
          {card.source === 'sample' && <p className="warn-text">Built from made-up sample text, so this is an AI-written voice. Test with a real site.</p>}
          <p>
            <b>Speaks as</b> {card.pov} · sentences about {card.sentence.avg} words · <b>humour:</b> {card.humour.kind}
          </p>
          {card.examples_on.length > 0 && (
            <>
              <b>Sounds like this (from your pages)</b>
              <ul>{card.examples_on.map((e) => <li key={e}>“{e}”</li>)}</ul>
            </>
          )}
          {card.examples_off.length > 0 && (
            <>
              <b>Not like this</b>
              <ul className="muted">{card.examples_off.map((e) => <li key={e}>“{e}”</li>)}</ul>
            </>
          )}
          {card.signature_phrases.length > 0 && <p><b>Your phrases:</b> {card.signature_phrases.join(' · ')}</p>}
          {[...card.hobby_words, ...card.local_words].length > 0 && <p><b>Your words:</b> {[...card.hobby_words, ...card.local_words].join(', ')}</p>}
          <p><b>Photos:</b> {card.visual.known ? `${card.visual.subjects.join(', ')}; people: ${card.visual.people || 'not clear'}` : 'not known yet'}</p>
          {card.warnings.length > 0 && <ul className="warn-text">{card.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          {card.questions.length > 0 && (
            <>
              <b>Questions for you</b>
              <ul>{card.questions.map((q) => <li key={q}>{q}</li>)}</ul>
            </>
          )}
          {!card.confirmed && (
            <label className="block">
              Your answers or corrections (optional)
              <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={600} />
            </label>
          )}
        </div>
      )}
      <div className="gen-actions">
        <button className="btn sm" disabled={busy} onClick={build}>{busy ? 'Working…' : card ? 'Read the site again' : 'Build the voice card'}</button>
        {card && !card.confirmed && <button className="btn sm primary" disabled={busy} onClick={confirm}>Sounds like us</button>}
      </div>
    </details>
  );
}

async function asDraftImage(id: string) {
  const r = await fetch(imageUrl(id));
  const blob = await r.blob();
  const data = await new Promise<string>((ok, bad) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result).replace(/^data:[^,]*,/, ''));
    fr.onerror = () => bad(new Error('read failed'));
    fr.readAsDataURL(blob);
  });
  return { type: 'image/jpeg', data, name: `ad-${id.slice(0, 8)}.jpg`, size: blob.size };
}

function ImageCard({ img, chosen, onUse }: { img: MadeImage; chosen: boolean; onUse: () => void }) {
  return (
    <div className={`img-card${chosen ? ' chosen' : ''}`}>
      {img.id ? (
        <a href={imageUrl(img.id)} target="_blank" rel="noreferrer" className="img-frame r4x5" title="Open full size">
          <img src={imageUrl(img.id)} alt={`${img.formatName}: ${img.words.join(' / ')}`} loading="lazy" />
        </a>
      ) : (
        <div className="img-frame r4x5 img-none">No image</div>
      )}
      <div className="img-meta">
        {img.pass !== null && <Pill tone={img.pass ? 'ok' : 'danger'}>{img.pass ? 'Passed the judge' : 'Failed the judge'}</Pill>}
        {img.pass === null && img.textOk === false && <Pill tone="danger">Wrong words</Pill>}
        {img.pass === null && img.textOk === null && img.why.length > 0 && <Pill tone="warn">Words not checked</Pill>}
        {img.pass === null && img.textOk === true && img.words.length > 0 && <Pill tone="ok">Words checked</Pill>}
        <span className="small muted">
          {img.formatName} · {img.angle}
          {img.attempt > 1 ? ' · second try' : ''}
        </span>
      </div>
      {img.critique && <p className="small img-critique">“{img.critique}”</p>}
      {(img.pass === false || (img.pass === null && img.textOk !== true)) && img.why.length > 0 && (
        <ul className="img-why small">
          {img.why.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {img.textSeen.length > 0 && (
        <details className="small">
          <summary>Words read in the image</summary>
          <ul className="img-why">
            {img.textSeen.map((t, i) => (
              <li key={i}>“{t}”</li>
            ))}
          </ul>
        </details>
      )}
      {img.id && (
        <button className={`btn sm${img.pass !== false && img.textOk !== false ? ' primary' : ''}`} onClick={onUse}>
          {chosen ? 'In use' : 'Use'}
        </button>
      )}
    </div>
  );
}

export function ImageMaker({ title, url, context, language, ad, onUse }: { title: string; url: string; context: string; language: string; ad?: MetaDraftAd; onUse: (id: string) => void }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<MakeImagesResult | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);

  const make = async () => {
    setBusy(true);
    setR(null);
    const out = await imagesApi.make({ title, text: '', url, context, language, headline: ad?.headline });
    setR(out);
    setBusy(false);
  };
  const use = async (img: MadeImage) => {
    if (!img.id) return;
    setChosen(img.id);
    onUse(img.id);
    if (!ad) return;
    try {
      offerMetaDraft({ link: url, primaryText: ad.primaryText, headline: ad.headline, description: ad.description, image: await asDraftImage(img.id) });
      toast("Image and text saved for Meta's “New campaign” form (Campaigns → Meta).");
    } catch {
      toast('The image could not be prepared for the form. Open it full size and save it instead.');
    }
  };
  const images = r?.images ?? [];
  const passed = images.filter((i) => i.pass).length;
  return (
    <div className="img-maker">
      <div className="img-maker-head">
        <h3>Ads for this article</h3>
        <span className="small muted">4 different ideas · ideas first, then the shape</span>
      </div>
      <VoicePanel url={url} />
      {!r && !busy && <p className="small muted">The AI first finds 12–15 different ideas in this article (who it's for, why they'd care), keeps the 4 most different, then picks a shape and a scene for each, checks the words, and makes one image each. Words come from the article only, in the site's voice if it has a voice card.</p>}
      {busy && (
        <div className="gen-busy">
          <span className="spinner" aria-hidden /> Finding ideas, choosing shapes and scenes, checking the words against the article, then making one image each. About a minute…
        </div>
      )}
      {r && !r.ok && <p className="warn-text">{r.summary}</p>}
      {r?.sample && <p className="warn-text small">Made from a made-up sample article (“{r.sample.title}”). Some facts in it are invented for testing: don't run these ads.</p>}
      {r?.kind === 'site' && <p className="small muted">No article was read, so these sell the site itself. Ads for one real article usually do better.</p>}
      {r?.plan?.timingProblem && <p className="warn-text small">Timing: {r.plan.timingProblem}</p>}
      {images.length > 0 && (
        <>
          <div className="writer-status">
            {r?.judged ? (
              <Pill tone={passed === images.length ? 'ok' : passed ? 'warn' : 'danger'}>{`${passed} of ${images.length} passed`}</Pill>
            ) : (
              <Pill tone="ok">{`${images.filter((i) => i.id).length} ads made`}</Pill>
            )}
            <span className="small muted">
              {r?.fromPhoto ? 'Made from the article photo' : 'AI-drawn pictures'} · cost ${(r?.usd ?? 0).toFixed(4)}
            </span>
          </div>
          <div className="img-grid">
            {images.map((img, i) => (
              <ImageCard key={img.id ?? i} img={img} chosen={!!img.id && img.id === chosen} onUse={() => use(img)} />
            ))}
          </div>
        </>
      )}
      {r?.plan && (
        <details className="gen-facts">
          <summary>The concepts, and what was dropped</summary>
          <ul>
            {r.plan.concepts.map((c, i) => (
              <li key={i}>
                <b>{c.format === 'open' ? `${c.shape_name} (invented)` : c.format}</b>
                {c.layers ? ` for ${c.layers.reader}, ${c.layers.slot} slot${c.layers.world ? `, scene: ${c.layers.world}` : ''}` : ` (${c.angle})`}: {[c.headline, ...c.lines].filter(Boolean).join(' · ') || '(no words on the image)'} <span className="muted">· {c.why}</span>
                {c.layers?.factQuote && <div className="muted">From the article: “{c.layers.factQuote}”</div>}
              </li>
            ))}
            {(r.dropped ?? []).map((d, i) => (
              <li key={`d${i}`} className="muted">
                Dropped before any picture: {d.format}: {d.words.join(' · ')} ({d.why.join('; ')})
              </li>
            ))}
            <li><b>Facts used:</b> {r.plan.factsUsed.join(' · ')}</li>
            <li><b>Models:</b> {r.model} makes the images{r.judged ? `, ${r.judgeModel} judges them (${r.judgeVersion})` : '; no judge (switched off)'}</li>
          </ul>
        </details>
      )}
      <div className="gen-actions">
        <button className="btn" disabled={busy} onClick={make}>
          {busy ? 'Making ads…' : r ? 'Make 4 new ads' : 'Make 4 ads'}
        </button>
        <span className="small muted">About $0.20–0.45 a click; the AI spending cap applies.</span>
      </div>
    </div>
  );
}
