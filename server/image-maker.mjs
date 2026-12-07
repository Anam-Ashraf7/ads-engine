// Ad image maker: article in, up to 4 different Meta ad images (4:5) out. Plan: docs/ad-maker-plan.md.
//
// Steps for one click:
//   1. ideas   a stronger model writes 12-15 ideas with no formats in sight (fact quoted from the article, reader,
//              awareness, angle, hook). Code keeps the most different, least obvious ones, skipping this site's
//              recent hooks (memory).                                                   -> server/ad-creative.mjs
//   2. shape   code gives each idea a slot (fit / open / random) and a visual world; one call writes the shape and
//              the exact words, in the site's voice (voice card) if there is one. Words are checked as text before
//              any image is paid for; rejected ones are re-planned once, then dropped.
//   3. make    one image per idea. With an article photo, the image model edits it (to be replaced: edits redraw
//              every pixel).
//   4. check   default: the words in each image are read back and compared with ours (no pass/fail judge, no redo).
//              With IMAGE_JUDGE=on, the old judge and one redo run instead.
// Every paid call is checked against the spending cap first and written to the spend log afterwards.
import { lookup as dnsLookup } from 'node:dns/promises';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRICES } from './ad-writer.mjs';
import { SHAPES, SHAPE_IDS, OPEN, WORLDS, GLOBAL_BANNED, voiceBrief, voiceCheck, bannedFor, ideate, pickIdeas, assignSlots, siteMemory, siteOf } from './ad-creative.mjs';

/** Image prices, $ per 1M tokens, from https://developers.openai.com/api/docs/pricing (read 2 Dec 2026). */
export const IMAGE_PRICES = { 'gpt-image-2.6-flare': { text: 5, image: 8, out: 30 }, 'gpt-image-2.6-sunburst': { text: 5, image: 8, out: 30 } };
export const IMAGE_DEFAULTS = {
  model: 'gpt-image-2.6-flare',
  quality: 'medium',
  judgeModel: 'gpt-6.1-terra',
  // Planning: the ideas step gets a stronger model and more thought (cheap models give the most typical answer).
  ideaModel: 'gpt-6.1-terra',
  ideaEffort: 'medium',
  planModel: 'gpt-6.1-terra',
  planEffort: 'low',
  worstImageUsd: 0.1, // measured $0.035–0.044 at medium; edits add the input photo, so this leaves room
  worstJudgeUsd: 0.02,
};
// 4:5 is the feed's native shape; one size per concept (a second size of the same idea was paying twice for one idea).
export const SIZE = '1024x1280';
const LANG = { en: 'English', pt: 'European Portuguese (Portugal, not Brazil)', es: 'Spanish (Spain)', it: 'Italian' };
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const chars = (s) => [...String(s ?? '')].length;

// ---------- the article photo ----------

