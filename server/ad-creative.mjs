// The creative layers of an ad, decided in this order (docs/ad-maker-plan.md, 4 Dec 2026):
//   idea (a fact from the article + who it's for + why they care + hook)  ->  shape (format)  ->  visual world.
// Plus the site's own voice card and a memory of what this site already ran, so ads don't repeat.
//
// Why: 74% of our first 129 images came from 2 templates, the planner picked the first formats in a fixed list, the
// same article got the same ads on two days, and every picture landed in one cosy room. Practitioners say the idea
// (reader + angle + visual world) makes ads different, not the format. So formats come AFTER the idea, shuffled,
// with one free slot, and code (not the AI) owns variety: it picks the ideas to keep, the slots and the worlds.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^a-z0-9'\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const tokens = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 2));
/** Word overlap 0..1 (Jaccard). Cheap stand-in for "too similar". */
export function overlap(a, b) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n);
}

// ---------- shapes (formats), v1 ----------
// Each shape is a short "move", no example wording (example words leak into the ads: every list cover said "5 ways to"
// and "1/N"). kind: photo = a real photo (words, if any, physically in the scene or one line on it); screen = a plain
// shared screenshot; graphic = flat design. maxWords: all words on the image together. types: article types it fits.
const ALL = ['event', 'place', 'how_to', 'list', 'object', 'story', 'review', 'site'];
export const SHAPES = {
  story_photo: { name: 'Story photo', kind: 'photo', maxWords: 0, types: ALL, look: 'The single most telling real photo of the story, nothing written on it; the post text carries the words.' },
  headline_photo: { name: 'Line on a photo', kind: 'photo', maxWords: 10, types: ALL, look: 'A real photo with one short line set on it in plain modern type, in a calm part of the picture. No band, no box, no frame.' },
  note_in_scene: { name: 'Note in the scene', kind: 'photo', maxWords: 12, types: ALL, look: 'The words are handwritten on something physically in the scene: a sticky note, a paper sign, a chalkboard, a whiteboard, a label. Ordinary handwriting, not calligraphy.' },
  annotated_photo: { name: 'Marked-up photo', kind: 'photo', maxWords: 12, types: ['how_to', 'object', 'place', 'review'], look: 'A real photo with 2 or 3 rough marker circles or arrows drawn over real areas of it, each with a short handwritten label.' },
  crowd_scene: { name: 'In the crowd', kind: 'photo', maxWords: 8, types: ['event', 'place'], look: 'Taken from inside a group of people at the place, at eye level: backs, shoulders, movement, the thing they came for ahead.' },
  before_after: { name: 'Before / after', kind: 'photo', maxWords: 6, types: ['how_to', 'object', 'place', 'event'], look: 'Two real photos side by side or stacked: the same thing before and after, with at most a tiny label on each.' },
  photo_grid: { name: 'Photo grid', kind: 'photo', maxWords: 10, types: ['list', 'place', 'event', 'review'], look: 'Four real photos in a 2 by 2 grid with thin gaps, each a different item from the article, and one short line across the middle or top.' },
  object_flat: { name: 'One object, plain colour', kind: 'photo', maxWords: 8, types: ['object', 'story', 'how_to', 'review'], look: 'One real object from the story photographed on a plain flat colour backdrop with a real shadow, plenty of empty space, an optional short line.' },
  notes_list: { name: 'Notes list', kind: 'screen', maxWords: 30, types: ['list', 'how_to', 'place', 'review', 'event'], look: 'A plain shared notes page: a short title and a few typed lines with dashes, the bottom cut off. Generic, no app name.' },
  text_thread: { name: 'Text chat', kind: 'screen', maxWords: 35, types: ['story', 'place', 'event', 'how_to', 'review'], look: 'A plain shared chat between two friends: 3 to 5 short bubbles, neutral colours, no tails, no names. The friends talk about the reader’s situation, never praise the site.' },
  email_peek: { name: 'Newsletter peek', kind: 'screen', maxWords: 30, types: ALL, look: 'The top of a plain email newsletter as read on a phone: a subject line and the first two or three sentences, cut off. No inbox, no app, no buttons.' },
  article_card: { name: 'Article card', kind: 'graphic', maxWords: 25, types: ['story', 'review', 'how_to'], look: 'Looks like the top of the real article page: a small section label, the article’s REAL title in a serif, one standfirst line, a photo below.' },
  ranked_list: { name: 'Tested and ranked', kind: 'graphic', maxWords: 25, types: ['review', 'list'], look: 'A short ranked list from the article (what was tried and what came first), plain type on paper texture or a plain colour.' },
  big_text_plain: { name: 'Big plain words', kind: 'graphic', maxWords: 14, types: ALL, look: 'Big plain words on a flat colour, nothing else, slightly rough like a quick phone edit, not a designed poster.' },
  event_poster: { name: 'Event poster', kind: 'graphic', maxWords: 18, types: ['event'], look: 'A plain event poster: the name first, then the date and place, then one picture of the event, then at most 3 short items.' },
  letter: { name: 'Short letter', kind: 'graphic', maxWords: 40, types: ['story', 'place', 'how_to'], look: 'A short note from the site’s writer in their own voice on plain paper, typed or handwritten. Only the writer, never an invented reader or customer.' },
  quote_card: { name: 'Quote card', kind: 'graphic', maxWords: 25, types: ALL, needsQuote: true, look: 'One quote, word for word from the article, with who said it, on a plain colour.' },
};
export const SHAPE_IDS = Object.keys(SHAPES);
export const OPEN = 'open';

