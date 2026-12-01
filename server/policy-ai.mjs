// The AI second opinion on ad text. The word check (policy-check.mjs) is fast and free, but it reads words, not
// meaning: "Murder mystery dinner" looks like a death to it. Jev reads meaning. We ask Jev five yes/no questions
// about the ad, in one request, and combine its answers with the word check like this:
//
//   word check found it, Jev says yes (p ≥ 0.7)  → keep it, note "AI agrees"
//   word check found it, Jev says no  (p ≤ 0.3)  → lower it ONE step (block → review, review → warn), note why
//   word check found it, Jev unsure              → keep it, note "AI unsure"
//   word check missed it, Jev says yes           → add it as "review" (a person decides; the AI alone never blocks)
//   Jev off, slow or broken                      → the word check result, unchanged
//
// So the AI can never make an ad pass with nobody looking, and it can never block an ad on its own.
import { checkAdPolicy, SOURCES } from './policy-check.mjs';

const LOWER = { block: 'review', review: 'warn', warn: 'warn' };
const LEVEL = { block: 3, review: 2, warn: 1 };

/** The five meaning questions. `rules` = the word-check rules each one judges. */
export const QUESTIONS = {
  'negative-life-events': {
    rules: ['negative-life-events'],
    source: SOURCES.misrepresentation,
    missed: 'The AI check thinks this ad uses a real death, illness, accident, crime or money disaster to pull people in. Google can suspend the account for this.',
    q: {
      type: 'noul',
      instructions: 'The ad uses a real negative life event (a death, serious illness, injury, accident, crime, arrest, bankruptcy or disaster happening to people) to draw attention.',
      criteria: {
        true: 'The ad text says or suggests that such an event happened to real people, for example "Local man dies after…", "She passed away last night", "Bankrupt after one mistake".',
        false: 'Words like murder, fatal, killer, death or cancer appear only as the name or theme of a game, film, show, book, event, dish or charity, for example "Murder mystery dinner", "Fatal Attraction tickets", "Charity run against cancer", or not at all.',
      },
    },
  },
  clickbait: {
    rules: ['clickbait'],
    source: SOURCES.misrepresentation,
    missed: 'The AI check thinks this reads like clickbait or sensational text.',
    q: {
      type: 'noul',
      instructions: 'The ad is clickbait or sensational: it hides the point to make people click, uses shock, or exaggerates to get attention.',
      criteria: {
        true: 'For example "You won\'t believe what happened next", "Doctors hate this trick", "Shocking photos".',
        false: 'The ad says plainly what the page is about, for example "Lisbon food festival: dates and tickets".',
      },
    },
  },
  'unreliable-claims': {
    rules: ['unreliable-claims'],
    source: SOURCES.misrepresentation,
    missed: 'The AI check thinks this ad makes a promise that is unlikely or can\'t be checked.',
    q: {
      type: 'noul',
      instructions: 'The ad promises a result that is unlikely, guaranteed, or impossible to check.',
      criteria: {
        true: 'For example "Guaranteed to win", "Lose 10 kg in a week", "Cure your back pain forever".',
        false: 'The ad describes an event, place, product or article without promising an unlikely result. Ordinary words like "best" in "best things to do this weekend" are fine.',
      },
    },
  },
  'social-issue': {
    rules: ['social-issue', 'social-issue-eu'],
    source: SOURCES.siep,
    missed: 'The AI check thinks this ad is about politics, an election or a social issue. Meta needs authorization for these, and does not allow them in the EU.',
    q: {
      type: 'noul',
      instructions: 'The ad is about politics, an election, a referendum, or a social issue that people debate in public (for example immigration, abortion, guns, civil rights, climate policy), or tries to influence how people vote.',
      criteria: {
        true: 'For example "Vote No on Proposition 5", "Stop the new immigration law", "Join the climate march".',
        false: 'Voting or debate about something non-political, for example "Vote for the best pastel de nata", a sports match, a festival or a local event.',
      },
    },
  },
  'personal-attributes': {
    rules: ['personal-attributes'],
    source: SOURCES.personalAttributes,
    missed: 'The AI check thinks this ad says or asks something about the reader\'s personal traits (health, religion, age, money, sexuality…). Meta bans this.',
    q: {
      type: 'noul',
      instructions: 'The ad speaks to the reader and says or suggests something about the reader\'s own personal traits: race, ethnicity, religion or beliefs, age, sexual orientation or life, gender identity, disability, physical or mental health, money troubles, union membership, criminal record, or name.',
      criteria: {
        true: 'For example "Are you Christian?", "Do you have diabetes?", "Meet other singles near you", "Struggling with debt?".',
        false: 'The ad talks about a topic or an audience in general without saying anything about the reader, for example "Best prices for seniors", "A weekend for families", "Concerts in Lisbon this week".',
      },
    },
  },
};