/** The article's main picture from its HTML: og:image, then twitter:image. Made absolute against the page address. */
export function photoFromHtml(html, pageUrl) {
  const h = String(html ?? '');
  const meta = (name) => {
    const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']+)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${name}["']`, 'i');
    return (re1.exec(h) ?? re2.exec(h))?.[1];
  };
  const raw = meta('og:image') ?? meta('og:image:url') ?? meta('twitter:image');
  if (!raw) return null;
  try {
    const u = new URL(raw.replace(/&amp;/g, '&'), pageUrl);
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

const PRIVATE_IP = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1$/, /^f[cd]/i, /^fe80/i, /^::ffff:/i, /^::$/];

/** True only for a public https host whose every address is public (so a DNS name pointing inside can't be used). */
async function publicHost(u, lookupImpl) {
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return false;
  try {
    const addrs = await lookupImpl(host, { all: true });
    return addrs.length > 0 && addrs.every((a) => !PRIVATE_IP.some((re) => re.test(a.address)));
  } catch {
    return false;
  }
}

/** Downloads the article photo. Public https only (every redirect hop checked too), images only, at most 10 MB. */
export async function fetchPhoto(url, fetchImpl = fetch, lookupImpl = dnsLookup) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, reason: 'not a web address' };
  }
  try {
    let r;
    for (let hop = 0; ; hop++) {
      if (!(await publicHost(u, lookupImpl))) return { ok: false, reason: 'only public https addresses are opened' };
      r = await fetchImpl(u.href, { redirect: 'manual', signal: AbortSignal.timeout(15_000), headers: { Accept: 'image/*' } });
      if (r.status < 300 || r.status >= 400) break;
      const next = r.headers.get('location');
      if (!next || hop >= 3) return { ok: false, reason: 'too many redirects' };
      u = new URL(next, u);
    }
    if (!r.ok) return { ok: false, reason: `the photo answered HTTP ${r.status}` };
    const type = (r.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return { ok: false, reason: `not a JPG, PNG or WebP (${type || 'unknown type'})` };
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_PHOTO_BYTES) return { ok: false, reason: `the photo is ${(buf.length / 1048576).toFixed(1)} MB; the limit is 10 MB` };
    return { ok: true, type, bytes: buf, url: u.href };
  } catch (err) {
    return { ok: false, reason: `could not download it (${String(err?.message ?? err).slice(0, 80)})` };
  }
}

// ---------- 1. the plan: ideas first, then a shape for each (server/ad-creative.mjs) ----------
//
// Step A (ideate, a stronger model): 12-15 ideas with no formats in sight; code keeps the most different ones.
// Step B (this call): for each kept idea, in a slot code chose (fit / open / random) and a visual world code chose,
// the planner writes the shape and the exact words. Planning all of them in one call keeps them different.

/** The shape library (formats). Kept under the old name for the rest of the code. */
export const FORMAT_LIBRARY = SHAPES;
export const FORMATS = SHAPE_IDS;

const CONCEPT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['slot', 'format', 'shape_name', 'shape_kind', 'shape_look', 'world', 'headline', 'lines', 'picture', 'layout', 'why'],
  properties: {
    slot: { type: 'number' },
    world: { type: 'string', enum: [...Object.keys(WORLDS), 'none'] },
    format: { type: 'string', enum: [...SHAPE_IDS, OPEN] },
    shape_name: { type: 'string' },
    shape_kind: { type: 'string', enum: ['photo', 'screen', 'graphic'] },
    shape_look: { type: 'string' },
    headline: { type: 'string' },
    lines: { type: 'array', items: { type: 'string' } },
    picture: { type: 'string' },
    layout: { type: 'string' },
    why: { type: 'string' },
  },
};
const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['facts_used', 'concepts'],
  properties: {
    facts_used: { type: 'array', items: { type: 'string' } },
    concepts: { type: 'array', items: CONCEPT_SCHEMA },
  },
};

export const PLAN_LIMITS = { headline: 60, line: 60, lines: 6, words: 40 };
// Words that pull every picture into the same cosy room (seen in our first 129 images, 4 Dec).
const DEFAULT_ROOM = /\b(soft (natural |window )?light|window light|natural light|cozy|cosy|pothos|trailing plant|oatmeal|beige|warm and inviting)\b/i;

/** The shape of a concept: from the library, or the one the planner invented in the open slot. */
export function shapeOf(c) {
  if (c.format === OPEN) return { name: clean(c.shape_name) || 'Own shape', kind: ['photo', 'screen', 'graphic'].includes(c.shape_kind) ? c.shape_kind : 'photo', maxWords: 25, look: clean(c.shape_look) };
  return SHAPES[c.format] ?? null;
}

/** The exact words a concept puts on the image. */
export function conceptWords(c) {
  return [c.headline, ...(c.lines ?? [])].map(clean).filter(Boolean);
}

/** Problems with one concept that code can see (no AI). `slot` and `banned` are optional. */
export function conceptProblems(c, { slot = null, banned = GLOBAL_BANNED, articleText = '' } = {}) {
  const out = [];
  const shape = shapeOf(c);
  if (!shape) out.push(`unknown format ${c.format}`);
  if (c.format === OPEN && (!clean(c.shape_name) || clean(c.shape_look).length < 20)) out.push('an invented shape needs a name and a description of how it looks');
  if (c.format === OPEN && c.shape_kind !== 'photo') out.push('the image must be a photo, not words on a card or a screen');
  if (slot?.kind === 'random' && c.format !== slot.shape) out.push(`this slot must use the shape ${slot.shape}`);
  if (slot?.kind === 'fit' && c.format !== OPEN && slot.choices?.length && !slot.choices.includes(c.format)) out.push(`${c.format} does not fit this article`);
  if (slot?.kind === 'fit' && c.format === OPEN) out.push('only the open slot may invent a shape');
  const words = conceptWords(c);
  if (chars(c.headline) > PLAN_LIMITS.headline) out.push(`headline is ${chars(c.headline)} characters, limit ${PLAN_LIMITS.headline}`);
  if ((c.lines ?? []).length > PLAN_LIMITS.lines) out.push(`${c.lines.length} lines, limit ${PLAN_LIMITS.lines}`);
  for (const l of c.lines ?? []) if (chars(l) > PLAN_LIMITS.line) out.push(`line "${l}" is too long`);
  const n = words.join(' ').split(/\s+/).filter(Boolean).length;
  const max = shape ? Math.min(shape.maxWords, PLAN_LIMITS.words) : PLAN_LIMITS.words;
  if (n > max) out.push(`${n} words on the image, limit ${max} for this shape`);
  const all = words.join(' ');
  if (/—/.test(all)) out.push('an em dash (reads as AI)');
  if (/(^|[\s(])\d+\s*\/\s*\d+(\s|$)/.test(all)) out.push('a page counter like "1/5"');
  const low = all.toLowerCase();
  const hit = banned.filter((w) => low.includes(w));
  if (hit.length) out.push(`banned words: ${hit.join(', ')}`);
  if (c.format === 'quote_card' && articleText && !words.some((w) => w.length > 20 && clean(articleText).toLowerCase().includes(w.replace(/^["“]|["”]$/g, '').toLowerCase()))) out.push('the quote is not word for word from the article');
  if (shape?.kind === 'photo' && DEFAULT_ROOM.test(c.picture ?? '')) out.push('the picture uses the default cosy-room words (soft window light, cosy, beige...); use the given world');
  return out;
}

const PLAN_RULES = `You are the art director for ads that run in Instagram and Facebook feeds for a small free website. Each ad must look like an ordinary post a real person made, not like an ad.
You get ideas that are already chosen. For each one, in its slot, choose the shape and write the exact words and the picture.
Rules:
- Only facts in the article. Never invent numbers, dates, places, prices, people, reviews, quotes or reader counts.
- Never an invented customer or reader speaking ("I bought...", "this guide saved me"). Chats and notes may show the reader's situation, never praise for the site.
- Few words, the reader's own language. No clickbait, no hype, no all caps, no exclamation marks, no emoji, no em dashes, no "Not X. Y.", no three-beat slogans.
- No logo, brand name or web address (Meta shows the page name). No buttons, checkboxes, notifications, play icons, page counters or fake app controls.
- People may appear (hands, backs, crowds, faces of ordinary unnamed people), but never a real, named or famous person, and nobody shown as the site's owner or a customer.
- Never AI-draw a real named landmark or artwork as if photographed: show the street, the visitors, a detail, or an object instead.
- picture: what the camera sees, physically: the subject, its state (one state that could really exist), where it is. Use the given world for place, time and light. Don't add mood words.`;

/**
 * Step B: a shape and exact words for each picked idea. `slots[i]` belongs to `ideas[i]`.
 * `redo`: text listing rejected concepts and why; the same slots are planned again.
 */
export async function planConcepts(article, { llm, planModel, planEffort }, { today, ideas, slots, voice = null, redo = null, language = 'en', kind = 'article' }) {
  const lib = (ids) => ids.map((id) => `${id} (${SHAPES[id].name}, ${SHAPES[id].kind}, at most ${SHAPES[id].maxWords} words): ${SHAPES[id].look}`).join('\n    ');
  const slotText = slots
    .map((s, i) => {
      const idea = ideas[i];
      const head = `[slot ${i + 1}] idea: for ${idea.reader} (${idea.awareness}); why they care: ${idea.angle}; hook: "${idea.hook}"; fact: "${idea.factQuote}"`;
      const shape =
        s.kind === 'random' ? `shape: ${s.shape} (fixed; make it work): ${SHAPES[s.shape].look}` : s.kind === 'open' ? 'shape: open. Invent a kind of PHOTO real people post that suits this idea (a photo of a receipt on a table, a ticket stub held up, a map someone drew lying on a bench...), shape_kind must be "photo", give it a name and a short description of how it looks; or use any library shape if nothing better comes. Same rules as all others.' : `shape: choose the best fit from:\n    ${lib(s.choices)}`;
      return `${head}\n  ${shape}\n  world options (for photos; pick the one where this subject would really be photographed, or "none" for screens and flat graphics):\n${s.worlds.map((w) => `    ${w}: ${WORLDS[w]}`).join('\n')}`;
    })
    .join('\n');
  const instructions = `${PLAN_RULES}
Today is ${today}.
${kind === 'site' ? 'There is no article, only facts about the site: sell what a reader gets from the site.' : 'Sell this one article.'}
Write the words on the image in ${LANG[language]}. Write everything else in English.
For each slot, return one concept with: slot (its number), format (the shape id, or "open"), shape_name, shape_kind and shape_look (only for "open", else ""), world (one of that slot's options, or "none"), headline and lines (every word that will be on the image, nothing else will be written; headline may be "" for a picture with no words), picture, layout (where each piece of text sits), why (one sentence: why this reader stops).
facts_used: the article facts you used.
${voiceBrief(voice)}`;
  const input = [`Article title: ${clean(article.title)}`, `Article text:\n${String(article.text ?? '').slice(0, 6000)}`, `Slots:\n${slotText}`, redo ? `\nThese were rejected; plan these slots again and fix the problems:\n${redo}` : ''].filter(Boolean).join('\n');
  const res = await llm.complete({ instructions, input, schema: PLAN_SCHEMA, name: 'ad_concepts', purpose: 'image-plan', model: planModel, effort: planEffort });
  const got = res.json.concepts ?? [];
  const concepts = slots.map((s, i) => {
    const c = got.find((x) => Number(x.slot) === i + 1) ?? got[i] ?? { format: s.shape ?? s.choices?.[0] ?? 'headline_photo', headline: '', lines: [], picture: '', layout: '', why: '' };
    const idea = ideas[i];
    return {
      ...c,
      headline: clean(c.headline),
      lines: (c.lines ?? []).map(clean).filter(Boolean),
      picture: clean(c.picture),
      layout: clean(c.layout),
      angle: idea.angle,
      layers: { reader: idea.reader, awareness: idea.awareness, angle: idea.angle, hook: idea.hook, factQuote: idea.factQuote, pull: idea.pull, typicality: idea.typicality, slot: s.kind, world: shapeOf(c)?.kind === 'photo' ? (s.worlds.includes(c.world) ? c.world : s.worlds[0]) : null },
    };
  });
  return { concepts, factsUsed: res.json.facts_used ?? [], usd: res.usd ?? 0 };
}

// ---------- 1b. check the words of every concept before paying for pictures ----------

const WORDS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reviews'],
  properties: {
    reviews: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['n', 'concrete_promise', 'clear_to_a_stranger', 'invented', 'fake_testimonial', 'internal_data', 'out_of_date', 'fix'],
        properties: {
          n: { type: 'number' },
          concrete_promise: { type: 'boolean' },
          clear_to_a_stranger: { type: 'boolean' },
          invented: { type: 'array', items: { type: 'string' } },
          fake_testimonial: { type: 'boolean' },
          internal_data: { type: 'boolean' },
          out_of_date: { type: 'boolean' },
          fix: { type: 'string' },
        },
      },
    },
  },
};

