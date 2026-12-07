# Image maker ("Make 4 ads")

Generate ads → Meta → "Make 4 ads". Code: `server/image-maker.mjs`, panel: `src/live/ImageMaker.tsx`.
Rewritten 3 Dec 2026 after a zero-context audit. The old design (2 fixed templates: "headline band" and "postcard")
is gone.

## First principles

1. **An ad is a promise to a stranger.** In one second they must see what they get and why it is for them
   ("Where rust hides on a classic car"), not just that a site exists ("Hoboken Local Guide").
2. **Different articles need different shapes.** A tip suits a note or a text thread. A list suits a list cover. A
   surprising fact suits a big number. An event suits a sign in the scene. So the AI picks the format for each article,
   from 12 formats that people who study 2026 feed ads say work (`FORMAT_LIBRARY`; sources in `ad-image-principles.md`).
3. **Look native, not like an advert.** No colour bars, no logos, no glossy AI look, no fake buttons. The picture is the
   real subject (the car, the yarn, the festival field).
4. **Only true words.** Every word on the image comes from the article. Nothing internal (our click rates, "within
   15 km") and nothing out of date.
5. **Check cheap things before paying for expensive things.** Words cost a fraction of a cent; an image costs about
   4 cents. So the words are checked first.
6. **A judge is only as good as its agreement with people.** It is measured on labelled images, never tuned by eye.

## Logic (one click)

1. **Plan (1 AI call).** A "creative director" prompt reads the article and today's date and returns 4 concepts.
   Each has a different format and angle (utility, curiosity, proof, timely, identity, saving), with a headline, up to
   5 short lines, a picture and a layout. It also reports a timing problem (event passed or far away) and the facts it used.
2. **Words check (1 AI call, before any image).** For each concept: is it a concrete promise? Clear to a stranger?
   Anything invented, internal or out of date? Rejected concepts are re-planned once, and if still weak they are
   **dropped with no image made**. If none survive, no money goes on images.
3. **Make (1 image per concept).** gpt-image-2.6-flare, 1024×1280 (4:5, Instagram and Facebook feed). The prompt lists the
   exact words and says "no other words", with no logos, no real people, no fake buttons and no props with printed numbers.
   If a real article photo exists, it is edited instead of drawing a new picture.
4. **Word check (default, 4 Dec).** The judge is OFF by default (`IMAGE_JUDGE=on` turns it back on). Instead, for every
   image that should carry words, a vision model (gpt-6.1-terra, effort low, about $0.003) only copies the text it sees,
   letter by letter, told not to fix spelling. Our own `compareText` then lists missing, misspelt and extra words. Bad
   words show a red "Wrong words" pill; there is no automatic redo (a person decides). If the check itself breaks, the
   image is kept and marked "Words not checked". Images meant to have no words skip the check.
   Why: before this, turning the judge off also turned off the only spelling check (red-team finding, 4 Dec).
5. **Judge (only with `IMAGE_JUDGE=on`).** See below. Then **one redo** with the problems named.
6. Every image is saved with its prompt, verdict, judge version and cost (`server/data/images/images.jsonl`).

## How the judge works

A vision model (gpt-6.1-terra, reasoning medium) acting as a strict senior marketer. It gets **only the image, the
words we asked for, and today's date.** It gets no reference image, no "this format is approved" hint and no "the words
were already approved".
1. It writes every line of text it can read, then a short critique, **before** any verdict.
2. Then it gives yes/no answers: clear in one second? Concrete promise? Picture shows the subject? Looks AI-made (name the
   tell)? Feels native? Would stop the scroll? Readable? Clickbait? Fake button? Logo? Out of date? Internal data?
   Would an ad buyer run it?
3. **Our code decides** (`decide`): any missing or extra word, or any bad yes/no answer, fails the image. The 1–10 score is
   information only.
Version: `JUDGE_VERSION` (now `judge-2026-12-03b`), saved with each verdict so results from different versions are
never mixed.

### Why the old results were wrong (honest record)

Before 3 Dec the judge was shown an approved reference image and told the format was approved. That anchored it toward
passing. In effect I loosened it until images passed. Two claims in the old version of this doc were false:
- "4 of 4 passed after recalibration" (photo trial): the saved log shows all 8 of those images **failed**.
- "27 of 32 passed" (8 sites): it mixed judge versions. The first clean run was 22/32 on first tries.
A blind review by a zero-context agent (17 images) found the old judge passed 3 bad images (a meaningless stat, garbled
paintings, a generic postcard) and failed none of the good ones. Those 17 labels are now the regression set.

### Is the judge right? (`server/judge-calibrate.mjs`)

Re-judges the labelled images (`server/data/judge-labels.json`) with the current judge. It reports separately the good
ones it failed and the bad ones it passed (the dangerous error), and exits with an error if it passes a bad one. Run it
after **any** change to the judge. About $0.01–0.02 per image. The labels come from an AI reviewer, not a person yet:
people's thumbs up/down are the next step (30–100 per kind of failure; Hamel Husain, Eugene Yan).

### Jev (TypeSafe) as the image judge

Built and tested with fakes, but **not run for real yet: there is no `TYPESAFE_API_KEY` in `server/.env.local`.**
- `server/jev-image-judge.mjs` asks Jev 7 yes/no questions about the image (clear in one second, concrete promise,
  shows the subject, looks AI-made, looks like a template, stops the scroll, fake button or logo). It gets back a
  probability for each: ≥ 0.7 means yes, ≤ 0.3 means no, anything between is "unsure".
- Jev's image input is labelled experimental (header `TypeSafe-Danger-Zone-Images`). Its image token cost is unpublished.
  Text costs $0.042 per million input tokens, so it should be far cheaper than the vision model.
- `node server/judge-compare.mjs` runs Jev on the same 17 labels and prints agreement next to the GPT judge
  (old GPT judge baseline: 5 good passed, 9 bad failed, **3 bad passed**, 0 good failed). Jev replaces the GPT judge
  only if it passes no bad ones and fails fewer good ones.

## Tests

- `npm run test:images` and the `server/*.test.mjs` files: 26 tests with fakes (no cost), all passing. They cover:
  photo download safety (no private addresses, redirects checked), the words check, re-plan and drop, internal and
  out-of-date words caught, redo on misread words, new scene for generic pictures, a broken judge still keeps the paid
  image, the spending cap, Jev request shape, sample-content loading.
- **Browser, 3 Dec, KnittingVoices → Meta → Make 4 ads:** 4 different formats shown (story photo, big number, notes,
  list cover) with critiques and the sample warning; no console errors. **1 of 4 passed**, $0.32.
- **Script, 3 Dec, strict judge:** classic cars 1/4 ($0.31), Rock in Rio Lisboa 0/4 ($0.35).
- **My own read of those 12 images:** most look like modern feed posts, not old templates. The judge was right about
  Rock in Rio: it is in June, today is December, so the ads are out of season. It also rightly failed "bring a jacket",
  which gives the tip away with nothing to tap for. **It was probably too strict** on the classic-car "Where rust hides"
  annotated photo ("no reason to tap") and the magnet-tip note ("uneven checkbox lines"), which I think are the best ads
  made so far. Not changed: only people's labels should move the judge.

## Known issues

- **Pass rate is low (2 of 12)** with the strict judge. Part of that is real problems (out of season, giving the tip
  away, AI tells). Part is likely the judge being too harsh. Needs people's labels to tell which.
- **The planner missed the timing problem** for Rock in Rio. Only the image judge caught it, after money was spent.
  The words check should have dropped those concepts.
- AI tells still appear: muddled hands in the background, garbled maps, wrong landmarks (a Seattle-like tower in Lisbon).
  Now prompted against printed props and slide counters (not yet re-tested).
- **Person sites** (a singer, an athlete): we never draw real people, so these need the article's own licensed photo,
  or a decision that a strongly tied place is enough.
- Sample articles are made up. **Never run ads made from them.** Real sites need real articles.
- Images live on the server disk, which Render's free plan wipes on deploy. Planned fix: Supabase storage.
- Google image sizes are not built: Meta only.
- `server/image-maker-trial.mjs` still uses the old API and does not run.

## 4 Dec: new pipeline, first real test

- Steps 1-3 built: ideas first (12-15), code picks 4 different ones, shapes and scenes per slot, voice card from the site's own pages, words checked before pictures, words read back after. No AI judge.
- Tested on Garden Rant (a real blog, read-only, never run) and the knitting sample. 7 ads, all words spelled right. Preview: `/feed-preview.html`.
- Works: 7 different shapes and scenes, hooks in the writer's own words, real-looking light (grey day, night flash, mirror selfie).
- Still off: one ad fell back to the "cosy room" look (soft blur, plant, sofa); one "big words" ad only makes sense to experts; warm lamp light can look too pretty. One idea per image, no pick yet.
- Cost: about $0.04 an image, about $0.15-0.33 a run of 4. Total so far $7.02 of $10.
- Next (not built): 2 images per idea and the owner picks; use real site photos untouched; check sameness across sites.

## 7 Dec: photos only, ideas must explain the article

- Word-only images removed (big words, letter, quote card, article card, ranked list, event poster, notes / chat / email screens). They failed on every site (knitting, Garden Rant, Diamond Geezer) and real winners use photos. Code: `eligibleShapes` returns photo shapes only; an invented ("open") shape must be a photo.
- Ideas step: every idea must sell what the article is mainly about; a stranger must understand it from the hook alone. (Diamond Geezer test: ads were about side facts, e.g. Ruskin's pond, and made no sense.)
- Known gap: the AI still draws real named places (Margaret's Pool). Next: use the article's own photo.

## 7 Dec: Generate ads as 3 steps, and the site voice used everywhere

**Why.** The voice card was hidden inside the image maker, it was used for image ads but not text ads, and nothing showed
whether it was used. The owner could not tell what it did.

**What changed.**
1. **Steps.** The Generate ads window is now: 1 Site voice → 2 Text ads → 3 Image ads (Meta only). Nothing runs by
   itself any more: each step is one click, so the voice is decided before money is spent.
2. **Step 1 in plain words.** The card shows as a table: who is talking, sentence length (counted by code), humour, real
   lines from the site, its own words, what ads will never use, its photos, which pages it was read from and when.
   "Yes, this sounds like the site" confirms it; once confirmed it folds to one line.
3. **"Use it in the ads" switch.** Default on when a card exists. Sent as `useVoice` to both `/api/ai/write-ad` and
   `/api/ai/make-images`; off means the server ignores the card. Cost of using it: about 400 more words a request
   (under $0.001).
4. **Text ads use the voice.** `writeAds(article, { voice })` adds `voiceBrief(card)` to the instructions, with "the
   rules above still win: lengths, policy, no made-up facts".
5. **Proof.** `voiceCheck(texts, card, { ignore })` (ad-creative.mjs) runs on the finished ad words, by code, free:
   which of the site's own words and phrases appear, banned words that slipped in, and sentence length next to the
   site's. Words already in the title or address (a town name) don't count. Both routes return it as `voice`; each
   result shows it ("Written in the site voice (not confirmed) · Uses the site's own words: … · No banned words").

**Known issues.**
- The proof only sees words. A voice can show in tone with none of the site's words; the line says so instead of
  claiming more.
- Voice cards live in `server/data/voices` (git-ignored), so on Render they are wiped by each deploy. Rebuild costs
  about $0.01 a site.
- An unconfirmed card is still used when the switch is on (the result says "not confirmed").