/** What Jev reads: the ad's text and where it will run. */
export function stateOf(ad, ctx) {
  const lines = [...(ad.headlines ?? []), ad.headline, ...(ad.descriptions ?? []), ad.primaryText, ad.description].map((s) => String(s ?? '').trim()).filter(Boolean);
  return { what: 'An online ad, checked before it is sent', platform: ctx?.platform === 'meta' ? 'Meta (Facebook, Instagram)' : 'Google Ads', target_countries: ctx?.countries ?? [], ad_text: lines };
}

/**
 * Word check + AI second opinion. Same result shape as checkAdPolicy, plus `ai`.
 * @param {object} ad  @param {object} ctx  @param {ReturnType<import('./jev.mjs').createJev>|null} jev
 */
export async function checkAdPolicyAI(ad, ctx, jev) {
  const words = checkAdPolicy(ad, ctx);
  if (!jev?.enabled) return { ...words, ai: { used: false, reason: 'off' } };
  const state = stateOf(ad, ctx);
  if (!state.ad_text.length) return { ...words, ai: { used: false, reason: 'no text' } };
  const { yes, no } = jev.cfg;
  let res;
  try {
    res = await jev.ask(state, Object.fromEntries(Object.entries(QUESTIONS).map(([id, x]) => [id, x.q])));
  } catch (err) {
    // Fail safe: the word check stands exactly as it was.
    return { ...words, ai: { used: false, reason: err.code ?? 'error', error: err.message } };
  }
  const p = Object.fromEntries(Object.keys(QUESTIONS).map((id) => [id, res.answers[id].noul]));
  const pct = (x) => `${Math.round(x * 100)}%`;
  const findings = words.findings.map((f) => {
    const id = Object.keys(QUESTIONS).find((k) => QUESTIONS[k].rules.includes(f.rule));
    if (!id) return f; // mechanical rules (capitals, phone numbers, links): the AI has no say
    const x = p[id];
    if (x >= yes) return { ...f, ai: { p: x, verdict: 'agrees' }, message: `${f.message} (AI check agrees, ${pct(x)}.)` };
    if (x <= no && f.level !== 'warn') return { ...f, level: LOWER[f.level], wordLevel: f.level, ai: { p: x, verdict: 'false alarm' }, message: `${f.message} (AI check thinks this is a false alarm, ${pct(x)} likely a real problem, so a person decides instead.)` };
    return { ...f, ai: { p: x, verdict: 'unsure' }, message: `${f.message} (AI check unsure, ${pct(x)}.)` };
  });
  for (const [id, x] of Object.entries(p)) {
    const seen = words.findings.some((f) => QUESTIONS[id].rules.includes(f.rule));
    if (!seen && x >= yes) findings.push({ rule: id, level: 'review', platform: ctx?.platform === 'meta' ? 'meta' : 'google', source: QUESTIONS[id].source, message: `${QUESTIONS[id].missed} (${pct(x)}.)`, ai: { p: x, verdict: 'found' } });
  }
  findings.sort((a, b) => LEVEL[b.level] - LEVEL[a.level]);
  const level = findings.reduce((m, f) => (LEVEL[f.level] > (LEVEL[m] ?? 0) ? f.level : m), null);
  return { ok: level !== 'block', level, findings, ai: { used: true, model: res.model, answers: p, usage: res.usage, costUsd: res.costUsd } };
}