const WORDS_RULES = (today) => `You review the words planned for Instagram/Facebook ad images, before any image is made. Today is ${today}. Be strict.
The viewer is a stranger scrolling who has never heard of the site. For each numbered concept:
Some concepts have no words on the image; then you judge the hook that opens the post text instead.
concrete_promise (a reason to tap): true if a stranger who cares about the topic would want to tap to get or find out something specific: a useful thing (a plan, a list, a tip, a saving), the answer to a question the words raise, or the rest of a story they want the end of ("I used to turn my nose up at zinnias" makes you want to know what changed). False for a bare number or statistic, a name, a description of the site, a flat statement about the writer that raises no question, or anything that could be about any topic.
clear_to_a_stranger: true only if a stranger understands what they get from these words alone.
invented: every specific fact in the words that is NOT in the material (number, date, named event or place, schedule, price, reader count). Plain descriptions of what the site covers are not invented. Our sites are always free to read. Empty if none.
fake_testimonial: true if the words speak as a customer, reader or person who is not in the material, or praise the site or guide through an invented voice ("I bought...", "this guide saved me", a friend recommending the site). The site's own writer speaking, or the reader's situation without praise, is fine.
internal_data: true if the words show advertiser data (targeting like "within 15 km", test names like "Version B", click rates).
out_of_date: true if the words promote an event or season that has passed or is months away from today.
fix: one sentence on what to change, or "".`;

