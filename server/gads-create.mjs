// Creating your own Google Ads Search campaigns and ads. Pure functions: checks what you typed against Google's
// limits, then builds the operations gads-server.mjs sends in ONE mutate call. A single call is all-or-nothing, so a
// refused keyword never leaves half a campaign behind.
//
// Limits, from Google's own pages:
// - Responsive search ad: 3–15 headlines, up to 30 characters each; 2–4 descriptions, up to 90 each; the two display
//   paths, up to 15 each. https://support.google.com/google-ads/answer/7684791
// - At most 3 enabled responsive search ads per ad group. https://support.google.com/google-ads/answer/6372658
// - Countries are campaign criteria pointing at geoTargetConstants/{Criteria ID}; IDs from Google's geo-target file.
//   https://developers.google.com/google-ads/api/docs/targeting/location-targeting
//   https://developers.google.com/google-ads/api/data/geotargets (geotargets-2026-10-06.csv)
// - Language IDs: https://developers.google.com/google-ads/api/data/codes-formats#languages
// Keyword length and word limits are not on those pages, so Google's own reply is the check for those.

export const COUNTRIES = { US: 2840, GB: 2826, IE: 2372, CA: 2124, AU: 2036, PT: 2620, ES: 2724, IT: 2380 };
export const LANGUAGES = { en: 1000, pt: 1014, es: 1003, it: 1004 };
export const EU = new Set(['IE', 'PT', 'ES', 'IT']);
export const MATCH_TYPES = ['BROAD', 'PHRASE', 'EXACT'];
export const LIMITS = { headlines: [3, 15], headlineChars: 30, descriptions: [2, 4], descriptionChars: 90, pathChars: 15, keywords: [1, 200], nameChars: 100, rsaPerAdGroup: 3 };

const micros = (n) => String(Math.round(n * 1_000_000));
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// Korean, Japanese and Chinese characters count as two (same Google page).
const wide = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
export const charCount = (s) => [...s].reduce((n, c) => n + (wide.test(c) ? 2 : 1), 0);

function texts(list, label, [min, max], maxChars, errors) {
  const out = (Array.isArray(list) ? list : []).map(clean).filter(Boolean);
  if (out.length < min || out.length > max) errors.push(`${label}: ${min} to ${max} needed, you gave ${out.length}.`);
  out.forEach((t, i) => {
    if (charCount(t) > maxChars) errors.push(`${label} ${i + 1} is ${charCount(t)} characters; Google allows ${maxChars}: "${t}"`);
  });
  const seen = new Set();
  for (const t of out) {
    if (seen.has(t.toLowerCase())) errors.push(`${label}: "${t}" is there twice.`);
    seen.add(t.toLowerCase());
  }
  return out;
}

function finalUrlOf(raw, errors) {
  let u;
  try {
    u = new URL(clean(raw));
  } catch {
    errors.push('Landing page: give a full address starting with https://');
    return null;
  }
  if (u.protocol !== 'https:') errors.push('Landing page: use an https:// address.');
  if (/(^|\.)example\.(com|org|net)$/.test(u.hostname)) errors.push('Landing page: example.com is a placeholder; use the real page.');
  return u.href;
}

function pathOf(raw, n, errors) {
  const p = clean(raw).replace(/^\/+|\/+$/g, '');
  if (!p) return undefined;
  if (p.includes('/') || p.includes(' ')) errors.push(`Display path ${n}: one word or-hyphenated-words, no spaces or slashes.`);
  if (charCount(p) > LIMITS.pathChars) errors.push(`Display path ${n} is ${charCount(p)} characters; Google allows ${LIMITS.pathChars}.`);
  return p;
}

/** The ad part, shared by a new campaign and "add an ad". */
export function checkAd(input) {
  const errors = [];
  const ad = {
    finalUrl: finalUrlOf(input?.finalUrl, errors),
    headlines: texts(input?.headlines, 'Headlines', LIMITS.headlines, LIMITS.headlineChars, errors),
    descriptions: texts(input?.descriptions, 'Descriptions', LIMITS.descriptions, LIMITS.descriptionChars, errors),
    path1: pathOf(input?.path1, 1, errors),
    path2: pathOf(input?.path2, 2, errors),
  };
  if (ad.path2 && !ad.path1) errors.push('Display path 2 needs display path 1.');
  return { errors, ad };
}