/** Shapes that fit this article type (quote_card only when the article has a real quote). */
export function eligibleShapes(articleType, { articleText = '', avoid = [] } = {}) {
  const t = ALL.includes(articleType) ? articleType : 'story';
  const hasQuote = /["“«][^"”»]{25,}["”»]/.test(articleText);
  // Photos only (user, 7 Dec): images that are just words (cards, letters, notes screens) read as ads and kept failing.
  return SHAPE_IDS.filter((id) => SHAPES[id].kind === 'photo' && SHAPES[id].types.includes(t) && (!SHAPES[id].needsQuote || hasQuote) && !avoid.includes(id));
}

// ---------- visual worlds ----------
// Each one fixes place, time, light, lens and colour so pictures stop landing in the same cosy room. Short and
// physical (light source and direction), no mood words. Screens and flat graphics don't get one.
export const WORLDS = {
  overcast_out: 'Outdoors on an overcast day: flat even light from a grey sky, muted colours, damp ground.',
  harsh_noon: 'Outdoors at midday in hard sun: short dark shadows straight down, bright highlights, a slightly washed-out sky.',
  night_streetlamp: 'At night under orange street lamps: deep shadows, pools of light, some phone-camera noise.',
  flash_dark: 'Indoors or outside after dark, lit by the phone’s direct flash: bright foreground, hard shadow just behind, dark background.',
  top_down_bench: 'Seen from straight above on a work surface, the light from one side, real clutter cut off at the edges of the frame.',
  rain_window: 'Through a window streaked with rain, the inside dim, the outside soft and grey.',
  ceiling_light: 'Indoors under a plain overhead ceiling light in the evening, slightly cool, ordinary room, nothing styled.',
  on_the_move: 'From inside a car, bus or train: part of the window frame in shot, the light coming through the glass.',
  close_up: 'Very close up: one part of the subject fills the frame, real texture and small flaws visible, the background gone soft.',
  wide_outdoors: 'Wide, outdoors: the subject small in a big street, field or coast, lots of sky or ground, eye level.',
  eye_level_people: 'At eye level among people: backs and shoulders in the foreground, a little motion blur, daylight.',
  counter_mixed: 'On a shop or café counter: everyday things around, mixed light from the room and the door.',
  garage_bulb: 'In a garage, shed or workshop under one bare bulb: tools and boxes in the shadows behind.',
  quiet_hall: 'In a quiet public room or hall: cool even light from high windows, a hard shiny floor, plenty of space.',
  cold_morning: 'Early on a cold morning: low pale sun from the side, long shadows, breath or mist in the air.',
  held_up: 'Held up in one hand in front of the real place, the hand and sleeve in the corner, the place behind a little out of focus.',
  lamp_evening: 'In the evening indoors by one lamp: warm pool of light, dark corners, nothing else lit.',
  bright_shade: 'Outdoors in open shade on a sunny day: soft light, clean colours, bright sun visible beyond the shade.',
};
export const WORLD_IDS = Object.keys(WORLDS);

// ---------- memory: what this site already ran ----------

/** The site key for an article or page address ("" if none). */
export function siteOf(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/** The last `n` concepts this site ran (from the image store), newest last. */
export function siteMemory(entries, site, n = 40) {
  if (!site) return { shapes: [], worlds: [], hooks: [], count: 0 };
  const mine = entries.filter((e) => e.site === site && e.attempt === 1 && e.layers).slice(-n);
  return {
    shapes: mine.map((e) => e.format),
    worlds: mine.map((e) => e.layers.world).filter(Boolean),
    hooks: mine.map((e) => e.layers.hook).filter(Boolean),
    count: mine.length,
  };
}

/** Shapes used 3+ times in this site's last 12 ads: rested for now. */
export function overusedShapes(memory) {
  const counts = {};
  for (const s of memory.shapes.slice(-12)) counts[s] = (counts[s] ?? 0) + 1;
  return Object.keys(counts).filter((s) => counts[s] >= 3);
}

// ---------- the site voice card ----------
// Adjectives ("friendly, authentic") don't steer a model; real sentences, banned words and limits do. Every voice
// field must quote the site; code drops any quote not found in the site's own text and measures sentence length itself.

export const GLOBAL_BANNED = ['unlock', 'elevate', 'seamless', 'delve', 'journey', 'game-changer', 'game changer', 'must-see', 'hidden gem', 'look no further', 'unleash', 'embark', 'curated', 'ultimate guide', 'say goodbye'];

const VOICE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['pov', 'humour', 'signature_phrases', 'hobby_words', 'local_words', 'banned', 'never_does', 'examples_on', 'examples_off', 'visual', 'questions_for_owner'],
  properties: {
    pov: { type: 'string', enum: ['I', 'we', 'you', 'mixed'] },
    humour: { type: 'object', additionalProperties: false, required: ['kind', 'evidence'], properties: { kind: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } } } },
    signature_phrases: { type: 'array', items: { type: 'string' } },
    hobby_words: { type: 'array', items: { type: 'string' } },
    local_words: { type: 'array', items: { type: 'string' } },
    banned: { type: 'array', items: { type: 'string' } },
    never_does: { type: 'array', items: { type: 'string' } },
    examples_on: { type: 'array', items: { type: 'string' } },
    examples_off: { type: 'array', items: { type: 'string' } },
    visual: {
      type: 'object',
      additionalProperties: false,
      required: ['known', 'subjects', 'people', 'light', 'never_show'],
      properties: {
        known: { type: 'boolean' },
        subjects: { type: 'array', items: { type: 'string' } },
        people: { type: 'string' },
        light: { type: 'string' },
        never_show: { type: 'array', items: { type: 'string' } },
      },
    },
    questions_for_owner: { type: 'array', items: { type: 'string' } },
  },
};

