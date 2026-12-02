// Policy check for ad TEXT, before anything is sent to Google or Meta. Pure functions, no network, no AI.
// Each finding names the rule, the platform it comes from, the words that triggered it and the page it is based on.
//
// Three levels:
//   block  — the server refuses to send the ad. Used only where the platform's own rule is clear-cut.
//   review — a person must look before the ad is switched on (the ad is still created paused).
//   warn   — shown, nothing stops.
// Word matching catches obvious cases only; it can't judge tone or images. An AI check with the policy text and a
// person's review are the next layers (spec, section 4, part 6). OPEN QUESTIONS Q-P1…Q-P4 in the spec.
import { BIG_CLAIMS, CLICKBAIT, fold, hits, NEGATIVE_EVENTS, PERSONAL_ATTRIBUTES, SOCIAL_ISSUES } from './policy-words.mjs';

export const SOURCES = {
  misrepresentation: 'https://support.google.com/adspolicy/answer/6020955',
  editorial: 'https://support.google.com/adspolicy/answer/6021546',
  destination: 'https://support.google.com/adspolicy/answer/6368661',
  personalAttributes: 'https://transparency.meta.com/policies/ad-standards/objectionable-content/privacy-violations-personal-attributes/',
  siep: 'https://transparency.meta.com/policies/ad-standards/SIEP-advertising/SIEP/',
  metaStandards: 'https://transparency.meta.com/policies/ad-standards/',
};
export const EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);
const LEVEL = { block: 3, review: 2, warn: 1 };
// Common acronyms that are fine in capitals (Google: capitals used "not for their intended purpose" are the problem).
const ACRONYMS = new Set(['USA', 'UK', 'EU', 'NYC', 'FAQ', 'NBA', 'NFL', 'UEFA', 'FIFA', 'DIY', 'BBQ', 'LGBT', 'COVID', 'NOW', 'FREE']);
// Openers that turn an attribute into a claim about the reader ("Are you …?", "Meet other …"): Meta's own banned examples.
const ASKS = {
  en: ['are you', 'do you have', 'do you suffer', 'meet other', 'struggling with your', 'your ballot'],
  pt: ['es ', 'voce e ', 'voce tem', 'sofre de', 'sofres de', 'tens ', 'conheca outros', 'conhece outros'],
  es: ['eres ', 'usted es', 'tienes ', 'sufres', 'conoce a otros', 'conoce otros'],
  it: ['sei ', 'hai ', 'soffri', 'conosci altri'],
};
const ASKS_TRIMMED = Object.fromEntries(Object.entries(ASKS).map(([l, list]) => [l, list.map((a) => a.trim())]));

/**
 * @param {{headlines?: string[], descriptions?: string[], primaryText?: string, headline?: string, description?: string,
 *          paths?: string[], finalUrl?: string, displayDomain?: string}} ad
 * @param {{platform: 'google'|'meta', countries?: string[], ourDomains?: string[]}} ctx
 * @returns {{ok: boolean, level: 'block'|'review'|'warn'|null, findings: {rule, level, platform, message, words?, source}[]}}
 */