/** Everything for a new campaign. maxDaily is the server's cap (MAX_DAILY_BUDGET, or 5 on a test account). */
export function checkCampaign(input, { maxDaily }) {
  const { errors, ad } = checkAd(input);
  const name = clean(input?.name);
  if (!name) errors.push('Campaign name is empty.');
  if (charCount(name) > LIMITS.nameChars) errors.push(`Campaign name is longer than ${LIMITS.nameChars} characters.`);

  const daily = Number(input?.dailyBudget);
  if (!(daily > 0)) errors.push('Daily budget must be more than 0.');
  else if (daily > maxDaily) errors.push(`Daily budget ${daily} is above this server's cap of ${maxDaily}.`);
  const maxCpc = Number(input?.maxCpc);
  if (!(maxCpc > 0)) errors.push('Highest price per click must be more than 0.');
  else if (daily > 0 && maxCpc > daily) errors.push('Highest price per click cannot be more than the daily budget.');

  const countries = [...new Set((Array.isArray(input?.countries) ? input.countries : []).map((c) => String(c).toUpperCase()))];
  if (!countries.length) errors.push('Pick at least one country.');
  for (const c of countries) if (!COUNTRIES[c]) errors.push(`Country "${c}" is not in our list (${Object.keys(COUNTRIES).join(', ')}).`);
  const language = String(input?.language ?? '').toLowerCase();
  if (!LANGUAGES[language]) errors.push(`Pick a language: ${Object.keys(LANGUAGES).join(', ')}.`);

  const kwSeen = new Set();
  const keywords = [];
  for (const k of Array.isArray(input?.keywords) ? input.keywords : []) {
    const text = clean(k?.text).toLowerCase();
    const matchType = String(k?.matchType ?? 'PHRASE').toUpperCase();
    if (!text) continue;
    if (!MATCH_TYPES.includes(matchType)) errors.push(`Keyword "${text}": match type must be ${MATCH_TYPES.join(', ')}.`);
    if (/[[\]"]/.test(text)) errors.push(`Keyword "${text}": leave out [ ] and quotes; pick the match type instead.`);
    const key = `${text}|${matchType}`;
    if (kwSeen.has(key)) continue;
    kwSeen.add(key);
    keywords.push({ text, matchType });
  }
  if (keywords.length < LIMITS.keywords[0] || keywords.length > LIMITS.keywords[1]) errors.push(`Keywords: ${LIMITS.keywords[0]} to ${LIMITS.keywords[1]} needed, you gave ${keywords.length}.`);

  // Google asks every campaign whether it has EU political ads. We only create campaigns that don't, and the person
  // creating it must say so; Meta does not allow social-issue ads in the EU at all.
  if (input?.notPolitical !== true) errors.push('Confirm the ads are not about politics, elections or social issues.');

  return { errors, campaign: { name, daily, maxCpc, countries, language, keywords, ad, eu: countries.some((c) => EU.has(c)) } };
}

function rsa(ad) {
  return {
    finalUrls: [ad.finalUrl],
    responsiveSearchAd: {
      headlines: ad.headlines.map((text) => ({ text })),
      descriptions: ad.descriptions.map((text) => ({ text })),
      ...(ad.path1 ? { path1: ad.path1 } : {}),
      ...(ad.path2 ? { path2: ad.path2 } : {}),
    },
  };
}

/** One mutate call: budget, PAUSED campaign, countries, language, ad group, ad, keywords. */
export function campaignOperations(cid, c, { prefix, stamp }) {
  const C = `customers/${cid}`;
  const camp = `${C}/campaigns/-2`;
  const group = `${C}/adGroups/-3`;
  const fullName = `${prefix}${c.name}-${stamp}`;
  return {
    fullName,
    mutateOperations: [
      { campaignBudgetOperation: { create: { resourceName: `${C}/campaignBudgets/-1`, name: `${fullName} budget`, amountMicros: micros(c.daily), deliveryMethod: 'STANDARD', explicitlyShared: false } } },
      {
        campaignOperation: {
          create: {
            resourceName: camp,
            name: fullName,
            status: 'PAUSED', // always: switching on is a separate, confirmed step
            advertisingChannelType: 'SEARCH',
            campaignBudget: `${C}/campaignBudgets/-1`,
            manualCpc: {},
            networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false },
            containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
          },
        },
      },
      ...c.countries.map((code) => ({ campaignCriterionOperation: { create: { campaign: camp, location: { geoTargetConstant: `geoTargetConstants/${COUNTRIES[code]}` } } } })),
      { campaignCriterionOperation: { create: { campaign: camp, language: { languageConstant: `languageConstants/${LANGUAGES[c.language]}` } } } },
      { adGroupOperation: { create: { resourceName: group, name: `${fullName} ad group`, campaign: camp, status: 'ENABLED', type: 'SEARCH_STANDARD', cpcBidMicros: micros(c.maxCpc) } } },
      { adGroupAdOperation: { create: { adGroup: group, status: 'ENABLED', ad: rsa(c.ad) } } },
      ...c.keywords.map((k) => ({ adGroupCriterionOperation: { create: { adGroup: group, status: 'ENABLED', keyword: { text: k.text, matchType: k.matchType } } } })),
    ],
  };
}

/** One new ad in an existing ad group. */
export const adOperation = (adGroupRn, ad) => ({ adGroupAdOperation: { create: { adGroup: adGroupRn, status: 'ENABLED', ad: rsa(ad) } } });