const VOICE_RULES = `You describe how one small website writes, so ads for it can sound like the site and not like an AI.
Work ONLY from the pages given. Never describe the voice with adjectives alone: every claim needs words copied from the pages.
- pov: who usually speaks.
- humour: kind ("none" if none) and 0-3 short evidence quotes copied exactly from the pages.
- signature_phrases: up to 8 short phrases the site really uses, copied exactly.
- hobby_words: jargon or inside words of the topic the site uses, copied exactly. local_words: place names or dialect, copied exactly.
- banned: words or styles the site clearly never uses that ad copy often does (only if the pages make it clear).
- never_does: up to 5 things the site never does (e.g. hard sell, exclamation marks, emoji), only if clear.
- examples_on: 3 to 5 sentences copied EXACTLY from the pages that sound most like the site (each under 60 words).
- examples_off: 1 or 2 sentences YOU write that say the same as an example_on but in generic ad-speak, to show what is NOT this site.
- visual: what the site's own photos show, only from the photo descriptions given: kinds of subjects (e.g. "close-ups of flowers in a home garden"), how people appear (e.g. "hands only", "the writer from behind", "none"), the light. NEVER name a person. If the descriptions are too few or too vague to tell (file names, plant codes), known=false and leave the lists empty and the strings "".
- questions_for_owner: up to 3 short questions where the pages were too thin to tell (e.g. "Do you write as I or we?").`;