/** One cheap text call reviews every concept's words (about $0.003). */
export async function checkConcepts(concepts, article, { llm }, { today, slots = [], banned = GLOBAL_BANNED } = {}) {
  const list = concepts
    .map((c, i) => {
      const w = conceptWords(c);
      return `${i + 1}. [${shapeOf(c)?.name ?? c.format}] ${w.length ? w.join(' | ') : `(no words on the image; the post text opens with: "${c.layers?.hook ?? ''}")`}`;
    })
    .join('\n');
  const input = `Material the words may use:\n${clean(article.title)}\n${String(article.text ?? '').slice(0, 6000)}\n\nConcepts:\n${list}`;
  const res = await llm.complete({ instructions: WORDS_RULES(today), input, schema: WORDS_SCHEMA, name: 'words_check', purpose: 'image-words-check' });
  const byN = Object.fromEntries((res.json.reviews ?? []).map((r) => [Number(r.n), r]));
  const results = concepts.map((c, i) => {
    const v = byN[i + 1];
    const why = [...conceptProblems(c, { slot: slots[i] ?? null, banned, articleText: article.text })];
    if (!v) why.push('the reviewer gave no answer for it');
    else {
      if (!v.concrete_promise) why.push('no reason to tap (no concrete promise or question)');
      if (!v.clear_to_a_stranger) why.push('not clear to a stranger');
      if (v.invented?.length) why.push(`made up: ${v.invented.join('; ')}`);
      if (v.fake_testimonial) why.push('an invented person speaking or praising (fake testimonial)');
      if (v.internal_data) why.push('shows our internal data');
      if (v.out_of_date) why.push('out of date for today');
    }
    return { pass: why.length === 0, why, fix: v?.fix ?? '' };
  });
  return { results, usd: res.usd ?? 0 };
}

// ---------- 2. the image prompt for one concept ----------

// Labelled parts (OpenAI's 2.6 guide: scene / subject / details / constraints), no platform name (naming Instagram
// invites drawn likes and usernames), the scene's world instead of one fixed style paragraph, and a short no-list.
const OPENING = {
  photo: 'A real photograph taken on a phone. 4:5 portrait.',
  screen: 'A plain screenshot of a phone screen, filling the whole 4:5 portrait frame, flat and straight on.',
  graphic: 'A simple flat image, 4:5 portrait, made quickly by a person, not a polished design.',
};
const PHOTO_FINISH = 'Ordinary phone photo: not retouched, not glossy, not over-saturated, no HDR glow, no added blur, slight noise in the shadows, true colours.';
const NO_LIST = {
  photo: 'No logo, no brand names, no web address, no buttons, no page counters, no extra words or numbers. No real, named or famous person.',
  screen: 'No app name, no logo, no status bar, no keyboard, no buttons, no checkboxes, no notifications, no extra words or numbers.',
  graphic: 'No logo, no brand names, no web address, no buttons, no page counters, no extra words or numbers.',
};

/** The exact request text for one concept. `fromPhoto`: the article photo is attached and must be the picture. */
export function conceptPrompt(c, { fromPhoto = false } = {}) {
  const shape = shapeOf(c) ?? SHAPES.headline_photo;
  const kind = shape.kind;
  const words = conceptWords(c);
  const world = c.layers?.world ? WORLDS[c.layers.world] : '';
  const scene = fromPhoto
    ? 'Picture: use the attached photo. Keep its content real and recognisable; you may crop and extend it to fit, but do not add people, objects or signs that are not in it.'
    : kind === 'photo'
      ? `Scene: ${world}\nSubject: ${c.picture}\n${PHOTO_FINISH}`
      : c.picture
        ? `Picture or background: ${c.picture}`
        : '';
  const text = words.length
    ? `Text, exactly as written, each piece once, spelled exactly, nothing added:\n${words.map((w) => `"${w}"`).join('\n')}`
    : 'Text: none. No words, letters or numbers anywhere in the image.';
  return [OPENING[kind], `Shape: ${shape.name}. ${shape.look}`, scene, c.layout ? `Layout: ${c.layout}` : '', text, `Constraints: ${NO_LIST[kind]}`].filter(Boolean).join('\n');
}

const words = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[–—]/g, '-')
    .split(/[^a-z0-9+]+/)
    .filter(Boolean);

/** Our own spelling check, no AI: every word we asked for must be seen, and every word seen must be one we asked for. */
export function compareText(expected, seen) {
  const want = expected.flatMap(words);
  const got = seen.flatMap(words);
  const wantSet = new Set(want);
  const gotSet = new Set(got);
  const missing = [...new Set(want.filter((w) => !gotSet.has(w)))];
  const invented = [...new Set(got.filter((w) => !wantSet.has(w)))];
  return { missing, invented, ok: !missing.length && !invented.length };
}

// ---------- 3. the judge ----------

const JUDGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['text_seen', 'critique', 'clear_in_one_second', 'concrete_promise', 'photo_shows_subject', 'looks_ai', 'ai_tells', 'feels_native', 'stops_the_scroll', 'text_readable', 'clickbait', 'fake_button_or_ui', 'logo_or_brand', 'out_of_date', 'internal_data', 'good_ad', 'score'],
  properties: {
    text_seen: { type: 'array', items: { type: 'string' } },
    critique: { type: 'string' },
    clear_in_one_second: { type: 'boolean' },
    concrete_promise: { type: 'boolean' },
    photo_shows_subject: { type: 'boolean' },
    looks_ai: { type: 'boolean' },
    ai_tells: { type: 'string' },
    feels_native: { type: 'boolean' },
    stops_the_scroll: { type: 'boolean' },
    text_readable: { type: 'boolean' },
    clickbait: { type: 'boolean' },
    fake_button_or_ui: { type: 'boolean' },
    logo_or_brand: { type: 'boolean' },
    out_of_date: { type: 'boolean' },
    internal_data: { type: 'boolean' },
    good_ad: { type: 'boolean' },
    score: { type: 'number' },
  },
};

// Version of the judge rules, saved with every verdict, so a looser judge can never hide in the log again.
export const JUDGE_VERSION = 'judge-2026-12-03b';

