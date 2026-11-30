// Creating your own Meta (Facebook and Instagram) campaigns and ads. Pure functions: checks what you typed, then
// builds the parameters meta.mjs sends. Meta has no all-or-nothing call, so meta.mjs creates the pieces one by one,
// every one PAUSED, and says exactly what was made if a later step is refused.
//
// From Meta's own pages:
// - Image: POST act_<id>/adimages with `bytes` (base64); the reply carries the image `hash`.
//   https://developers.facebook.com/docs/marketing-api/reference/ad-account/adimages/
// - Link ad: object_story_spec { page_id, link_data { link, message (primary text), name (headline), description,
//   image_hash, call_to_action { type, value { link } } } }.
//   https://developers.facebook.com/docs/marketing-api/reference/ad-creative-link-data/
// - Text length: Meta lists headline 25 and body 90 characters as RECOMMENDED, not as limits, so we warn and don't
//   block. Hard limits there: creative name up to 100 characters, URL up to 1,000.
//   https://developers.facebook.com/docs/marketing-api/reference/ad-creative/
// - Ad sets aimed at the EU must give dsa_beneficiary and dsa_payor, both together.
//   https://developers.facebook.com/docs/marketing-api/reference/ad-campaign/
// - special_ad_categories is required; an empty list means none (housing, employment, credit, issues/elections/politics).
//   https://developers.facebook.com/docs/marketing-api/reference/ad-campaign-group/
// - Call-to-action types: https://developers.facebook.com/docs/marketing-api/reference/ad-creative-link-data-call-to-action/
// Meta's image size page could not be read, so the 8 MB / JPG-PNG rule below is OURS, not Meta's.

export const COUNTRIES = ['US', 'GB', 'IE', 'CA', 'AU', 'PT', 'ES', 'IT'];
export const EU = new Set(['IE', 'PT', 'ES', 'IT']);
export const CTAS = ['LEARN_MORE', 'SIGN_UP', 'SHOP_NOW', 'BOOK_NOW', 'CONTACT_US'];
export const RECOMMENDED = { headline: 25, primaryText: 90 };
export const LIMITS = { name: 70, url: 1000, imageBytes: 8 * 1024 * 1024 };
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png' };

const clean = (s) => String(s ?? '').replace(/[ \t]+/g, ' ').trim();
const chars = (s) => [...s].length;

/** The ad part, shared by a new campaign and "add an ad". */
export function checkMetaAd(input) {
  const errors = [];
  const warnings = [];
  const link = clean(input?.link);
  let url = null;
  try {
    url = new URL(link);
  } catch {
    errors.push('Landing page: give a full address starting with https://');
  }
  if (url && url.protocol !== 'https:') errors.push('Landing page: use an https:// address.');
  if (url && /(^|\.)example\.(com|org|net)$/.test(url.hostname)) errors.push('Landing page: example.com is a placeholder; use the real page.');
  if (chars(link) > LIMITS.url) errors.push(`Landing page address is longer than Meta's ${LIMITS.url} characters.`);

  const primaryText = String(input?.primaryText ?? '').trim();
  const headline = clean(input?.headline);
  const description = clean(input?.description);
  if (!primaryText) errors.push('Primary text is empty.');
  if (!headline) errors.push('Headline is empty.');
  if (chars(headline) > RECOMMENDED.headline) warnings.push(`Headline is ${chars(headline)} characters; Meta recommends up to ${RECOMMENDED.headline}, so it may be cut off.`);
  if (chars(primaryText) > RECOMMENDED.primaryText) warnings.push(`Primary text is ${chars(primaryText)} characters; Meta recommends up to ${RECOMMENDED.primaryText}, so people may see "See more".`);

  const cta = String(input?.cta ?? 'LEARN_MORE').toUpperCase();
  if (!CTAS.includes(cta)) errors.push(`Button must be one of: ${CTAS.join(', ')}.`);

  const type = String(input?.image?.type ?? '');
  const data = String(input?.image?.data ?? '').replace(/^data:[^,]*,/, '');
  let size = 0;
  if (!data) errors.push('Add an image: every Meta link ad needs one.');
  else {
    if (!IMAGE_TYPES[type]) errors.push('Image must be a JPG or PNG.');
    if (!/^[A-Za-z0-9+/]+=*$/.test(data)) errors.push('The image file could not be read. Choose it again.');
    size = Math.floor((data.length * 3) / 4);
    if (size > LIMITS.imageBytes) errors.push(`Image is ${(size / 1048576).toFixed(1)} MB; our limit is 8 MB.`);
  }
  return { errors, warnings, ad: { link: url?.href ?? link, primaryText, headline, description, cta, image: { type, data, ext: IMAGE_TYPES[type] ?? 'jpg', size } } };
}

