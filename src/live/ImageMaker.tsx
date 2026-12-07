// "Make 4 ads" in the Generate ads window (Meta). The server's creative director plans 4 different concepts for the
// article (each a different format: story photo, list cover, notes screenshot, sign in the scene...), checks their
// words before paying for pictures, makes one image per concept and a strict judge checks each one.
// Failed images are made again once. "Use" puts the image in the preview and in Meta's "New campaign" form.
import { useState } from 'react';
import { Pill } from '../ui';
import { useApp } from '../state';
import { imagesApi, imageUrl, offerMetaDraft, type MadeImage, type MakeImagesResult, type MetaDraftAd } from './api';
import { VoiceProof } from './SiteVoice';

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

export function ImageMaker({ title, url, context, language, ad, onUse, useVoice, hasVoice }: { title: string; url: string; context: string; language: string; ad?: MetaDraftAd; onUse: (id: string) => void; useVoice: boolean; hasVoice: boolean }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<MakeImagesResult | null>(null);
  const [asked, setAsked] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);

  const make = async () => {
    setBusy(true);
    setR(null);
    setAsked(useVoice);
    const out = await imagesApi.make({ title, text: '', url, context, language, headline: ad?.headline, useVoice });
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
      {!r && !busy && <p className="step-lead">The AI finds 12–15 ideas in the article (who it's for, why they'd care), keeps the 4 most different, picks a photo and a scene for each, checks the words against the article, then makes one picture each.</p>}
      <div className="gen-actions">
        <button className={r ? 'btn' : 'btn primary'} disabled={busy} onClick={make}>
          {busy ? 'Making ads…' : r ? 'Make 4 new image ads' : 'Make 4 image ads'}
        </button>
        <span className="small muted">{useVoice && hasVoice ? 'With the site voice' : 'Without the site voice'} · about $0.20–0.45 · the AI spending cap applies</span>
      </div>
      {busy && (
        <div className="gen-busy">
          <span className="spinner" aria-hidden /> Finding ideas, choosing shapes and scenes, checking the words against the article, then making one image each. About a minute…
        </div>
      )}
      {r && !r.ok && <p className="warn-text">{r.summary}</p>}
      {r?.sample && <p className="warn-text small">Made from a made-up sample article (“{r.sample.title}”). Some facts in it are invented for testing: don't run these ads.</p>}
      {r?.kind === 'site' && <p className="small muted">No article was read, so these sell the site itself. Ads for one real article usually do better.</p>}
      {r?.plan?.timingProblem && <p className="warn-text small">Timing: {r.plan.timingProblem}</p>}
      {r?.ok && <VoiceProof v={r.voice} asked={asked} />}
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
    </div>
  );
}