/** The judge's rules. Strict, the same for every format, no excuses for any layout, no "this one passes" reference. */
export function judgeRules(today) {
  return `You are a senior performance marketer who buys Instagram and Facebook ads with your own money. Today is ${today}.
You check one finished ad image for a small free website that wants strangers to tap and read. Be strict: when in doubt, the answer that fails the ad.
text_seen: every piece of text visible anywhere in the image, exactly as written, one item per line (include signs, labels, stamps, small print).
critique: three short sentences, written BEFORE the yes/no answers: what a stranger understands in one second, what works, and the biggest weakness.
clear_in_one_second: true only if one glance tells a stranger the specific thing they get by tapping.
concrete_promise: true only if it promises one concrete useful thing (a plan, a list, a route, a tip, a saving). A bare number or statistic ("Brunch waits: 10-45 min"), a name, a question, or a description of a site is NOT a promise.
photo_shows_subject: true only if the picture clearly shows what the words are about, so it could not be about something else. A generic street, room, empty stage or someone looking at a phone is false.
looks_ai: true if ANYTHING looks AI-made or wrong: garbled or melted artwork or text, odd hands or fingers, impossible objects, an object floating or held impossibly, details that don't match (a stamp, postmark or sign from the wrong place), glossy plastic skin. ai_tells: which, or "".
feels_native: true only if it would look at home in an Instagram feed in 2026. A plain colour bar with a headline stuck above a stock-looking photo, or any look that reads as a dated template, is false.
stops_the_scroll: true only if it would make a stranger stop: a striking, specific, real-looking subject and one bold idea.
text_readable: true if the main words can be read on a phone at a glance.
clickbait: true if it uses mystery, hype, shock, all caps or exclamation marks.
fake_button_or_ui: true if it shows something that pretends to be tappable or a system alert: a drawn button, a play icon, a fake notification banner, a fake app control or keyboard. A plain notes page or chat bubbles shown as a shared screenshot are not buttons.
logo_or_brand: true if a company logo, wordmark or web address appears.
out_of_date: true if, given today's date, the ad promotes an event or season that has passed or is months away, or shows dates that have passed.
internal_data: true if it shows advertiser data that readers should never see: targeting ("within 15 km", ages), test names ("Version B"), click rates.
good_ad: after your critique: would you spend your own money running this exact image today? A critique that names a missing hook, a generic picture or weak stopping power means false.
score: 1 to 10 (information only).`;
}

/** Reads one image with a model that can see. Returns its verdict plus our own text comparison. */
export async function judgeImage({ b64, mime, expected, today = new Date().toISOString().slice(0, 10) }, { key, model, ledger, fetchImpl = fetch }) {
  const price = PRICES[model];
  if (!price) throw new Error(`No price known for ${model}.`);
  ledger.allow(IMAGE_DEFAULTS.worstJudgeUsd);
  const body = {
    model,
    store: false,
    max_output_tokens: 3000,
    reasoning: { effort: 'medium' },
    instructions: judgeRules(today),
    input: [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: 'Check this ad image.' },
          { type: 'input_image', image_url: `data:${mime};base64,${b64}`, detail: 'high' },
        ],
      },
    ],
    text: { format: { type: 'json_schema', name: 'image_verdict', schema: JUDGE_SCHEMA, strict: true } },
  };
  const r = await fetchImpl('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
  const out = await r.json().catch(() => ({}));
  const u = out.usage ?? {};
  const usd = ((u.input_tokens ?? 0) * price[0] + (u.output_tokens ?? 0) * price[1]) / 1e6;
  if (u.input_tokens || u.output_tokens) ledger.record({ provider: 'openai', model, purpose: 'image-judge', usd, input: u.input_tokens ?? 0, output: u.output_tokens ?? 0 });
  if (!r.ok) throw new Error(`The judge failed: OpenAI answered HTTP ${r.status}${out.error?.message ? ` (${String(out.error.message).slice(0, 160)})` : ''}.`);
  const text = (out.output ?? []).filter((i) => i.type === 'message').flatMap((i) => i.content ?? []).find((c) => c.type === 'output_text')?.text;
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error('The judge did not return valid JSON.');
  }
  return { verdict: v, words: compareText(expected, v.text_seen ?? []), usd };
}

const READ_SCHEMA = { type: 'object', additionalProperties: false, required: ['text_seen'], properties: { text_seen: { type: 'array', items: { type: 'string' } } } };

/**
 * The word check without the judge: a model that can see only copies the text in the image, letter by letter
 * (no opinions, no pass/fail), and our own compareText says what is missing, misspelt or extra. About $0.003.
 */