/** Everything for a new campaign. maxDaily is META_MAX_DAILY_BUDGET. */
export function checkMetaCampaign(input, { maxDaily }) {
  const { errors, warnings, ad } = checkMetaAd(input);
  const name = clean(input?.name);
  if (!name) errors.push('Campaign name is empty.');
  if (chars(name) > LIMITS.name) errors.push(`Campaign name is longer than ${LIMITS.name} characters.`);
  const daily = Number(input?.dailyBudget);
  if (!(daily > 0)) errors.push('Daily budget must be more than 0.');
  else if (daily > maxDaily) errors.push(`Daily budget ${daily} is above this server's cap of ${maxDaily} (META_MAX_DAILY_BUDGET).`);

  const countries = [...new Set((Array.isArray(input?.countries) ? input.countries : []).map((c) => String(c).toUpperCase()))];
  if (!countries.length) errors.push('Pick at least one country.');
  for (const c of countries) if (!COUNTRIES.includes(c)) errors.push(`Country "${c}" is not in our list (${COUNTRIES.join(', ')}).`);
  const eu = countries.some((c) => EU.has(c));
  const dsaBeneficiary = clean(input?.dsaBeneficiary);
  const dsaPayor = clean(input?.dsaPayor);
  if (eu && (!dsaBeneficiary || !dsaPayor)) errors.push('EU country picked: say who the ad is for (beneficiary) and who pays for it (payer). EU law requires both.');

  if (input?.notPolitical !== true) errors.push('Confirm the ads are not about politics, elections or social issues.');
  if (input?.notSpecialCategory !== true) errors.push('Confirm the ads are not about housing, jobs, credit or financial products.');

  const pageId = String(input?.pageId ?? '').replace(/\D/g, '');
  return { errors, warnings, campaign: { name, daily, countries, eu, dsaBeneficiary, dsaPayor, pageId, ad } };
}

export const campaignParams = (name) => ({ name, objective: 'OUTCOME_TRAFFIC', status: 'PAUSED', special_ad_categories: [], is_adset_budget_sharing_enabled: false });

export const adSetParams = (name, campaignId, c, minorDaily) => ({
  name: `${name}-adset`,
  campaign_id: campaignId,
  daily_budget: minorDaily,
  optimization_goal: 'LINK_CLICKS',
  billing_event: 'IMPRESSIONS',
  bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
  targeting: { geo_locations: { countries: c.countries } },
  status: 'PAUSED',
  ...(c.eu ? { dsa_beneficiary: c.dsaBeneficiary, dsa_payor: c.dsaPayor } : {}),
});

export const imageParams = (ad, name) => ({ bytes: ad.image.data, name: `${name}.${ad.image.ext}` });

export const creativeParams = (name, pageId, ad, imageHash) => ({
  name: `${name}-creative`,
  object_story_spec: {
    page_id: pageId,
    link_data: {
      link: ad.link,
      message: ad.primaryText,
      name: ad.headline,
      ...(ad.description ? { description: ad.description } : {}),
      image_hash: imageHash,
      call_to_action: { type: ad.cta, value: { link: ad.link } },
    },
  },
});

export const adParams = (name, adSetId, creativeId, status) => ({ name: `${name}-ad`, adset_id: adSetId, creative: { creative_id: creativeId }, status });

/** The hash from an adimages reply: { images: { <name>: { hash } } }. */
export const hashOf = (reply) => Object.values(reply?.images ?? {})[0]?.hash ?? null;