/** Average and longest sentence length (words), measured by code, not the AI. */
export function sentenceStats(text) {
  const sentences = String(text ?? '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim().split(/\s+/).filter(Boolean).length)
    .filter((n) => n >= 3);
  if (!sentences.length) return { avg: 0, max: 0 };
  const sorted = [...sentences].sort((a, b) => a - b);
  return { avg: Math.round(sentences.reduce((a, b) => a + b, 0) / sentences.length), max: sorted[Math.floor(sorted.length * 0.9)] };
}

/** Keeps only quotes that really appear in the site's text. */
function quotedOnly(list, corpus, max) {
  const c = norm(corpus);
  return (list ?? []).map(clean).filter((q) => q && norm(q).length >= 3 && c.includes(norm(q))).slice(0, max);
}

/**
 * Builds a voice card from the site's own pages. pages: [{ title, text, url, kind: 'home'|'about'|'post' }];
 * photos: optional short descriptions of the site's own photos (alt text, captions). One text call.
 */
const decode = (s) =>
  String(s ?? '')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
/** Photo notes worth showing the model: real words, not file names or codes. */
export const usefulPhotoNotes = (notes) => [...new Set(notes.map((n) => clean(decode(n))))].filter((n) => n.split(' ').length >= 3 && !/\.(jpe?g|png|webp)\b|^(img|dsc|image)[-_ ]?\d/i.test(n));

export async function buildVoiceCard({ site, pages, photos: rawPhotos = [], sample = false }, { llm, model, effort }) {
  const photos = usefulPhotoNotes(rawPhotos);
  const corpus = pages.map((p) => `${p.title ?? ''}\n${p.text ?? ''}`).join('\n\n');
  if (corpus.trim().length < 400) throw Object.assign(new Error('Too little text on the site to describe its voice (need at least a few hundred words).'), { httpCode: 400 });
  const input = [
    ...pages.map((p) => `--- ${p.kind ?? 'page'}: ${clean(p.title)} (${p.url ?? ''})\n${String(p.text ?? '').slice(0, 3500)}`),
    photos.length ? `--- The site's own photos (alt text and captions):\n${photos.slice(0, 20).map((d) => `- ${clean(d)}`).join('\n')}` : '--- No photo descriptions were given.',
  ].join('\n\n');
  const res = await llm.complete({ instructions: VOICE_RULES, input, schema: VOICE_SCHEMA, name: 'voice_card', purpose: 'voice-card', model, effort });
  const v = res.json;
  const card = {
    site,
    builtAt: new Date().toISOString(),
    source: sample ? 'sample' : 'site',
    pages: pages.map((p) => p.url).filter(Boolean),
    confirmed: false,
    pov: v.pov,
    sentence: sentenceStats(corpus),
    humour: { kind: clean(v.humour?.kind) || 'none', evidence: quotedOnly(v.humour?.evidence, corpus, 3) },
    signature_phrases: quotedOnly(v.signature_phrases, corpus, 8),
    hobby_words: quotedOnly(v.hobby_words, corpus, 15),
    local_words: quotedOnly(v.local_words, corpus, 15),
    banned: (v.banned ?? []).map(clean).filter(Boolean).slice(0, 15),
    never_does: (v.never_does ?? []).map(clean).filter(Boolean).slice(0, 5),
    examples_on: quotedOnly(v.examples_on, corpus, 5),
    examples_off: (v.examples_off ?? []).map(clean).filter(Boolean).slice(0, 2),
    visual: v.visual?.known && photos.length >= 5 ? { known: true, subjects: (v.visual.subjects ?? []).map(clean).slice(0, 6), people: clean(v.visual.people), light: clean(v.visual.light), never_show: (v.visual.never_show ?? []).map(clean).slice(0, 6) } : { known: false, subjects: [], people: '', light: '', never_show: [] },
    questions: (v.questions_for_owner ?? []).map(clean).filter(Boolean).slice(0, 3),
  };
  const dropped = (v.examples_on ?? []).length - card.examples_on.length;
  card.warnings = [
    ...(card.examples_on.length < 2 ? ['fewer than 2 real example sentences: the voice is thin, ask the owner'] : []),
    ...(dropped > 0 ? [`${dropped} example sentence(s) were not found word for word on the site and were dropped`] : []),
    ...(!card.visual.known ? ['no photos read: the picture style is not known yet'] : []),
    ...(sample ? ['built from made-up sample text, so it describes an AI-written voice'] : []),
  ];
  return { card, usd: res.usd ?? 0 };
}

/** The voice card as instructions for the planner (empty string if none). */
export function voiceBrief(card) {
  if (!card) return '';
  const lines = [
    `This site's voice (${card.confirmed ? 'confirmed by the owner' : 'not yet confirmed by the owner'}). Write like it, not like an ad:`,
    `- Speaks as: ${card.pov}. Sentences about ${card.sentence?.avg || '?'} words, rarely over ${card.sentence?.max || '?'}.`,
    card.humour?.kind && card.humour.kind !== 'none' ? `- Humour: ${card.humour.kind}${card.humour.evidence?.length ? ` (e.g. "${card.humour.evidence[0]}")` : ''}.` : '- No jokes.',
    card.examples_on?.length ? `- Sounds like this (real sentences from the site):\n${card.examples_on.map((e) => `  "${e}"`).join('\n')}` : '',
    card.examples_off?.length ? `- NOT like this:\n${card.examples_off.map((e) => `  "${e}"`).join('\n')}` : '',
    card.signature_phrases?.length ? `- Its own phrases (use at most one, only if it fits): ${card.signature_phrases.join('; ')}` : '',
    card.hobby_words?.length || card.local_words?.length ? `- Its words: ${[...(card.hobby_words ?? []), ...(card.local_words ?? [])].join(', ')}` : '',
    card.never_does?.length ? `- Never: ${card.never_does.join('; ')}` : '',
    card.owner_notes ? `- The owner says: ${card.owner_notes}` : '',
    card.visual?.known ? `- Its own photos show: ${card.visual.subjects.join(', ')}; people: ${card.visual.people || 'not clear'}; never show: ${card.visual.never_show.join(', ') || 'nothing noted'}.` : '',
  ];
  return lines.filter(Boolean).join('\n');
}

/** Banned words for this site (its own + the global AI list), lower case. */
export function bannedFor(card) {
  return [...new Set([...GLOBAL_BANNED, ...(card?.banned ?? [])].map((w) => w.toLowerCase()))];
}

/**
 * Proof the voice was used, measured by code (no AI, no cost): which of the site's own words and phrases the ad
 * text uses, whether any banned word slipped in, and sentence length next to the site's. `texts` = the ad's words.
 */
export function voiceCheck(texts, card, { ignore = '' } = {}) {
  if (!card) return null;
  // Words already in the title or address (a town, the site name) prove nothing about the voice.
  const plain = String(ignore).toLowerCase();
  const all = texts.map((t) => String(t ?? '').trim()).filter(Boolean).join('\n');
  const low = all.toLowerCase();
  const esc = (w) => w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const has = (w) => !!w && new RegExp(`(^|[^\\p{L}])${esc(w)}($|[^\\p{L}])`, 'u').test(low);
  const words = [...new Set([...(card.hobby_words ?? []), ...(card.local_words ?? [])])].filter((w) => has(w) && !plain.includes(w.toLowerCase()));
  const phrases = (card.signature_phrases ?? []).filter(has);
  const banned = bannedFor(card).filter(has);
  const stats = sentenceStats(all);
  return { site: card.site, confirmed: !!card.confirmed, builtAt: card.builtAt, source: card.source, words, phrases, banned, sentenceAvg: stats.avg, siteSentenceAvg: card.sentence?.avg ?? null };
}

/** Voice cards on disk, one JSON file per site (server/data/voices). */
export function createVoiceStore(dir) {
  const file = (site) => join(dir, `${site.replace(/[^a-z0-9.-]/gi, '_')}.json`);
  return {
    get(site) {
      if (!site || !existsSync(file(site))) return null;
      try {
        return JSON.parse(readFileSync(file(site), 'utf8'));
      } catch {
        return null;
      }
    },
    save(card) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file(card.site), JSON.stringify(card, null, 2));
      return card;
    },
  };
}