export function checkAdPolicy(ad, ctx) {
  const platform = ctx?.platform === 'meta' ? 'meta' : 'google';
  const parts = [...(ad.headlines ?? []), ad.headline, ...(ad.descriptions ?? []), ad.primaryText, ad.description, ...(ad.paths ?? [])].map((s) => String(s ?? '').trim()).filter(Boolean);
  const all = parts.join('\n');
  const findings = [];
  const add = (rule, level, message, source, words) => findings.push({ rule, level, platform: source.includes('meta.com') ? 'meta' : 'google', message, source, ...(words?.length ? { words } : {}) });
  const eu = (ctx?.countries ?? []).filter((c) => EU.has(String(c).toUpperCase()));

  // 1. Negative life events (Google, both platforms in practice: Meta bans "shocking, sensational" content too).
  const neg = hits(all, NEGATIVE_EVENTS);
  if (neg.length) add('negative-life-events', 'block', 'Mentions death, accidents, illness, arrests or bankruptcy. Google does not allow these to pull people in, and can suspend the account without warning. Rewrite the ad around something else on the page.', SOURCES.misrepresentation, neg);

  // 2. Clickbait and sensational phrasing.
  const bait = hits(all, CLICKBAIT);
  if (bait.length) add('clickbait', 'review', 'Reads like clickbait or sensational text. Both platforms reject this; a person should reword it.', platform === 'meta' ? SOURCES.metaStandards : SOURCES.misrepresentation, bait);

  // 3. Big claims.
  const claims = hits(all, BIG_CLAIMS);
  if (claims.length) add('unreliable-claims', 'review', 'Makes a strong promise. Google disapproves improbable results presented as likely; check it is literally true.', SOURCES.misrepresentation, claims);

  // 4. Social issues and politics (Meta: not allowed in the EU, authorization elsewhere).
  const social = hits(all, SOCIAL_ISSUES);
  // A vote in a clearly named contest ("pastry awards", "concurso") is not an election: a person looks instead of a block.
  // "Vote" with no contest word stays a political topic, because it could be a candidate's ad.
  const CONTEST = /\b(contest|competition|awards?|concurso|premios?|concorso|premi)\b/;
  const VOTE_ONLY = new Set(['vote', 'voting', 'voto', 'votar', 'votare']);
  if (social.length && social.every((w) => VOTE_ONLY.has(w)) && CONTEST.test(fold(all))) add('social-issue', 'review', `Uses ${social.join(', ')}. Fine for a contest or poll; if it is about an election or a political question, Meta does not allow it in the EU and Google has election-ads rules.`, platform === 'meta' ? SOURCES.siep : SOURCES.misrepresentation, social);
  else if (social.length) {
    if (platform === 'meta' && eu.length) add('social-issue-eu', 'block', `Looks like a social-issue or political topic. Meta does not allow these ads in the EU (${eu.join(', ')}).`, SOURCES.siep, social);
    else if (platform === 'meta') add('social-issue', 'review', 'Looks like a social-issue or political topic. Meta needs advertiser authorization and a "Paid for by" disclaimer for these.', SOURCES.siep, social);
    else add('social-issue', 'review', 'Looks like a political or social-issue topic. Check Google\'s election-ads rules for the target countries.', SOURCES.misrepresentation, social);
  }

  // 5. Personal attributes (Meta): "Are you …?", "Do you have …?", "Meet other …" + a sensitive attribute in one sentence.
  for (const sentence of all.split(/[\n.!?]+/)) {
    // Openers match as whole words (same rule as the word lists), so "es" never matches inside "prices".
    const asks = hits(sentence, ASKS_TRIMMED);
    const attrs = asks.length ? hits(sentence, PERSONAL_ATTRIBUTES) : [];
    if (attrs.length) {
      add('personal-attributes', platform === 'meta' ? 'block' : 'review', `"${sentence.trim()}" asserts or asks about a personal attribute (${attrs.join(', ')}). Meta bans this, for example "Are you Christian?" or "Do you have diabetes?". Speak about the topic, not about the reader.`, SOURCES.personalAttributes, attrs);
      break;
    }
  }

  // 6. Editorial (Google; Meta rejects the same patterns as low quality).
  for (const p of parts) {
    const caps = (p.match(/\b[A-ZÀ-Þ]{4,}\b/g) ?? []).filter((w) => !ACRONYMS.has(w));
    const letters = p.replace(/[^A-Za-zÀ-ÿ]/g, '');
    const upper = letters.replace(/[^A-ZÀ-Þ]/g, '').length;
    if (letters.length >= 8 && upper / letters.length > 0.6) add('capitals', 'review', `"${p}" is mostly capitals. Google disallows capitals used for emphasis.`, SOURCES.editorial);
    else if (caps.length) add('capitals', 'warn', `"${p}" has words in capitals (${caps.join(', ')}). Fine only for names and acronyms.`, SOURCES.editorial, caps);
    if (/([!?.,])\1|[!?][!?]/.test(p)) add('punctuation', 'review', `"${p}" repeats punctuation. Google disallows gimmicky punctuation.`, SOURCES.editorial);
    if (/ {2,}|\b(?:\w ){3,}\w\b/.test(p)) add('spacing', 'review', `"${p}" has extra or gimmicky spacing.`, SOURCES.editorial);
    if (/[☀-➿\u{1F300}-\u{1FAFF}★☆✓✔➤►▶$€£]{2,}/u.test(p)) add('symbols', 'review', `"${p}" uses symbols or emoji for attention.`, SOURCES.editorial);
    const noDates = p.replace(/\b\d{1,4}[./-]\d{1,2}[./-]\d{1,4}\b/g, ' '); // event dates are not phone numbers
    if (platform === 'google' && /(\+?\d[\d\s().-]{7,}\d)/.test(noDates) && (noDates.match(/\d/g) ?? []).length >= 8) add('phone-number', 'block', `"${p}" contains a phone number. Google does not allow phone numbers in ad text; use a call asset instead.`, SOURCES.editorial);
  }
  // Repetition: the same word 3+ times inside ONE line ("Buy Buy Buy"). Google shows headlines in mixes, so a place
  // name across several separate headlines is normal and not flagged.
  const repeated = [...new Set(parts.flatMap((p) => {
    const counts = {};
    for (const w of fold(p).match(/[a-z]{3,}/g) ?? []) counts[w] = (counts[w] ?? 0) + 1;
    return Object.entries(counts).filter(([, n]) => n >= 3).map(([w]) => w);
  }))];
  if (repeated.length) add('repetition', 'warn', `Repeats ${repeated.join(', ')}. Google disallows unnecessary repetition.`, SOURCES.editorial, repeated);

  // 7. Misleading design text: fake system messages.
  const fake = /\b(your (computer|phone|device) (is|has)|virus detected|you have \d+ new (message|notification)|system (alert|warning)|click (here|below) to (claim|continue))/i.exec(all);
  if (fake) add('misleading-design', 'block', `"${fake[0]}" imitates a system message or fake button. Google bans this.`, SOURCES.misrepresentation, [fake[0]]);

  // 8. Destination: https, and on one of our domains.
  if (ad.finalUrl) {
    let u = null;
    try {
      u = new URL(ad.finalUrl);
    } catch {
      add('url', 'block', 'The landing page address is not a valid URL.', SOURCES.destination);
    }
    if (u) {
      if (u.protocol !== 'https:') add('url', 'block', 'The landing page must use https.', SOURCES.destination);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      const ours = ctx?.ourDomains ?? [];
      if (ours.length && !ours.some((d) => host === d.replace(/^www\./, '') || host.endsWith('.' + d.replace(/^www\./, '')))) add('not-our-site', 'review', `${u.hostname} is not one of our sites. We should only send paid visitors to our own pages.`, SOURCES.destination, [u.hostname]);
      if (ad.displayDomain && !host.endsWith(String(ad.displayDomain).toLowerCase().replace(/^www\./, ''))) add('display-mismatch', 'block', `The ad shows ${ad.displayDomain} but links to ${u.hostname}. Google requires them to match.`, SOURCES.destination);
    }
  }

  const worst = findings.reduce((m, f) => (LEVEL[f.level] > (LEVEL[m] ?? 0) ? f.level : m), null);
  return { ok: worst !== 'block', level: worst, findings: findings.sort((a, b) => LEVEL[b.level] - LEVEL[a.level]) };
}

/** One line for a refusal message: the blocking findings only. */
export const blockSummary = (r) =>
  r.findings
    .filter((f) => f.level === 'block')
    .map((f) => f.message)
    .join(' ');
