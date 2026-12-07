# Ad maker rebuild plan (4 Dec 2026)

Status: PLAN, not built. Combines 7 research / red-team reports run on 4 Dec. Nothing paid was run for this.

## First principles

1. **The idea makes the ad different, not the format.** An ad = who it is for + why they care (angle) + the hook +
   the site's voice + a shape (format) + a visual world. Practitioners (Motion, Dara Denney, Cody Plofker, Meta's
   "creative diversification" guidance as reported by Jon Loomer) agree: swapping a headline is a tweak; a new reader,
   angle or visual world is a new ad.
2. **Formats shape the thinking, they don't cage it.** The format list is shown only AFTER the idea exists, as short
   "moves" with no example wording, shuffled every call. One slot in four may invent a new shape.
3. **Each site sounds like itself.** A voice card built from the site's own words, not from adjectives.
4. **Don't look like an ad.** The one claim repeated in every vertical we found (newsletters, food blogs, local news).
5. **Truth first.** Every visible fact is quoted from the article. No invented people, reviews, founders or quotes.
   No fake buttons, checkboxes or notifications (Meta "non-existent functionality" policy).
6. **People pick; Meta decides.** No AI pass/fail judge. A person picks from options; a small live test decides winners.

## What we found (evidence summary)

| Finding | Evidence |
|---|---|
| 74% of the 129 images so far came from 2 old templates (off-white headline band, postcard) | images.jsonl count |
| The planner used 6 of 12 formats, mostly the first 4 in the list; same article gave the same 4 formats on two days | images.jsonl; `FORMAT_LIBRARY` order, `DIRECTOR_RULES` lookup table |
| One default room: trailing plant, window in a corner, wooden table, beige/sage, soft daylight; nothing at night | 16 images viewed |
| A fixed style paragraph (`REAL`) + safe bans (no faces, no printed props) leave "object on a table by a window" | image-maker.mjs |
| The 12-shape standard in ad-standard.md was never wired in; the code still runs the old list | image-maker.mjs vs ad-standard.md |
| Cheapest planner model at low effort gives the most typical answer | ad-writer.mjs; "Verbalized Sampling" (arXiv 2510.01171) |
| One model writing for all sites makes them sound alike | arXiv 2501.19361 (Jan 2025) |
| Adjective voice guides ("friendly, authentic") fail; real sentences + banned words + limits work | Mailchimp style guide, WordStream, Optimizely |
| gpt-image-2.6 spells short quoted text right almost always; weak spots: extra invented text, small/dense text, accents (untested) | PhotoWorkout, each::labs (Nov 2026), Arena text board |
| Faces now fine; "too pretty / saturated / warm" reads as AI; one-per-concept is outdated (make several, pick) | PhotoWorkout (Nov 2026), CMU Tepper study (Sep 2026), OpenAI 2.6 guide |
| Still true: edits redraw every pixel; AI judges are unreliable; crowded tiny detail melts; don't AI-draw real named places | PhotoWorkout, AUTORATER (WACV 2026), Simon Willison (Apr 2026) |
| Small-operator evidence is thin outside local news and newsletters; for hobby, garden, pets, finance, YouTubers we found nothing usable from 2025-26 | niche research report |

## The design

### 1. Site voice card (once per site, cheap text call, owner confirms)
Read: homepage, About, 5-10 newest posts, image alt text, the site's CSS colours, captions of ~15 site images.
Fields (each must quote evidence from the site; adjective-only fields are rejected):
- voice: point of view, sentence length (measured in code), humour, signature phrases (real, max 8), hobby words,
  local words, banned words (site's + a global AI list), never_does, 3-5 real snippets ("this is us"), 1-2 "not us".
- visual: palette, light, camera feel, typical subjects, who appears (hands / owner / crowds / none), never_show.
- truth: real founder name only if on the site; real quotes only with a URL.
Owner sees a 30-second "Does this sound like you?" card. Thin site: ask 3 short questions instead of guessing.

### 2. Ideas first, no formats (stronger model, one text call)
12-15 ideas, each: a fact quoted from the article, a reader (in readers' own words), awareness level, angle (free text),
hook line, and "how typical is this" (0-1). Code keeps 4 that differ on at least 2 of reader / angle / awareness,
preferring less typical ones, and rejects any too close to this site's recent ads (memory, step 5).

### 3. Then the shape
Formats shown as short moves, no example words, shuffled. Slots: 2 best-fit, 1 random-from-eligible, 1 open
("invent a shape real people post": receipt, ticket stub, whiteboard, margin note...). Open slot obeys the same rules.
Eligible shapes depend on the article type (event, place, how-to, list, object, story).
Library v1 = the 12 in ad-standard.md, plus from the niche research: email/newsletter screenshot, "ugly" big text on
plain background, carousel-style grid of top posts, event poster with clear text order, crowd/atmosphere shot,
before/after pair, quote card (only real quotes with a source). NOT added: fake push notification, fake ChatGPT chat
(Meta bans imitating notifications; AI-chat screenshots imply an endorsement that doesn't exist).
Removed: listicle "1/N" counters, checkboxes, search cursor/suggestions, postcard.

### 4. Visual world, rotated
15-20 named worlds (night street with sodium light, party flash, workbench from above, rainy bus window, harsh midday
sun, close macro, wide outdoors, ...), each setting place + time + light + lens + palette. Code picks by weighted
random, never the same world twice in one batch, avoids the site's recent worlds. The fixed `REAL` paragraph goes.
Allowed again: hands, backs, crowds, motion, faces of non-real people (never presented as the owner or a customer).
Short no-list (logos, extra text, buttons, counters). "Not retouched, not glossy." Fix colour after, only if measured.

### 5. Memory per site
Store the last ~40 concepts (reader, angle, shape, world, hook, subject). Pass the last 10 hooks as "don't echo";
code rejects repeats before any image is paid for. Winners (picked by the owner, later by Meta results) are exempt.

### 6. Make, check, pick
2 images per idea (later: tune). Word read-back on every image with words (built 4 Dec). The person picks.
Real places / artworks: the article's own photo, untouched. Never the edit endpoint on real photos.

### 7. Measure
Every ad is tagged with all its layers (reader, angle, shape, world, voice). Owner picks are logged with a reason
(AI tell / off-voice / wrong words / dull). Later, a small live Meta test per site decides winners by layer.

## Red-team risks we accept or guard against
- More freedom = more weak ads: only 1 of 4 slots is free; clarity over cleverness (Alex Cooper).
- Weak planner fills fields with generic text: code rejects vague values; stronger model for the idea step only.
- Thin sites give thin voices: ask the owner instead of guessing.
- Small budgets make Meta results noise for months: owner side-by-side picks are the near-term test.
- "Entity ID" / similarity thresholds are industry talk, not Meta docs: treat diversity as craft, not a hard rule.

## Build order (free first)
1. Shuffle + remove routing table + remove 1/N, checkboxes, postcard; replace `REAL` with visual worlds; memory. ($0)
2. Ideas-first planner on a stronger model; layer tags; vague-value rejects. (~1 cent per run)
3. Voice card (needs the site's pages; text calls only). (~1-2 cents per site, once)
4. 2 images per idea + pick-and-reason UI.
5. Paid test, after the owner's OK: 2 articles x 4 ideas x 2 images, plus flare vs sunburst on text shapes (~$2).