// ---------- ideas first (no formats in sight) ----------

export const AWARENESS = ['unaware', 'problem_aware', 'solution_aware'];
const IDEAS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['article_type', 'timing_problem', 'ideas'],
  properties: {
    article_type: { type: 'string', enum: ALL },
    timing_problem: { type: 'string' },
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['fact_quote', 'reader', 'awareness', 'angle', 'hook', 'pull', 'typicality'],
        properties: {
          fact_quote: { type: 'string' },
          reader: { type: 'string' },
          awareness: { type: 'string', enum: AWARENESS },
          angle: { type: 'string' },
          hook: { type: 'string' },
          pull: { type: 'number' },
          typicality: { type: 'number' },
        },
      },
    },
  },
};

/**
 * One call (a stronger model) writes 12-15 ad ideas for the article, with no formats in sight. Each idea rests on a
 * sentence copied from the article. `typicality`: how obvious the idea is (0 = surprising, 1 = what anyone would do).
 */
export async function ideate(article, { llm, model, effort }, { today, language, voice = null, memory = null, n = 14 }) {
  const recent = memory?.hooks?.slice(-10) ?? [];
  const instructions = `You find ad ideas for one article from a small free website. Strangers scrolling Instagram or Facebook will see the ad; they have never heard of the site. Today is ${today}.
Write ${n} ideas that are genuinely DIFFERENT from each other: different readers, different reasons to care, different hooks. Do not think about ad formats or pictures yet.
Every idea must sell what the article is mainly about (its main promise, story or answer), seen from a different reader or reason. A stranger who reads only the hook must understand what the article is and what they get by tapping. Side details, trivia and names they don't know are not ideas.
For each idea:
- fact_quote: one sentence or phrase copied EXACTLY from the article that the idea rests on (word for word).
- reader: who exactly this is for, in a few plain words they would use about themselves (not marketing words like "enthusiasts" or "busy professionals").
- awareness: unaware (doesn't know they care yet) / problem_aware (knows the problem) / solution_aware (looking for exactly this).
- angle: why this reader would care, in one plain sentence.
- hook: the first words they would see, in ${language}. It must make this reader want to tap: a question they want answered, a surprise, a specific promise, or the start of a story they want the end of. A topic label ("Profusion zinnias in windy pots") is NOT a hook. Specific, few words, the reader's own language, in the site's voice. No clickbait, no hype, no exclamation marks, no emoji, no em dashes, no "Not X. Y." or "No X, no Y, just Z" patterns, no three-beat slogans.
- pull: 0 to 1, how strongly this reader would want to tap to read the article (1 = they must know; 0 = a side detail they won't care about). Ideas about side details of the article score low.
- typicality: 0 to 1, how obvious this idea is (1 = what every ad for this would say).
Rules: only facts in the article (no invented numbers, dates, places, prices, people or reader counts). Never an invented customer, reader, review or quote. Never a death, illness, accident, crime or disaster as the hook.
article_type: event, place, how_to, list, object, story, review (or site when there is no article).
timing_problem: "" if fine for today, else one sentence (an event that has passed or is months away).
${recent.length ? `This site already ran these hooks; don't echo them:\n${recent.map((h) => `- ${h}`).join('\n')}` : ''}
${voiceBrief(voice)}`;
  const input = `Article title: ${clean(article.title)}\nArticle text:\n${String(article.text ?? '').slice(0, 7000)}`;
  const res = await llm.complete({ instructions, input, schema: IDEAS_SCHEMA, name: 'ad_ideas', purpose: 'image-ideas', model, effort });
  const ideas = (res.json.ideas ?? []).map((x) => ({ factQuote: clean(x.fact_quote), reader: clean(x.reader), awareness: AWARENESS.includes(x.awareness) ? x.awareness : 'unaware', angle: clean(x.angle), hook: clean(x.hook), pull: Math.max(0, Math.min(1, Number(x.pull) || 0.5)), typicality: Math.max(0, Math.min(1, Number(x.typicality) || 0.5)) }));
  return { ideas, articleType: res.json.article_type ?? 'story', timingProblem: clean(res.json.timing_problem), usd: res.usd ?? 0 };
}

/** Why code would refuse one idea (empty = fine). */
export function ideaProblems(idea, { articleText, recentHooks = [] }) {
  const out = [];
  const quoteWords = [...tokens(idea.factQuote)];
  const text = tokens(articleText);
  if (quoteWords.length < 2) out.push('no fact quoted from the article');
  else if (quoteWords.filter((w) => text.has(w)).length / quoteWords.length < 0.85) out.push('its fact is not in the article');
  if (!idea.hook) out.push('no hook');
  if (/[—]/.test(idea.hook)) out.push('em dash in the hook');
  const echo = recentHooks.find((h) => overlap(h, idea.hook) >= 0.5);
  if (echo) out.push(`repeats a recent hook ("${echo}")`);
  return out;
}

const differentOn = (a, b) => (overlap(a.reader, b.reader) < 0.5 ? 1 : 0) + (overlap(a.angle, b.angle) < 0.5 ? 1 : 0) + (a.awareness !== b.awareness ? 1 : 0);

/** How good an idea is to make: pull first, a bonus for being less obvious. (Least-obvious alone picked side details: 4 Dec test.) */
export const ideaScore = (i) => (i.pull ?? 0.5) - 0.5 * (i.typicality ?? 0.5);

/**
 * Code picks the `count` ideas to make: valid ones with real pull (>= 0.5 when there are enough), best score first,
 * each different from those already picked on at least 2 of reader / angle / awareness (relaxed to 1, then 0).
 */
export function pickIdeas(ideas, { count = 4, articleText, recentHooks = [] }) {
  const valid = ideas.map((idea) => ({ idea, why: ideaProblems(idea, { articleText, recentHooks }) }));
  const okAll = valid.filter((x) => !x.why.length).map((x) => x.idea);
  const strong = okAll.filter((i) => (i.pull ?? 0.5) >= 0.5);
  const ok = (strong.length >= count ? strong : okAll).sort((a, b) => ideaScore(b) - ideaScore(a));
  const picked = [];
  for (const need of [2, 1, 0]) {
    for (const idea of ok) {
      if (picked.length >= count) break;
      if (picked.includes(idea)) continue;
      if (picked.every((p) => differentOn(p, idea) >= need && overlap(p.hook, idea.hook) < 0.5)) picked.push(idea);
    }
  }
  return { picked, rejected: valid.filter((x) => x.why.length).map((x) => ({ hook: x.idea.hook, why: x.why })) };
}

// ---------- slots and worlds (code decides, with a random source so tests can fix it) ----------

const shuffle = (arr, random) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/**
 * For each picked idea: a slot and a visual world.
 *   fit    = the planner picks the best-fitting shape from the (shuffled) eligible list
 *   random = code picks one eligible shape at random
 *   open   = the planner may invent a shape real people post
 * Order for 4: fit, open, random, fit. Worlds: 3 options per slot (the planner picks the one where the subject would
 * really be photographed; one forced world gave "a birdbath seen from a car window"), no option shared between
 * slots when there are enough, avoiding the site's last 8.
 */
export function assignSlots(count, { articleType, articleText = '', memory = { shapes: [], worlds: [] }, random = Math.random }) {
  const kinds = ['fit', 'open', 'random', 'fit'].slice(0, Math.max(1, count));
  while (kinds.length < count) kinds.push('fit');
  const rested = overusedShapes(memory);
  let eligible = eligibleShapes(articleType, { articleText, avoid: rested });
  if (eligible.length < 3) eligible = eligibleShapes(articleType, { articleText });
  const recentWorlds = new Set(memory.worlds.slice(-8));
  const worldPool = shuffle(WORLD_IDS.filter((w) => !recentWorlds.has(w)), random);
  const worlds = worldPool.length >= 3 * count ? worldPool : [...worldPool, ...shuffle(WORLD_IDS.filter((w) => recentWorlds.has(w)), random)];
  const randomPick = shuffle(eligible, random)[0];
  return kinds.map((kind, i) => ({
    kind,
    shape: kind === 'random' ? randomPick : null,
    choices: kind === 'fit' ? shuffle(eligible.length > 2 ? eligible.filter((s) => s !== randomPick) : eligible, random) : [],
    worlds: [0, 1, 2].map((k) => worlds[(i * 3 + k) % worlds.length]),
  }));
}