export async function readText({ b64, mime, expected }, { key, model, ledger, fetchImpl = fetch }) {
  const price = PRICES[model];
  if (!price) throw new Error(`No price known for ${model}.`);
  ledger.allow(IMAGE_DEFAULTS.worstJudgeUsd);
  const body = {
    model,
    store: false,
    max_output_tokens: 1500,
    reasoning: { effort: 'low' },
    instructions: 'Copy every piece of text visible anywhere in the image, exactly as it is written, letter by letter, one item per line: include small print, signs, labels, stamps, numbers and stray letters. Do NOT correct spelling, do NOT fix accents, do NOT guess words you cannot read (write what you see). If there is no text, return an empty list.',
    input: [{ role: 'user', content: [{ type: 'input_text', text: 'Copy the text in this image.' }, { type: 'input_image', image_url: `data:${mime};base64,${b64}`, detail: 'high' }] }],
    text: { format: { type: 'json_schema', name: 'text_read', schema: READ_SCHEMA, strict: true } },
  };
  const r = await fetchImpl('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
  const out = await r.json().catch(() => ({}));
  const u = out.usage ?? {};
  const usd = ((u.input_tokens ?? 0) * price[0] + (u.output_tokens ?? 0) * price[1]) / 1e6;
  if (u.input_tokens || u.output_tokens) ledger.record({ provider: 'openai', model, purpose: 'image-read-text', usd, input: u.input_tokens ?? 0, output: u.output_tokens ?? 0 });
  if (!r.ok) throw new Error(`The text check failed: OpenAI answered HTTP ${r.status}.`);
  const text = (out.output ?? []).filter((i) => i.type === 'message').flatMap((i) => i.content ?? []).find((c) => c.type === 'output_text')?.text;
  let seen;
  try {
    seen = JSON.parse(text).text_seen ?? [];
  } catch {
    throw new Error('The text check did not return valid JSON.');
  }
  return { seen, words: compareText(expected, seen), usd };
}

/** Plain-words problems from the text check (empty = every word right, nothing extra). */
export function textProblems(w) {
  const why = [];
  if (w.missing.length) why.push(`missing or misspelt words: ${w.missing.join(', ')}`);
  if (w.invented.length) why.push(`words we did not ask for: ${w.invented.join(', ')}`);
  return why;
}

/** Pass or fail from the verdict, with the reasons in plain words. The rule numbers match docs/ad-image-principles.md. */
export function decide(j) {
  const v = j.verdict;
  const why = [];
  if (j.words.missing.length) why.push(`missing or misspelt words: ${j.words.missing.join(', ')}`);
  if (j.words.invented.length) why.push(`words we did not ask for: ${j.words.invented.join(', ')}`);
  if (!v.clear_in_one_second) why.push('not clear in one second what you get');
  if (!v.concrete_promise) why.push('no concrete promise (a number, name or description is not one)');
  if (!v.photo_shows_subject) why.push('the picture does not show what the words are about');
  if (v.looks_ai) why.push(`looks AI-made${v.ai_tells ? ` (${v.ai_tells})` : ''}`);
  if (!v.feels_native) why.push('looks like a dated template, not a 2026 feed post');
  if (!v.stops_the_scroll) why.push('would not stop the scroll');
  if (!v.text_readable) why.push('the words are hard to read');
  if (v.clickbait) why.push('clickbait');
  if (v.fake_button_or_ui) why.push('a fake button or system message');
  if (v.logo_or_brand) why.push('a logo or web address');
  if (v.out_of_date) why.push('out of date or out of season for today');
  if (v.internal_data) why.push('shows our internal data (targeting, tests, click rates)');
  if (!v.good_ad) why.push(`an ad buyer would not run it${v.critique ? `: ${v.critique}` : ''}`);
  return { pass: why.length === 0, why };
}

// ---------- 2b. one image from OpenAI ----------

export async function generate({ prompt, size, photo }, { key, model, quality, ledger, fetchImpl = fetch }) {
  const p = IMAGE_PRICES[model];
  if (!p) throw new Error(`No price known for ${model}.`);
  ledger.allow(IMAGE_DEFAULTS.worstImageUsd);
  let r;
  if (photo) {
    const form = new FormData();
    form.append('model', model);
    form.append('prompt', prompt);
    form.append('size', size);
    form.append('quality', quality);
    form.append('output_format', 'jpeg');
    form.append('image[]', new Blob([photo.bytes], { type: photo.type }), `article.${photo.type.split('/')[1]}`);
    r = await fetchImpl('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(240_000) });
  } else {
    r = await fetchImpl('https://api.openai.com/v1/images/generations', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, prompt, size, quality, output_format: 'jpeg' }), signal: AbortSignal.timeout(240_000) });
  }
  const out = await r.json().catch(() => ({}));
  const u = out.usage ?? {};
  const d = u.input_tokens_details ?? {};
  const textIn = d.text_tokens ?? (d.image_tokens != null ? (u.input_tokens ?? 0) - d.image_tokens : u.input_tokens ?? 0);
  const usd = (textIn * p.text + (d.image_tokens ?? 0) * p.image + (u.output_tokens ?? 0) * p.out) / 1e6;
  if (u.input_tokens || u.output_tokens) ledger.record({ provider: 'openai', model, purpose: photo ? 'image-edit' : 'image-make', usd, input: u.input_tokens ?? 0, output: u.output_tokens ?? 0 });
  if (!r.ok) throw new Error(`OpenAI answered HTTP ${r.status}${out.error?.message ? `: ${String(out.error.message).slice(0, 200)}` : ''}`);
  const b64 = out.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI returned no image.');
  return { b64, mime: 'image/jpeg', usd };
}

// ---------- the store: our own copy of every image, plus its prompt and verdict ----------

/** Files on disk for now (server/data/images). Swap for Supabase Storage once the database is set up. */
export function createImageStore(dir) {
  const logFile = join(dir, 'images.jsonl');
  return {
    dir,
    save(entry, b64) {
      mkdirSync(dir, { recursive: true });
      const id = randomUUID();
      writeFileSync(join(dir, `${id}.jpg`), Buffer.from(b64, 'base64'));
      appendFileSync(logFile, JSON.stringify({ id, at: new Date().toISOString(), ...entry }) + '\n');
      return id;
    },
    path: (id) => (/^[0-9a-f-]{36}$/.test(id) && existsSync(join(dir, `${id}.jpg`)) ? join(dir, `${id}.jpg`) : null),
    entries: () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
  };
}

// ---------- the whole job ----------

const SCENE_SCHEMA = { type: 'object', additionalProperties: false, required: ['picture'], properties: { picture: { type: 'string' } } };

/** The judge said the picture doesn't show the subject: ask for a new, recognisable one (text only, about $0.0005). */
export async function newScene(concept, article, critique, { llm }) {
  const instructions = `You choose the photo for an Instagram/Facebook ad. The last photo was rejected: ${critique}
Describe, in English, ONE new real-looking photo that a stranger would instantly connect to the subject: a well-known landmark, the venue, a signature object, food or moment of it. Never a real person's face or likeness. Shot on a phone by a visitor. No text, signs or logos in it. One or two sentences.`;
  const input = `Ad words: ${conceptWords(concept).join(' / ')}\nFormat: ${FORMAT_LIBRARY[concept.format]?.name}\nOld photo: ${concept.picture}\nMaterial:\n${clean(article.title)}\n${String(article.text ?? '').slice(0, 3000)}`;
  const res = await llm.complete({ instructions, input, schema: SCENE_SCHEMA, name: 'new_scene', purpose: 'image-scene' });
  return { picture: clean(res.json.picture), usd: res.usd ?? 0 };
}

