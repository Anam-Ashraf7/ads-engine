// What may become words on an ad. Only facts about the article and about what the site IS. Never our campaign data
// (audience, radius, A/B results, click rates): those once ended up printed on images ("Version B had a 1.31% click rate").

/** From the dashboard's facts ("Label: value; Label: value"), keep only what describes the site itself. */
export function publicSiteFacts(context) {
  return String(context ?? '')
    .split(/[;\n]\s*(?=[A-Z][A-Za-z ]{1,30}:)/)
    .map((x) => x.trim())
    .filter((x) => /^(Site|Kind of site):/.test(x))
    .join('; ');
}
