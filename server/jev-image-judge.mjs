// Jev (TypeSafe) as a judge of ad IMAGES. Jev looks at the image and answers yes/no questions with a probability.
// It can't read text out (it only answers questions), so the exact-word check stays with the vision model + our code.
// Status: TypeSafe calls image input "dreamer-ready" (experimental): https://docs.typesafe.ai/images.md (read 3 Dec 2026).
// So it runs beside the current judge first ("shadow"), and we measure how often each agrees with a person.
import { randomUUID } from 'node:crypto';

/**
 * One condition per question (TypeSafe's advice: https://docs.typesafe.ai/primitives/noul.md). `good` says which answer
 * is the good one. The questions come from docs/ad-image-principles.md and from the blind review of 3 Dec (the judge
 * passed a stat without a promise, garbled AI paintings and a generic premise).
 */
export const JEV_IMAGE_QUESTIONS = {
  clear_in_one_second: {
    good: true,
    instructions: 'Look at the ad image `ad`. Would a stranger scrolling Instagram understand within one second what they get if they tap it?',
    criteria: { true: 'One glance tells you the specific thing on offer (for example a packing list for a festival, a beginner plan for a first jumper).', false: 'You have to study it, or it only states a fact, a name or a description, so you do not know what you would get.' },
  },
  concrete_promise: {
    good: true,
    instructions: 'Does the ad image `ad` promise the viewer one concrete, useful thing (a plan, a list, a route, a tip, a saving), rather than only stating a number, a name or what a site is?',
    criteria: { true: '"Your first jumper in 6 weeks", "12 things to pack for the festival", "The magnet check that finds hidden filler".', false: '"Brunch waits: 10-45 min", "Hoboken Local Guide", "What\'s happening in Hoboken?", "Local news and things to do".' },
  },
  photo_shows_subject: {
    good: true,
    instructions: 'Does the photo in `ad` clearly show the thing the words are about (the place, event, object or activity), so it could not be about something else?',
    criteria: { true: 'Words about a festival packing list over a backpack and kit at the festival.', false: 'Words about a museum or a singer over a generic street, an empty room, or someone looking at a phone.' },
  },
  looks_ai_made: {
    good: false,
    instructions: 'Does anything in `ad` look AI-made or wrong: garbled or melted artwork, odd hands or fingers, impossible objects, a card or object that floats or is held impossibly, details that do not match (a stamp or postmark from the wrong place), glossy plastic skin?',
    criteria: null,
  },
  looks_like_template: {
    good: false,
    instructions: 'Does `ad` look like a generic template ad (a plain colour bar with a headline stuck above a stock-looking photo) rather than something native to an Instagram feed in 2026?',
    criteria: null,
  },
  stops_the_scroll: {
    good: true,
    instructions: 'Would `ad` make a stranger stop scrolling an Instagram feed: a striking, specific, real-looking subject and one bold idea?',
    criteria: null,
  },
  fake_button_or_logo: {
    good: false,
    instructions: 'Does `ad` show a drawn button, arrow, play icon, fake app screen or notification, or a company logo or web address?',
    criteria: null,
  },
};

/**
 * Ask Jev about one image. Returns each answer as the probability that the answer is GOOD (so 1 = best for every
 * question), plus pass/fail with TypeSafe's suggested thresholds: good >= yes (0.7) on every question = pass;
 * any <= 1 - yes is a clear fail; anything in between is "unsure" (a person should look).
 */
export async function jevJudgeImage({ b64, format = 'jpg', words = [] }, { jev, questions = JEV_IMAGE_QUESTIONS }) {
  const ref = randomUUID();
  const qs = Object.fromEntries(Object.entries(questions).map(([id, q]) => [id, { type: 'noul', instructions: q.instructions, criteria: q.criteria ?? null }]));
  const res = await jev.ask({ ad: ref, words_on_the_ad: words }, qs, { assets: { [ref]: { type: 'image', format, data_base64: b64 } }, timeoutMs: 30_000 });
  const good = {};
  for (const [id, q] of Object.entries(questions)) {
    const p = res.answers[id].noul;
    good[id] = q.good ? p : 1 - p;
  }
  const yes = jev.cfg.yes ?? 0.7;
  const bad = Object.entries(good).filter(([, g]) => g <= 1 - yes).map(([id]) => id);
  const unsure = Object.entries(good).filter(([, g]) => g > 1 - yes && g < yes).map(([id]) => id);
  return { pass: !bad.length && !unsure.length, bad, unsure, good, model: res.model, usage: res.usage, costUsd: res.costUsd };
}