/**
 * Article in, up to `count` genuinely different ad concepts out, each made once (4:5) and judged.
 * @param {{ kind?: 'article'|'site', title: string, text: string, language: string, url?: string, sample?: boolean, photo?: {ok:boolean, type?:string, bytes?:Buffer, url?:string, reason?:string} }} article
 * @param {{ llm, key: string, ledger, store, fetchImpl?, model?, quality?, judgeModel?, today?: string, count?: number }} deps
 */
export async function makeImages(article, deps) {
  const model = deps.model ?? IMAGE_DEFAULTS.model;
  const quality = deps.quality ?? IMAGE_DEFAULTS.quality;
  const judgeModel = deps.judgeModel ?? IMAGE_DEFAULTS.judgeModel;
  const today = deps.today ?? new Date().toISOString().slice(0, 10);
  const count = deps.count ?? 4;
  // The image judge is OFF unless asked for (deps.judge === true): it was noisy (the same image passed and failed on
  // re-runs, 3 Dec) and the user set it aside. Off = one image per concept, no pass/fail, no paid redo.
  const judging = deps.judge === true;
  const title = clean(article.title);
  const text = String(article.text ?? '').trim();
  if (!title || text.length < 200) throw Object.assign(new Error('The image maker needs the article title and at least 200 characters of its text.'), { httpCode: 400 });
  // Refuse before spending anything if every concept, check and redo could pass the cap.
  deps.ledger.allow(judging ? 2 * count * (IMAGE_DEFAULTS.worstImageUsd + IMAGE_DEFAULTS.worstJudgeUsd) : count * (IMAGE_DEFAULTS.worstImageUsd + IMAGE_DEFAULTS.worstJudgeUsd));

  const language = LANG[article.language] ? article.language : 'en';
  const kind = article.kind === 'site' ? 'site' : 'article';
  const site = siteOf(article.url);
  const voice = deps.voice ?? null;
  const banned = bannedFor(voice);
  const memory = siteMemory(deps.store.entries?.() ?? [], site);
  const planDeps = { llm: deps.llm, planModel: deps.planModel ?? IMAGE_DEFAULTS.planModel, planEffort: deps.planEffort ?? IMAGE_DEFAULTS.planEffort };

  // 1a. Ideas first, no formats in sight (stronger model). Code keeps the most different, least obvious ones.
  const ideaRun = await ideate({ title, text }, { llm: deps.llm, model: deps.ideaModel ?? IMAGE_DEFAULTS.ideaModel, effort: deps.ideaEffort ?? IMAGE_DEFAULTS.ideaEffort }, { today, language: LANG[language], voice, memory });
  let planUsd = ideaRun.usd;
  const { picked, rejected: ideasRejected } = pickIdeas(ideaRun.ideas, { count, articleText: text, recentHooks: memory.hooks });
  if (!picked.length) {
    return { ok: false, plan: { ideas: ideaRun.ideas, ideasRejected, concepts: [], timingProblem: ideaRun.timingProblem, factsUsed: [] }, dropped: [], images: [], usd: planUsd, kind, language, summary: `No usable idea: ${ideasRejected.map((r) => r.why.join('; ')).slice(0, 3).join(' / ') || 'the planner returned none'}. Cost $${planUsd.toFixed(4)}.` };
  }
  // 1b. Code decides the slots (fit / open / random) and a different visual world for each.
  const slots = assignSlots(picked.length, { articleType: ideaRun.articleType, articleText: text, memory, random: deps.random ?? Math.random });

  // 1c. A shape and exact words per idea, then the words checked as text. Rejected ones are re-planned once in the same
  //     slots; still-rejected ones are dropped here, before any image is paid for. Pictures can't fix weak words.
  const first = await planConcepts({ title, text }, planDeps, { today, ideas: picked, slots, voice, language, kind });
  planUsd += first.usd;
  const check = await checkConcepts(first.concepts, article, deps, { today, slots, banned });
  planUsd += check.usd;
  let concepts = first.concepts.map((c, i) => ({ c, check: check.results[i], i }));
  const rejected = concepts.filter((x) => !x.check.pass);
  if (rejected.length) {
    const redo = rejected.map((x, k) => `- slot ${k + 1} was [${x.c.format}] ${conceptWords(x.c).join(' | ') || '(no words)'}: ${x.check.why.join('; ')}. ${x.check.fix}`).join('\n');
    const rIdeas = rejected.map((x) => picked[x.i]);
    const rSlots = rejected.map((x) => slots[x.i]);
    const again = await planConcepts({ title, text }, planDeps, { today, ideas: rIdeas, slots: rSlots, voice, language, kind, redo });
    planUsd += again.usd;
    const check2 = await checkConcepts(again.concepts, article, deps, { today, slots: rSlots, banned });
    planUsd += check2.usd;
    concepts = [...concepts.filter((x) => x.check.pass), ...again.concepts.map((c, k) => ({ c, check: check2.results[k], i: rejected[k].i }))];
  }
  const dropped = concepts.filter((x) => !x.check.pass).map((x) => ({ format: x.c.format, words: conceptWords(x.c), why: x.check.why }));
  const usable = concepts.filter((x) => x.check.pass).map((x) => x.c);
  if (!usable.length) {
    return { ok: false, plan: { concepts: concepts.map((x) => x.c), ideas: ideaRun.ideas, ideasRejected, timingProblem: ideaRun.timingProblem, factsUsed: first.factsUsed }, dropped, images: [], usd: planUsd, kind, language, summary: `No concept had words good enough to pay for a picture (${dropped.map((d) => d.why.join('; ')).join(' / ')}). Cost $${planUsd.toFixed(4)}.` };
  }

  // 2. One image per concept, judged; one redo with the problems named (and a new picture if it was generic).
  const photo = article.photo?.ok ? article.photo : null;
  const base = { title, url: article.url ?? null, sample: !!article.sample };
  const one = async (concept) => {
    const expected = conceptWords(concept);
    let c = concept;
    let prompt = conceptPrompt(c, { fromPhoto: !!photo });
    let usd = 0;
    let last = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      let img = null;
      const meta = () => ({ article: base, site, format: c.format, formatName: shapeOf(c)?.name ?? c.format, shapeLook: c.format === OPEN ? clean(c.shape_look) : undefined, angle: c.angle, layers: c.layers ?? null, voice: voice ? { site: voice.site, builtAt: voice.builtAt, confirmed: !!voice.confirmed } : null, ratio: '4:5', attempt, model, quality, judge: judging ? { model: judgeModel, version: JUDGE_VERSION } : null, prompt, fromPhoto: photo?.url ?? null });
      const card = (extra) => ({ format: c.format, formatName: shapeOf(c)?.name ?? c.format, angle: c.angle, layers: c.layers ?? null, ratio: '4:5', attempt, words: expected, usd, ...extra });
      try {
        img = await generate({ prompt, size: SIZE, photo }, { key: deps.key, model, quality, ledger: deps.ledger, fetchImpl: deps.fetchImpl });
        usd += img.usd;
        if (!judging) {
          // No judge, but the words are still checked (when the image should carry any). No automatic redo:
          // a person sees the problem and decides.
          let rt = null;
          let textError = null;
          if (expected.length) {
            try {
              rt = await readText({ b64: img.b64, mime: img.mime, expected }, { key: deps.key, model: judgeModel, ledger: deps.ledger, fetchImpl: deps.fetchImpl });
              usd += rt.usd;
            } catch (err) {
              if (err?.code === 'cap') throw err;
              textError = String(err?.message ?? err);
            }
          }
          const textOk = rt ? rt.words.ok : expected.length ? null : true;
          const why = rt ? textProblems(rt.words) : textError ? [textError] : [];
          const id = deps.store.save({ ...meta(), judge: null, verdict: null, pass: null, textCheck: rt ? { model: judgeModel, seen: rt.seen, words: rt.words } : textError ? { error: textError } : null, textOk, why, usd: img.usd + (rt?.usd ?? 0) }, img.b64);
          return card({ id, pass: null, textOk, why, critique: '', textSeen: rt?.seen ?? [], score: null, usd });
        }
        const j = await judgeImage({ b64: img.b64, mime: img.mime, expected, today }, { key: deps.key, model: judgeModel, ledger: deps.ledger, fetchImpl: deps.fetchImpl });
        usd += j.usd;
        const d = decide(j);
        const id = deps.store.save({ ...meta(), verdict: j.verdict, words: j.words, pass: d.pass, why: d.why, usd: img.usd + j.usd }, img.b64);
        last = card({ id, pass: d.pass, why: d.why, critique: j.verdict.critique, textSeen: j.verdict.text_seen, score: j.verdict.score, usd });
        if (d.pass || attempt === 2) return last;
        if (!photo && j.verdict.photo_shows_subject === false) {
          const ns = await newScene(c, article, j.verdict.critique || d.why.join('; '), deps);
          usd += ns.usd;
          c = { ...c, picture: ns.picture };
        }
        prompt = `${conceptPrompt(c, { fromPhoto: !!photo })}\nThe last try had these problems, fix them: ${d.why.join('; ')}.`;
      } catch (err) {
        if (err?.code === 'cap') throw err;
        // A paid image is never thrown away: if the judge broke, keep the image (not judged) so a person can still see it.
        const why = [`not judged: ${String(err?.message ?? err)}`];
        const id = img ? deps.store.save({ ...meta(), verdict: null, pass: false, why, usd: img.usd }, img.b64) : null;
        last = card({ id, pass: false, why: img ? why : [String(err?.message ?? err)], critique: '', textSeen: [], score: 0 });
      }
    }
    return last;
  };
  const images = await Promise.all(usable.map(one));
  const usd = planUsd + images.reduce((s, i) => s + i.usd, 0);
  const passed = images.filter((i) => i.pass).length;
  return {
    ok: images.some((i) => i.id),
    plan: { concepts: usable, ideas: ideaRun.ideas, ideasRejected, articleType: ideaRun.articleType, timingProblem: ideaRun.timingProblem, factsUsed: first.factsUsed },
    voice: voiceCheck(usable.flatMap((c) => [c.headline, ...(c.lines ?? []), c.layers?.hook]), voice, { ignore: `${title} ${article.url ?? ''}` }),
    memoryUsed: memory.count,
    dropped,
    kind,
    language,
    model,
    judged: judging,
    judgeModel: judging ? judgeModel : null,
    judgeVersion: judging ? JUDGE_VERSION : null,
    fromPhoto: photo ? photo.url : null,
    photoNote: photo ? null : article.photo?.reason ?? 'no article photo given',
    images,
    usd,
    summary: `${judging ? `${passed} of ${images.length} concepts passed the judge` : `${images.filter((i) => i.id).length} ads made (not judged)${images.some((i) => i.textOk === false) ? `; ${images.filter((i) => i.textOk === false).length} with wrong or extra words` : ''}`}${dropped.length ? `; ${dropped.length} dropped before any picture for weak words` : ''}${images.some((i) => i.attempt > 1) ? '; failures were made again once' : ''}. ${photo ? 'Made from the article photo.' : 'The AI drew the pictures.'} Cost $${usd.toFixed(4)}.`,
  };
}
