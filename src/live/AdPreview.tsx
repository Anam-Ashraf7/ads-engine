// How an AI-written ad will look to people: a Google search result and a Facebook/Instagram feed post. These are
// close mock-ups for reading the ad in place, not exact copies of either platform: Google and Meta decide the final
// layout, and Google mixes the headlines and descriptions itself.
import { useState } from 'react';
import { imageUrl, type GoogleDraftAd, type MetaDraftAd } from './api';

function hostOf(url?: string) {
  try {
    return new URL(/^https?:\/\//.test(url ?? '') ? String(url) : `https://${url}`).hostname.replace(/^www\./, '');
  } catch {
    return 'oursite.com';
  }
}
const nameOf = (host: string) => {
  const w = host.split('.')[0] ?? host;
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** A search result as Google shows ads. "Show another mix" walks through other headline/description combinations. */
export function GooglePreview({ ad, url, siteName }: { ad: GoogleDraftAd; url?: string; siteName?: string }) {
  const [mix, setMix] = useState(0);
  const host = hostOf(url);
  const name = siteName || nameOf(host);
  const h = ad.headlines;
  const pick = (n: number) => h[(mix * 3 + n) % h.length];
  const headline = [pick(0), pick(1), pick(2)].filter((x, i, a) => a.indexOf(x) === i).join(' | ');
  const d = ad.descriptions;
  const desc = [d[mix % d.length], d[(mix + 1) % d.length]].filter((x, i, a) => a.indexOf(x) === i).join(' ');
  return (
    <div className="preview">
      <div className="preview-head">
        <span>How it can look on Google Search</span>
        <button className="btn sm" onClick={() => setMix(mix + 1)}>
          Show another mix
        </button>
      </div>
      <div className="gp-screen">
        <div className="gp-search">{[ad.path1, ad.path2].filter(Boolean).join(' ').replace(/-/g, ' ') || name.toLowerCase()}</div>
        <div className="gp-ad">
          <div className="gp-sponsored">Sponsored</div>
          <div className="gp-site">
            <span className="gp-icon">{name.charAt(0)}</span>
            <span>
              <span className="gp-name">{name}</span>
              <span className="gp-url">
                {host}
                {ad.path1 ? ` › ${ad.path1}` : ''}
                {ad.path2 ? ` › ${ad.path2}` : ''}
              </span>
            </span>
          </div>
          <div className="gp-title">{headline}</div>
          <div className="gp-desc">{desc}</div>
        </div>
        <div className="gp-result" aria-hidden>
          <span />
          <span />
          <span />
        </div>
      </div>
      <p className="small muted">Mix {(mix % Math.max(1, Math.ceil(h.length / 3))) + 1}: Google picks which headlines and descriptions to show and learns which mix works best.</p>
    </div>
  );
}

/** A feed post as Facebook and Instagram show link ads. The picture is the one chosen in the image maker, or a placeholder. */
export function MetaPreview({ ad, url, siteName, n, image }: { ad: MetaDraftAd; url?: string; siteName?: string; n: number; image?: string | null }) {
  const host = hostOf(url);
  const name = siteName || nameOf(host);
  return (
    <div className="preview">
      <div className="preview-head">
        <span>Version {n} · Facebook / Instagram feed</span>
      </div>
      <div className="mp-post">
        <div className="mp-top">
          <span className="gp-icon">{name.charAt(0)}</span>
          <span>
            <span className="gp-name">{name}</span>
            <span className="mp-sponsored">Sponsored</span>
          </span>
        </div>
        <div className="mp-text">{ad.primaryText}</div>
        {image ? (
          <img className="mp-photo" src={imageUrl(image)} alt="The chosen ad image" />
        ) : (
          <div className="mp-image">
            <span>{name}</span>
            <small>Picture: make images below, then choose one with “Use”</small>
          </div>
        )}
        <div className="mp-link">
          <span>
            <span className="mp-host">{host.toUpperCase()}</span>
            <span className="mp-headline">{ad.headline}</span>
            <span className="mp-desc">{ad.description}</span>
          </span>
          <span className="mp-btn">Learn more</span>
        </div>
      </div>
    </div>
  );
}
