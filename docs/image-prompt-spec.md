# Image prompt spec for gpt-image-2.6-flare (draft, 4 Dec 2026)

This spec says how to write the image request for each format in `docs/ad-standard.md`. It is written for
`gpt-image-2.6-flare` (quality `medium`, 1024x1280, jpeg) and sits under the ad standard: it does not change which
formats exist, only how we ask for them. No images were generated to write it. Every claim is marked with its source
and how sure we are, and section 5 is the test that will confirm or kill it.

Sources:
- **[OAI-26]** OpenAI, *GPT Image 2.6 prompting guide*: https://developers.openai.com/api/docs/guides/image-prompting
  (covers `gpt-image-2.6-flare` and `-sunburst`; read 4 Dec 2026).
- **[OAI-CB]** OpenAI Cookbook, *GPT Image Generation Models Prompting Guide*:
  https://developers.openai.com/cookbook/examples/multimodal/image-gen-models-prompting-guide (its fundamentals match [OAI-26]).
- **[OAI-15]** OpenAI Cookbook, *gpt-image-1.5 prompting guide*:
  https://developers.openai.com/cookbook/examples/multimodal/image-gen-1.5-prompting_guide (has the clearest
  photorealism section; written for an older model of the same family).
- **[OURS]** Our own observation from `server/data/images/` (about 130 images, 3–4 Dec 2026). The IDs are given so anyone can look.

---

## The headline rule

> **Real, imperfect things, but imperfect in the human way, not the AI way.** (the user, 4 Dec 2026)

Every other rule in this spec serves this one.

| HUMAN imperfection: **ask for it** | AI imperfection: **design it out** |
|---|---|
| Framing slightly crooked (1–3°), subject off-centre | Straight lines that warp or bend (door edges, sills, chrome trim) |
| A thumb tip or a bag strap soft at one corner | Extra, fused or missing fingers; hands melting into objects |
| Uneven exposure: one side darker, a blown-out highlight on chrome or a window | Light from several directions at once; shadows that disagree; the even, shadowless "glow" |
| Mild motion blur on one moving hand (one big simple action only) | Smeared or muddled people and hands in the background |
| Real wear: chipped paint, a stone chip, pilled wool, a coffee ring, a creased towel | Melted or merged textures: stitches running into each other, laces fused, yarn that goes nowhere |
| Everyday clutter that belongs there (a dry leaf on the drive, a stray fibre on the floor) | Garbled pseudo-text on props: tape measures, maps, tyres, labels, plates |
| A maker's honest flaw: a slightly uneven neckband, a dropped stitch a real knitter would make | Impossible physics: needles inside a finished neckline, objects passing through each other |
| Fine phone noise in the shadows, slightly cool overcast colour | Generic perfection: pristine surfaces, warm yellow cast, HDR, creamy bokeh |

**How to get the left column without the right** (each rule is expanded in §1):
1. **Keep the scene physically simple and plausible:** one subject, at most 2 supporting objects, all at rest. (P2, 1c)
2. **Describe one clear real moment** in one physical state that could exist. (P2)
3. **Ask for the human flaws by name** (row by row from the left column); never write "imperfect" or "candid" alone. (R4, R10, R11)
4. **No fine repeating texture close up unless it IS the subject.** If knitting is the subject, show a large flat
   area of plain stocking stitch, not cables, needle joints or working yarn. (1c)
5. **Hands: none, or one hand doing one big simple action** (resting on, holding up flat, pressing a sticky note).
   Never fine work, never in the background. (1c)
6. **No readable props.** Anything that naturally carries print is left out or turned away. (1c)
7. **One named light source,** so all the shadows agree. (R3, R8)
8. **Straight-edged man-made objects** (car sills, door frames) go along one dominant line, with no complex
   perspective crossings. (OURS, Medium)

---

## 0. Why the current prompts make "AI slop" (diagnosis)

Each point is from looking at the images and their prompts **[OURS]**.

1. **The prompt describes a feeling and leaves every visual choice to the model.** The `REAL` string ("candid and
   slightly imperfect, natural light… real textures. It must not look AI-made or like a stock photo") has no visual
   content, so it is the same for every image. With nothing concrete to follow, the model falls back on its strongest
   prior for "knitting photo": a beige chunky jumper, a ball of yarn, wooden needles, a pothos plant, a wooden table
   and soft window light. That happened in `b584866b`, `88f864cd` and `1f5ebdac`, which are nearly the same picture,
   and it is exactly the Pinterest/stock look. [OAI-26] says the same thing: describe visible details (materials,
   light, colour, framing) instead of mood words.
2. **The planner's `picture` reads like a stock caption that lists props.** "A chunky handmade jumper taking shape
   beside a ball of yarn and knitting needles on a home sofa, soft daylight" is a flat-lay recipe. It also asks for an
   impossible state: a finished jumper that is still on the needles. The model drew needles pushed through a finished
   neckline (`1f5ebdac`, `c0e4a1d9`). **Ask for one physical state that could exist.**
3. **Specific requests in the picture beat the general ban.** The picture asked for "a tape measure" and a later line
   said "leave out props with printed marks". The tape measure appeared, with garbled numbers (`88f864cd`, `a0c7a390`,
   `85910e21`). A map appeared the same way (`3cc85202`), and "other knitters' hands working in the background" led
   to muddled fingers (`03519cc3`). **The planner must not name risky things at all; a ban cannot undo a request.**
4. **The format and the picture contradict each other.** The notes_app prompt said "a notes page photographed… placed
   over a softly blurred close-up of a classic car". The model made a paper card held by a thumb in front of a car
   (`92929ccd`): neither a screenshot nor a photo. **Screen formats must not have a photo field.**
5. **Text placement is left to "a calm area".** The model usually centres a white text stack over the subject
   (`03519cc3`'s "2" covers the jumper; `b584866b`'s lines sit on the jumper's chest). Three or four stacked lines in
   two sizes, centred over a cosy photo, *is* the template look.
6. **Unnamed places produce the wrong landmark.** "An outdoor concert venue" for a Lisbon festival produced a tower
   like the Space Needle (`066dbf03`). Naming the real bridge produced a crowd and a map (`3cc85202`).
7. **The retry prompt adds the judge's essay** ("would not stop the scroll; an ad buyer would not run it: A stranger
   sees…"). That puts words like "ad", "stranger" and "scroll" into the image request and gives no visual instruction.
   [OAI-26] says to iterate with one change at a time and to restate the critical constraints.
8. **Contradictions and boilerplate in the code** (a separate code audit, which confirms points 1 and 4):
   - The prompt opens with "Instagram and Facebook feed ad", which primes the ad-template look.
   - The `REAL` "shot on a phone" clause is added to *every* format, screenshots included. That is why notes_app keeps
     coming out as printed paper on an object.
   - `FORMAT_LIBRARY.listicle_cover` asks for a "1/N" counter, while `conceptPrompt` bans counters, so the model got both
     (`1f5ebdac` shows "1/6").
   - An on-image call to action ("Free pattern download") appears on nearly every concept, which makes each one read as
     an ad, against ad-standard rule 6.
9. **What the two good demos did instead:**
   - The rust photo (`7df6e22d`) named one subject in one state ("paint along the bottom edge of the arch is bubbling
     and blistering, with small orange-brown rust showing through"). It gave the car (dark green 1970s British
     two-door), the ground (damp gravel), the weather (overcast), the framing ("the arch fills most of the frame") and
     what touches the edges (tyre, chrome). It had no props and no people.
   - It still has one tell: **pseudo-letters on the tyre sidewall.** Tyres, number plates, gauges and badges always
     carry lettering, so frame them out or turn them away from the camera.
   - The text thread (`72125390`) works because a chat screen is something the model knows very well. The prompt gave
     the bubble colours and sides, listed the strings in order, and banned each piece of UI chrome by name.

---

## 0.5 Who makes what: model, code, or a photo plus a code overlay

This is the biggest change in the spec. The image model is very good at real-looking photos and at text that is
*physically in the scene* (handwriting on paper, marker on a photo). Code is better at anything that must be
pixel-exact: UI screens and typeset headlines. Code costs nothing per image, always spells correctly, uses real
fonts, and can be changed without paying to regenerate. [OAI-26] itself says to composite in code when a region must
be exact, and its own guidance is to verify every text render.

| Format | Kind | Who makes it | Image model's job | Code's job |
|---|---|---|---|---|
| F1 Clean story photo | A | **model only** | the whole photo, no text | optional colour correction (§2b.4) |
| F2 Headline on story photo | A/B | **photo + code overlay** | a text-free photo with a planned empty zone | headline set in the overlay style (§2b.2) |
| F3 Notes-app list | B | **code only** (HTML/CSS → PNG/JPEG) | — | the whole screen (§2b.3) |
| F4 Text thread | B | **code only** | — | the whole screen |
| F5 Search box | B | **code only** | — | the whole screen |
| F6 Article-page card | B | **code + model photo** | a text-free photo for the bottom 42% (landscape) | page, section label, headline, standfirst |
| F7 Tested / ranked | B | **model only** (handwriting in the scene) | notebook page with handwriting | spelling check (as now) |
| F8 Photo grid | B | **4 model photos + code layout** | 4 separate text-free photos, one subject each | 2×2 grid, gaps, headline band, labels |
| F9 Sticky note / sign | B | **model only** | the note is part of the scene | spelling check |
| F10 Annotated photo | B | **model only** by default; code fallback | photo + yellow marks + handwriting (this already worked: `7a084a18`) | fallback: text-free photo + SVG ovals + handwriting font if the model's labels misspell twice |
| F11 One object on a flat colour | A | **model only** | the whole photo | optional: replace the background with an exact flat hex in code |
| F12 Confession / letter | B | **model only** (handwriting on paper) | paper + handwriting | spelling check |

Consequences:
- The image prompts in §2 for F3, F4 and F5 are kept only as a **fallback** (if the code renderer is not built yet).
  The thread demo shows the model can do them, but code is cheaper and exact.
- For model-made formats with text in the scene, keep the existing spelling check (`words` in `image-maker.mjs`).
- **Counterpoint to weigh** (from the coordinator's research; a vendor sample of 932 live Meta statics, unverified by
  me): text-free phone photos had the *shortest* median run. So a Kind A photo still needs its hook line, either in
  Meta's headline (as the ad standard says) or as one overlay line (F2). Test F1 against F2 with the same photo; it
  costs one image, because the overlay is free.

---

## 1. Principles

"Sure" means: **High** = OpenAI states it and our images agree; **Medium** = one source or a strong pattern in our
images; **Low** = a reasoned guess to test.

### 1a. Structure

| # | Principle | Source | Sure |
|---|---|---|---|
| P1 | **Say what the image is in the first line** (a phone photo, a screenshot of a notes page), then scene → subject → details → constraints, in labelled sections. | [OAI-26] "define the result first", labelled scene/subject/details/constraints; [OAI-15] background → subject → key details → constraints | High |
| P2 | **One image = one physical moment.** Each object is in one state that could exist: finished *or* on the needles, never both. | [OURS] `1f5ebdac`, `c0e4a1d9` | High |
| P3 | **Every sentence must be visible.** If a painter could not paint the sentence, delete it ("the kind of rust a buyer could miss" is harmless but does nothing; "candid", "authentic" and "inviting" do nothing). | [OAI-26] describe visible details, specify "scale, atmosphere, and color" rather than mood words; [OURS] §0.1 | High |
| P4 | **Fixed format parts live in code; the planner fills only the variables.** Only the subject should change from one notes ad to the next. | [OURS] §0.4; the thread demo shows a fully fixed screen spec works | Medium |
| P5 | **Keep prompts short and complete:** about 90–170 words for photos, 80–140 for screens. The rust demo is 120 words. | [OURS] the two demos; [OAI-26] examples are one paragraph | Medium |
| P6 | **Retries: one concrete visual change, then restate the text and exclusions.** Never paste the judge's prose. If the image is nearly right, edit it (feed it back to `/v1/images/edits` with "change only X") instead of regenerating. | [OAI-26] "iterate deliberately", "separate changes from constraints" | High (method) / Medium (edit vs regenerate for our case) |

### 1b. Realism

| # | Principle | Source | Sure |
|---|---|---|---|
| R1 | **Open with "A real photograph taken on a phone…"** [OAI-26] says to ask for "photorealistic" or "real photograph" explicitly. We prefer "real photograph" because "photorealistic" is a rendering word; that preference is untested. | [OAI-26]; preference [OURS] | High (ask explicitly) / Low (which word) |
| R2 | **Describe the phone capture physically:** held at {height}, about {distance} away, wide lens, *everything in focus from front to back, no background blur*, a little noise in the shadows. Shallow depth of field and creamy bokeh are what makes a picture look like a pro or stock shot. A phone's small sensor keeps almost everything sharp. | [OAI-26] camera specs are "cues for appearance"; [OAI-15] camera/composition terms steer realism; deep-focus reasoning [OURS] | Medium |
| R3 | **Name the light source and direction, not its quality.** Write "flat light from a white overcast sky, no shadows" or "one window to the left, the right side falls into shade", never "soft natural light" or "golden hour glow". | [OAI-26] campsite example: "Avoid cinematic lighting, dramatic color grading"; [OURS] §0.1 | High |
| R4 | **Name 2–3 real signs of wear on the subject** (a stone chip on the wing, pilling on the cuff, a fold crease in the towel). OpenAI's sailor example asks for "worn materials, and everyday detail". | [OAI-26]; [OAI-15] "explicitly ask for real texture… imperfections" | High |
| R5 | **Name an ordinary British setting by its materials** ("damp gravel drive", "beige bath towel on a grey carpet"), never by its mood ("cosy home", "charming village"). | [OURS] rust demo vs knitting set | Medium |
| R6 | **Colour comes from the materials named**, plus "colours as the phone recorded them, slightly cool under overcast sky". Never "vibrant", "muted palette", "teal and orange" or "warm tones". | [OAI-26] "natural color balance", no "dramatic color grading"; ad-standard checklist | Medium |
| R1b | **Use OpenAI's own realism sentence.** Their "insert a person into a scene" example ends: "The image should look like a real photograph someone could have taken, not an overly enhanced or cinematic movie-poster image." Put a shortened version, "It should look like a real photograph someone could have taken, not an enhanced or cinematic image.", as the last line of every photo template (in `{PHONE}`). | [OAI-26] (verified on the page 4 Dec 2026) | High |
| R8 | **One light source, shadows in one direction.** Even, shadowless "everywhere light" and the HDR "OpenAI glow" are tells. Name the single source and say where the shadow side is. | research brief from the coordinator; [OAI-26] "avoid cinematic lighting"; [OURS] | Medium–High |
| R9 | **Neutral white balance.** GPT-image outputs drift toward a warm yellow cast (visible in our knitting set). Add "neutral white balance, whites look white" to `{PHONE}`. Optionally neutralise in code (§2b.4). | research brief; [OURS] `88f864cd`, `b584866b` | Medium |
| R10 | **Hand-held, not set up:** off-centre subject, horizon tilted 1–3°, and where natural a partial object at one edge (a slice of a door frame, the edge of a towel). Centred, symmetric hero shots read as stock. | research brief; [OURS] the rust demo is off-centre with the tyre cut by the edge | Medium |
| R11 | **Human traces specific to the setting, not people:** grit in a seam, a stray fibre on the floor, a dry leaf on the drive. Generic perfection is a tell. People only as an ordinary person seen from behind or cropped, and never in the background. | research brief; ad-standard | Medium |
| R7 | **Describe instead of negating where you can.** "Must not look AI-made or like a stock photo" names the very thing we fear and gives no direction. Replace it with R2–R6. Keep short, specific negations for objects ("no people, no hands"), which work in OpenAI's own examples. | [OAI-26] examples use short negations ("No glamorization, no heavy retouching"); priming risk [OURS] hypothesis | Medium (objects) / Low (priming) |

### 1c. Things that commonly break (never put them in a prompt unless the format needs them)

All from **[OURS]** unless marked. *Sure: High* for the first five (seen repeatedly), *Medium* for the rest.

- **People or hands in the background** (`03519cc3`: muddled fingers). No exceptions.
- **Hands doing fine work**: knitting on needles, holding small tools, turning keys. The working yarn and the
  needle–fabric joint come out wrong (`bce1cc47`, `8fd89ae6`, `c0e4a1d9`). Show the *result* of the work, or a tool
  lying beside the work, never stuck through it.
- **Anything with printed marks**: tape measures, rulers, maps, books, packaging, ball bands, tyre sidewalls,
  number plates, dashboards and gauges, badges, receipts, clocks and keyboards (`88f864cd`, `3cc85202`, `7df6e22d`'s tyre).
- **Crowds and named landmarks** (`066dbf03`, `3cc85202`), unless the article names the landmark *and* the
  landmark is the whole subject.
- **Impossible object states** (P2).
- **Many repeated small parts**: engine bays, rows of pins, stitch markers, piles of screws. Repetition drifts. Allow
  at most "a few" and keep them out of the sharpest part of the frame.
- **Faces**: banned by the ad standard anyway.
- **Screens inside photos** (a phone showing an app inside a photo): mixed formats confuse the model (`92929ccd`).

### 1d. Words to avoid (they pull toward the stock or AI look)

`stunning, beautiful, vibrant, cinematic, moody, dreamy, cosy/cozy, inviting, aesthetic, lifestyle, flat lay, styled,
perfect, pristine, high quality, ultra-detailed, 8k, HDR, professional, studio, bokeh, shallow depth of field, golden
hour (unless the article says sunset), soft natural light, warm tones, muted palette, minimalist, editorial,
hyperrealistic, award-winning, ad, advert, marketing, stop the scroll, eye-catching, candid (use R2 instead),
authentic (use R4 instead)`.
Source: [OAI-26]/[OAI-15] ("Avoid words that imply studio polish or staging", "Avoid cinematic lighting, dramatic color
grading, or stylized composition") plus [OURS]. Sure: Medium for the list as a whole; each word is a cheap removal.

**Negative lists:** at most 6 items, all specific to this scene ("no number plate", "no tyre lettering"). The current
24-item boilerplate ("no signs, menus, labels, brand names, app names, status bars…") lists objects the scene never
had. Mentioning them may plant them, and it dilutes the bans that matter. Sure: Low–Medium (test arm in §5).

### 1e. Exact text

| # | Principle | Source | Sure |
|---|---|---|---|
| T1 | Put every string in double quotes, exactly once, and say how many times it appears ("each appears exactly once"). | [OAI-26] "Render the tagline exactly once"; [OAI-15] quotes or ALL CAPS | High |
| T2 | End the text section with "No other text anywhere." | [OAI-26] "Ask for no extra text" | High |
| T3 | **Give the position as frame geometry**, not "a calm area". For example: "top-left; left edge of the text 7% of the image width from the left edge; first line starts 8% down". | [OAI-26] "describe its position and typography"; [OURS] §0.5 | Medium |
| T4 | **Give size as letter height relative to the image height.** For example: "capital letters about 6% of the image height". Never write "big" or "bold" alone. | [OAI-15] "specify typography details (font style, size, color, placement)"; numeric form [OURS] | Medium |
| T5 | **Describe the font by its look and a generic family**: "plain grotesque sans-serif like a phone's default system font", "high-contrast newspaper serif". Do not name trademarked fonts or apps. | [OAI-15]; Meta policy in ad-standard | Medium |
| T6 | **Text sits on an empty part of the scene that the scene itself creates** (sky, shaded tarmac, a plain wall). Name what the empty zone is made of and its tone, and pick the text colour against that tone (white on dark, near-black on light). No shadow, outline or box. | ad-standard checklist; [OURS] | High |
| T7 | **At most 2 type sizes; headline ≤ 8 words; all text ≤ 30 words.** Handwritten pieces ≤ 6 words each. Each extra string is another chance to misspell. | ad-standard rule 8; [OURS] the thread (5 strings) and annotated (4) rendered perfectly | High |
| T8 | **Unusual words: spell them out once**, e.g. `"V5C" (V, 5, C)`. | [OAI-26] "letter by letter when needed" | High |
| T9 | **Quality `medium` was enough for every string in our logs.** Consider `high` only for grids with labels or for >25 words. | [OAI-26] "compare medium or high quality for small text"; [OURS] | Medium |
| T10 | **Native formats use the case people really type in.** Chats and notes are mostly lowercase with no full stops at the ends; articles use sentence case. | [OURS] the thread demo; ad-standard rule 6 | Medium |

### 1f. Model settings worth knowing (do not change them in the same test as the prompts)

- [OAI-26] gpt-image-2.6 has a `complexity` parameter (low/medium/high, **high is the default**) that sets how much it
  plans before drawing, and two models: Flare (faster) and Sunburst (more detail, more precise edits). We send
  neither, so we get high complexity on Flare. That is fine for now. A later test could try Sunburst on the photo grid.
- [OAI-26] says to omit `input_fidelity` on 2.6 edits.
- [OAI-26] says `quality` "controls how much visual detail the model can render, such as texture or small lettering"
  (`auto, low, medium, high, xhigh, max`).

### 1g. Look recipes (the planner picks one per photo; added as `{LOOK}`)

Each recipe is a short, concrete block, so the "look" is a choice of physical capture conditions, not a mood word.
Source: the coordinator's aesthetic research, translated into visible terms by me. Sure: Medium. We have tested only
"overcast documentary" (the rust demo).

| look | Use for | Prompt text |
|---|---|---|
| `overcast_documentary` | towns, streets, cars, outdoor objects | "Flat light from a white overcast sky, soft shadows directly under objects, slightly cool colour, wet or dull surfaces as they are." |
| `warm_film` | festivals, day trips, summer | "Looks like a frame from a cheap 35 mm colour film camera: warm but with neutral whites, soft contrast, visible fine grain, slightly lifted blacks." |
| `direct_flash_night` | gigs, night markets, pubs | "Taken at night with the phone's flash: the subject is brightly lit from the camera position with a hard dark shadow just behind it, and the background falls into darkness." |
| `top_down_work` | crafts, recipes, repairs | "Shot straight down onto a work surface from standing height, one window off one edge, the finished or half-done work lying flat, tools set down beside it, not in use." |
| `window_still_life` | museums, hobby objects, collections | "One object on a plain surface by a window: light from one side, a clear soft-edged shadow on the other, the background a plain wall a metre behind, still sharp." |
| `gallery_from_behind` | museums, exhibitions | "One ordinary visitor seen from behind at the edge of the frame, out of the way, looking at the work; the work fills most of the frame; even gallery light from above." (A person, so use it only when the work is the subject and the person is cropped.) |
| `classic_detail_street` | classic cars | "Low three-quarter view at knee height of one part of a parked car at the kerb, honest reflections of the street in the chrome and paint, grass or grit on the tyre tread." |
| `photo_dump_snapshot` | food, markets | "A quick hand-held snapshot: slightly off-centre, the plate or stall a little cut off by one edge, mixed daylight, a bit of the table and someone's coat sleeve at the edge." |

Avoid "golden hour everywhere", empty pristine streets, teal-and-orange, and centred symmetric heroes. Those are the
generic AI looks.

---

## 2. Templates

### Shared blocks (code constants, reused by the templates)

`{PHONE}` (photos):
> Phone-camera look: wide lens (about 26 mm equivalent), held by hand and tilted 1–2°, everything sharp from the nearest
> edge to the background, no background blur, fine noise in the shadows, neutral white balance with whites that look
> white. It should look like a real photograph someone could have taken, not an enhanced or cinematic image.

(The filled examples below show the shorter earlier wording of `{PHONE}` inline. When code builds the prompt, it
always uses this constant.)

`{LOOK}`: optional, one recipe from §1g chosen by the planner's `look` field; it replaces nothing and is added after `Light:`.

`{NO_TEXT_PHOTO}` (Kind A, and the photo parts of Kind B):
> No letters, numbers or markings anywhere in the photo. No people, no hands.

`{UI_CLEAN}` (screens):
> No status bar, no clock, no battery, no app name, no logo, no profile pictures, no names, no timestamps, no
> keyboard, no buttons, no icons except those described.

Variables are `{in_braces}`. Text in `[brackets]` is an instruction to the code (include it or not), not prompt text.

---

### F1. Clean story photo (Kind A, no text)

```
A real photograph taken on a phone and posted to Instagram. Portrait 4:5.
Subject: {subject}, {state}.
Setting: {setting}. {time_weather}.
Camera: held {camera_height}, about {distance} from the subject, {angle}. {PHONE}
Light: {light}.
Composition: {framing}. {edges}.
Surface detail: {wear}.
{NO_TEXT_PHOTO} {exclusions}
```

**Classic car:**
```
A real photograph taken on a phone and posted to Instagram. Portrait 4:5.
Subject: the lower rear wheel arch and sill of a dark green 1970s British two-door sports car, the paint along the bottom edge of the arch lifting in blisters, with flaky orange-brown rust showing through where two blisters have burst.
Setting: a damp gravel drive in front of a house. Overcast late morning after rain.
Camera: held at knee height, about 60 cm from the arch, angled slightly down along the side of the car. Phone-camera look: wide lens, everything sharp from the nearest edge to the background, no background blur, slight noise in the shadows, colours as the phone recorded them.
Light: flat light from a white overcast sky; the wet paint reflects a blurred pale sky and the dark shape of a hedge.
Composition: the blistered arch edge sits just below the centre and fills about half the frame; the bottom quarter is wet gravel. Only the tread face of the tyre shows at the left edge, its sidewall turned away; a thin chrome trim strip runs out of the right edge.
Surface detail: rain beads on the paint, a small stone chip on the sill, grit in the seam between sill and arch.
No letters, numbers or markings anywhere in the photo. No people, no hands. No number plate, no badge, no lettering on the tyre.
```

**Knitting:**
```
A real photograph taken on a phone and posted to Instagram. Portrait 4:5.
Subject: the four knitted pieces of one chunky jumper in oatmeal wool (back, front with a shallow scooped neck, two sleeves), freshly washed and pinned out flat to dry, the edges held straight by a few round-headed pins.
Setting: a faded blue bath towel spread on a grey bedroom carpet. Daytime.
Camera: held straight down from standing height, about 1.4 m above the towel. Phone-camera look: wide lens, everything sharp from the nearest edge to the background, no background blur, slight noise in the shadows, colours as the phone recorded them.
Light: one window off the top of the frame; light falls from the top, so the lower edge of each piece casts a thin soft shadow on the towel.
Composition: the back and front side by side in the upper two-thirds, the two sleeves lying point to point below them; the towel's edge and a strip of carpet show along the bottom.
Surface detail: plain stocking stitch with visible rows, slightly damp darker patches, a few fibres raised along the ribbing, one towel corner folded under.
No letters, numbers or markings anywhere in the photo. No people, no hands. No needles, no yarn balls, no tape measure, no other objects.
```

---

### F2. Headline on story photo (Kind A/B, one short line)

**Production: photo + code overlay (§0.5).** Send this template **without** the `Text:` line, and replace the opening
"with one line of text added…" with nothing. Add `{NO_TEXT_PHOTO}`. The empty-zone sentence stays: it is what makes
room for the overlay. Code then sets `{headline}` in the planner's `overlay_style`. The full version below, with the
`Text:` line, is the model-only fallback.

```
A real photograph taken on a phone, with one line of text added in a phone photo editor. Portrait 4:5.
Subject: {subject}, {state}.
Setting: {setting}. {time_weather}.
Camera: held {camera_height}, about {distance} away, {angle}. {PHONE}
Light: {light}.
Composition: {framing}. The {empty_zone_position} of the frame is {empty_zone_material}, {empty_zone_tone}, with no detail; the subject stays out of it.
Surface detail: {wear}.
Text: "{headline}" exactly once, in the {empty_zone_position}, left-aligned, left edge 7% of the image width from the left edge, at most 2 lines. Plain heavy grotesque sans-serif, sentence case, {text_colour}, capital letters about 6% of the image height. No shadow, no outline, no box behind it. No other text anywhere.
{NO_TEXT_PHOTO_except_headline} {exclusions}
```
Here `{text_colour}` = white if the empty zone is dark, near-black (#1a1a1a) if it is light, and
`{NO_TEXT_PHOTO_except_headline}` = "Apart from that line, no letters, numbers or markings. No people, no hands."

**Classic car:**
```
A real photograph taken on a phone, with one line of text added in a phone photo editor. Portrait 4:5.
Subject: the sill below the driver's door of a pale blue 1960s British roadster, a line of small rust bubbles under the paint along its lower edge.
Setting: parked on a dry, dark grey tarmac drive. Overcast afternoon.
Camera: held at knee height, about 80 cm away, looking slightly down along the sill. Phone-camera look: wide lens, everything sharp from the nearest edge to the background, no background blur, slight noise in the shadows, colours as the phone recorded them.
Light: flat light from a white overcast sky; a soft shadow under the car.
Composition: the sill runs diagonally across the middle of the frame from lower left to centre right. The top 30% of the frame is the plain dark grey side of the door in shadow, with no detail; the rust stays out of it.
Surface detail: dull paint with fine swirl marks, a dent-free door, dust along the sill top.
Text: "Look here before you hand over the money" exactly once, in the top 30%, left-aligned, left edge 7% of the image width from the left edge, at most 2 lines. Plain heavy grotesque sans-serif, sentence case, white, capital letters about 6% of the image height. No shadow, no outline, no box behind it. No other text anywhere.
Apart from that line, no letters, numbers or markings. No people, no hands. No number plate, no badge, no wheel in view.
```

**Knitting:**
```
A real photograph taken on a phone, with one line of text added in a phone photo editor. Portrait 4:5.
Subject: one finished chunky jumper in rust-orange wool with drop shoulders, laid flat and smoothed, sleeves out to the sides.
Setting: on a pale oak floor. Daytime.
Camera: held straight down from standing height. Phone-camera look: wide lens, everything sharp from the nearest edge to the background, no background blur, slight noise in the shadows, colours as the phone recorded them.
Light: from a window off the left edge; the right sleeve is a little darker.
Composition: the jumper fills the lower 65% of the frame, its hem near the bottom edge. The top 35% is bare pale oak floor, light and even, with no objects.
Surface detail: plain stocking stitch, visible seams down the sides, a slightly uneven ribbed neckband, a few stray fibres on the floor.
Text: "Two stitches. Six weeks. One jumper." exactly once, in the top 35%, left-aligned, left edge 7% of the image width from the left edge, at most 2 lines. Plain heavy grotesque sans-serif, sentence case, near-black, capital letters about 6% of the image height. No shadow, no outline, no box behind it. No other text anywhere.
Apart from that line, no letters, numbers or markings. No people, no hands. No needles, no yarn, no labels.
```

---

### F3. Notes-app list (Kind B screen)

**Production: code only (§2b.3).** The prompt below is the fallback while the renderer is not built. The strings
are the same either way.

```
A screenshot of a plain phone notes page, filling the whole frame edge to edge. Portrait 4:5. Not a photo of a phone, no phone frame.
Screen: off-white background (#FAF9F6). Text in near-black (#1c1c1c), plain system sans-serif like a phone's default font. Left margin 8% of the image width.
Content, top to bottom, each exactly once:
- title, bold, letters about 5.5% of the image height, starting 9% from the top: "{title}"
- {n} checklist lines, regular weight, letters about 4% of the image height, generous line spacing, each starting with an empty round checkbox outline {checked_rule}:
  "{item1}"
  "{item2}"
  "{item3}"
- then, in mid grey, same size: "{more}"
The bottom 30% of the page is empty off-white.
No other text anywhere. {UI_CLEAN}
```
`{checked_rule}` = "" or "; the first box is ticked with a grey tick and its line is struck through" (use it only when
striking through means "done", e.g. a plan).

**Classic car:**
```
A screenshot of a plain phone notes page, filling the whole frame edge to edge. Portrait 4:5. Not a photo of a phone, no phone frame.
Screen: off-white background (#FAF9F6). Text in near-black (#1c1c1c), plain system sans-serif like a phone's default font. Left margin 8% of the image width.
Content, top to bottom, each exactly once:
- title, bold, letters about 5.5% of the image height, starting 9% from the top: "viewing the MG sat"
- 3 checklist lines, regular weight, letters about 4% of the image height, generous line spacing, each starting with an empty round checkbox outline:
  "take a small magnet"
  "tell him NOT to warm it up first"
  "check the tyre date codes"
- then, in mid grey, same size: "+6 more from the guide"
The bottom 30% of the page is empty off-white.
No other text anywhere. No status bar, no clock, no battery, no app name, no logo, no profile pictures, no names, no timestamps, no keyboard, no buttons, no icons except those described.
```
(MG is a make, not in the article, but it is not a claim about the article; the planner may write "the roadster"
instead. Rule 10 check: magnet, cold start and tyre date codes are all in the article.)

**Knitting:**
```
… title: "first jumper plan"
  "wk 1 tension square (and WASH it)"
  "wk 4 both sleeves at once"
  "wk 5 pin flat on a towel, leave a day"
- then, in mid grey, same size: "+3 more weeks"
(first box ticked rule applied)
```

---

### F4. Text thread (Kind B screen; the demo that worked, kept almost unchanged)

**Production: code only (§2b.3); the prompt below is the fallback.**

```
A screenshot of a casual text conversation between two friends, filling the whole frame. Portrait 4:5. Not a photo of a phone.
Screen: plain white background. Incoming bubbles on the left, light grey (#E9E9EB) with black text; outgoing bubbles on the right, blue (#0A84FF) with white text. Rounded bubbles with a small tail. Plain system sans-serif, letters about 4.5% of the image height, generous spacing between bubbles. Side margins 4% of the image width.
Bubbles, top to bottom, exactly these words and nothing else:
{side1}: "{msg1}"
{side2}: "{msg2}"
… (4 to 6 bubbles)
The conversation fills the frame from 8% to about 88% of the height.
No other text anywhere. {UI_CLEAN} No reactions, no "delivered" or "read" labels.
```

**Classic car:**
```
left grey: "wait, you're buying a classic??"
right blue: "viewing it saturday"
left grey: "ask them not to start it before you get there"
right blue: "why"
left grey: "a cold start tells you everything. read check 3"
```

**Knitting:**
```
left grey: "hang on, you KNITTED that jumper?"
right blue: "6 weeks. only knit and purl"
left grey: "i've only ever done scarves"
right blue: "same, till this plan"
right blue: "week 1 is the bit everyone skips"
```

---

### F5. Search box (Kind B screen, generic, no search engine brand)

**Production: code only (§2b.3); the prompt below is the fallback.**

```
A screenshot of a plain web search box with suggestions underneath, filling the frame. Portrait 4:5. Not a photo of a screen.
Screen: plain white background. A rounded search field with a thin light grey border, centred horizontally, its top at 30% of the image height, 86% of the image width wide; a small grey magnifying-glass outline at its left inside end. Text plain system sans-serif, near-black.
Inside the field, letters about 4% of the image height, with a thin vertical text cursor right after the last word: "{query}"
Below the field, a white panel with {n} suggestion rows in dark grey, letters about 3.3% of the image height, each with a small grey magnifying-glass outline at the left:
"{suggestion1}"
"{suggestion2}"
"{suggestion3}"
The bottom 25% of the frame is empty white.
No other text anywhere. No logo, no search engine name, no buttons, no tabs, no browser frame, no address bar, no ads, no images.
```
Rule: the typed query is the hook; suggestions are 2–3 real questions a reader would type, and their answers are in
the article (rule 4: the gap).

**Classic car:**
```
query: "how to check a classic car before buying"
suggestions:
"how to check a classic car for rust"
"why bring a magnet to view a classic car"
"what does milky oil under the cap mean"
```

**Knitting:**
```
query: "can a beginner knit a jumper"
suggestions:
"can a beginner knit a jumper with just knit and purl"
"how long does it take to knit a jumper"
"do i really need a tension square"
```

---

### F6. Article-page card (Kind B; section label, serif headline, standfirst, picture)

**Production: code page + model photo.** Generate only the photo, with the F1 template at size 1536×1024 (landscape,
a multiple of 16) and the subject in the middle 60% so the centre crop to 1080×567 keeps it. Code sets the page
(§2b.3). The all-in-one prompt below is the fallback.

```
A screenshot of the top of a news-style article page on a phone, filling the whole frame. Portrait 4:5. Not a photo of a phone.
Layout: white page. Side margins 7% of the image width.
1. Starting 6% from the top, a small section label in red-brown (#9b2c1f), sans-serif capitals, letters about 2.2% of the image height: "{section}"
2. Below it, the headline in a high-contrast newspaper serif, near-black, letters about 6% of the image height, left-aligned, at most 3 lines: "{headline}"
3. Below it, the standfirst in a lighter grey serif, letters about 3% of the image height, at most 3 lines: "{standfirst}"
4. The bottom 42% of the frame is one photograph, full width edge to edge: {photo_subject}, {photo_setting}, {photo_light}. A real phone photograph, everything sharp, colours as recorded.
No other text anywhere: no site name, no byline, no date, no menu, no icons, no share buttons, no ads, no letters or numbers inside the photograph. No people, no hands.
```

**Classic car:**
```
section: "BUYING A CLASSIC"
headline: "Ask the seller not to warm it up"
standfirst: "Smoke, knocks and a slow start only show from cold. Eight more checks before you pay."
photo: the front of a dark red 1980s hatchback parked on a street at dawn, a thin layer of frost on the bonnet and windscreen, grey early light, the number plate area out of frame below the bottom edge.
```
(Fact check: cold start, smoke, knocks, how easily it starts, and nine checks in total are all in the article. The
1980s hot hatch is from the article's intro.)

**Knitting:**
```
section: "KNITTING FOR BEGINNERS"
headline: "The step everyone wants to skip"
standfirst: "It's also the one that saves the most jumpers. Week 1 of a six-week plan using only knit and purl."
photo: one small square of chunky oatmeal knitting, damp, lying flat to dry on a folded white towel on a wooden windowsill, daylight from the window behind it.
```

---

### F7. Tested / ranked (Kind B)

Paper on a plain surface reads as "someone's real notes", while a slick table reads as an infographic. Use the
handwritten notebook version.

```
A real photograph taken on a phone of a page in an open spiral notebook with a handwritten ranked list. Portrait 4:5.
The page: plain white paper with faint blue lines, lying flat on {surface}, filling 85% of the frame, shot straight down. Daylight from {light_side}; the spiral wire runs along the left edge.
Handwriting: quick, upright, in black fine felt-tip, slightly uneven baseline, about {line_height}% of the image height per line.
Lines, top to bottom, each exactly once:
title, underlined once: "{title}"
"{row1}"
"{row2}"
"{row3}"
"{row4}"
{marking}
The lower 25% of the page is blank lines.
No other writing or marks anywhere, no printed text, no logo on the notebook, no pen in shot. No people, no hands.
```
`{marking}` = one hand-drawn mark that carries the verdict, e.g. "the first row is circled once in red felt-tip" or
"rows 2 to 4 are crossed out with a single line".

**Fit warning:** neither sample article is a test or a ranking, so the format is weak here. The only honest ranking
in the classic article is its order ("Rust first, everything else second").

**Classic car (weak fit):**
```
surface: a dark wooden workbench
title: "9 checks, in this order"
rows: "1. rust (bring a magnet)" / "2. paperwork" / "3. cold start" / "4–9 in the guide"
marking: "the first row is circled once in red felt-tip"
line height: 4.5
```
**Knitting:** not suitable (there is no comparison in the article). Use it for the yarn guide instead ("5 fibres,
ranked for a first jumper"), and only if that article ranks them, which it does not do explicitly.

---

### F8. Photo grid (Kind B; 2×2 real photos plus one outcome headline)

This is the hardest format: four consistent photos in one image. Keep each cell to one simple object.

**Production: 4 separate model photos + code layout.** Each cell is its own F1 prompt at 1024×1024, with the same
`setting` colour family, the same `look` and the same light side, so the four belong together. Code builds the grid:
headline band y 0–243 (18%) in `editorial` or Inter SemiBold 54 px #111 on white; cells 2×2 with a 16 px white gap;
optional labels as `sticker` at 30 px in each cell's bottom-left corner (24 px inset). That is 4 images instead of 1
(about 4× the cost), but four simple photos are far more reliable than one composite. The single-image prompt below
is the cheap fallback.

```
A 2×2 grid of four real phone photographs separated by thin white gaps (1.5% of the image width), with a white band across the top holding a headline. Portrait 4:5.
Top band: the top 18% of the image is plain white. In it, "{headline}" exactly once, centred, plain heavy grotesque sans-serif, near-black, sentence case, letters about 5% of the image height, one line or two.
Grid: the lower 82% of the image, four equal photos, all taken on the same phone on the same day, the same colour balance, everything sharp, no background blur:
top left: {cell1}
top right: {cell2}
bottom left: {cell3}
bottom right: {cell4}
{labels_rule}
No other text anywhere, no letters or numbers inside the photos. No people, no hands. {exclusions}
```
`{labels_rule}` = "" (preferred) or "In the bottom-left corner of each photo, a small white rounded label with
near-black sans-serif letters about 2.5% of the image height: \"{l1}\", \"{l2}\", \"{l3}\", \"{l4}\"." Labels push the
string count to 5, so test at quality `high` as well (T9).

**Classic car:**
```
headline: "Spot these before you hand over the money"
top left: close-up of blistered paint and orange-brown rust at the bottom of a dark green wheel arch, wet from rain.
top right: the underside of a round black oil filler cap turned upside down on a rag, coated in creamy beige sludge.
bottom left: a puff of pale blue-grey smoke from a single chrome exhaust tailpipe on a cold grey morning.
bottom right: close-up of a car floor pan seen from underneath, patchy surface rust and a small hole in the metal.
exclusions: no tyre lettering, no number plates, no badges.
```
(Fact check: rust, milky oil under the filler cap, smoke on a cold start and floor pans are all in the article.)

**Knitting:**
```
headline: "Your first jumper, week by week"
labels: "Week 1", "Week 4", "Week 5", "Week 6"
top left: one small square of chunky oatmeal knitting lying flat on a white towel.
top right: two matching oatmeal knitted sleeves lying side by side on a grey sofa cushion.
bottom left: oatmeal knitted pieces pinned flat on a faded blue towel on a carpet, seen from above.
bottom right: the finished oatmeal jumper folded once on a wooden chair seat.
exclusions: no needles through the knitting, no yarn balls, no tape measures.
```
(The article says sleeves are knitted at the same time, not that they finish in week 4 side by side; this is accurate
enough for an image. Needles are left out on purpose, see 1c.)

---

### F9. Sticky note / sign in the scene (Kind B)

```
A real photograph taken on a phone of a square yellow sticky note stuck on {surface_object}. Portrait 4:5.
Setting: {setting}. {light}.
Camera: held {camera_height}, about {distance} away, {angle}, slightly tilted, not square-on. {PHONE}
Composition: the note sits {note_position}, about {note_size}% of the image width, with its top edge stuck down and its bottom edge lifting slightly, casting a thin shadow. {surface_object} fills the rest of the frame.
Note: handwritten in black felt-tip, quick and upright, {n_lines} lines, filling most of the note: "{note_text}" exactly once.
No other writing anywhere. No people, no hands. {exclusions}
```
Rules: note text ≤ 6 words (T7); the surface must be the subject itself or the place it is about (rule 5).

**Classic car:**
```
surface_object: the glossy dark green bonnet of a 1970s British sports car
setting: in a garage with a plain white wall behind; daylight from an open garage door to the left
camera: chest height, 50 cm away, looking down at the bonnet
note_position: just left of centre, slightly above the middle; size 34
note_text: "don't start it till I get there" (2–3 lines)
exclusions: no badge, no number plate, no tools on the bonnet.
```
That line is 7 words, one over the limit. The planner should shorten it to "don't start it before I arrive" (6).

**Knitting:**
```
surface_object: a small square of chunky oatmeal knitting lying flat on a wooden kitchen table
setting: kitchen; daylight from a window behind the camera
camera: standing, looking straight down, 50 cm above
note_position: upper right corner of the knitted square, overlapping onto the table; size 30
note_text: "wash me before you start" (2 lines)
exclusions: no needles, no yarn ball, no tape measure, no mug.
```

---

### F10. Annotated photo (Kind B; marker circles and labels; our best image so far)

```
A real photograph taken on a phone, with hand-drawn marks added in a phone photo editor using a thick yellow marker pen tool. Portrait 4:5.
Photo: {subject}, {setting}, {light}. Camera held {camera_height}, about {distance} away, {angle}. {PHONE}
Composition: {framing}. The {empty_zone_position} is {empty_zone_material}, plain, for the title.
Marks, in the same bright yellow (#FFD400), stroke about 1% of the image width, loose and quick like a finger drew them:
- title, handwritten, letters about 6% of the image height, underlined once, in the {empty_zone_position}: "{title}"
- a loose oval around {detail1}, with a short arrow to the handwritten label "{label1}"
- a loose oval around {detail2}, with a short arrow to the handwritten label "{label2}"
- a loose oval around {detail3}, with a short arrow to the handwritten label "{label3}"
Labels: letters about 4% of the image height, placed on plain areas, not over the circled details.
No other text or marks anywhere. No people, no hands. {exclusions}
```

**Classic car** (a sharper version of `7a084a18`):
```
Photo: the lower side of a faded blue 1970s British saloon parked on a cracked concrete drive, overcast flat light. Camera held at ankle height, about 1 m from the rear wheel, looking along the side toward the front.
Composition: the sill runs from the lower left to the rear wheel arch at the right; the top 25% is the plain blue door panel above the sill.
title: "Where rust hides"
oval 1: around the bubbled lower edge of the sill → "sills"
oval 2: around the brown-edged lip of the rear wheel arch → "arches"
oval 3: around the rusty square jacking point under the sill → "jacking points"
exclusions: no tyre lettering (tyre tread only, sidewall in shadow), no number plate, no badge.
```
**Knitting:** not a natural fit, because the things worth circling (tension, stitch counts) need a ruler. Skip it.

---

### F11. One object on a flat colour (Kind A, no text)

```
A real photograph of one {object}, {state}, lying on a flat, seamless {colour_name} surface ({hex}), shot straight down from above with a phone. Portrait 4:5.
The object sits {position}, filling about {fill}% of the frame width; everything else is the same flat {colour_name}, no texture, no gradient, no other objects.
Light: daylight from {light_side}; the object casts one short soft shadow toward {shadow_side}.
The object's real wear: {wear}.
{NO_TEXT_PHOTO} {exclusions}
```
Rules: the object must be recognisable at thumbnail size from its shape alone. The colour is a real paint or card
colour chosen to contrast with the object, not a brand colour.

**Classic car:**
```
object: red horseshoe magnet with silver-grey tips
state: old and well used
colour: British racing green card (#1F4D36)
position: slightly below the centre, fill 40
light: from the top left; shadow toward the lower right
wear: small chips in the red paint near the bend, faint scratches on the tips
exclusions: no lettering on the magnet, no other objects, no hand.
```
The Meta headline carries the hook: "Bring a small magnet to the viewing. Here's why."

**Knitting:**
```
object: ball of chunky oatmeal wool with two plain wooden 8mm knitting needles pushed through it in a cross
state: a few strands loose at the outside
colour: terracotta card (#C4623F)
position: centre, fill 55
light: from the left; shadow to the right
wear: slightly fuzzy, a short loose tail of yarn curling to the lower right
exclusions: no paper band or label on the yarn, no markings on the needles.
```

---

### F12. Confession / letter (Kind B)

```
A real photograph taken on a phone of a handwritten note on {paper}, lying on {surface}. Portrait 4:5.
Camera: straight down from about 45 cm, the paper filling 85% of the frame, slightly rotated (about 3°). {PHONE}
Light: daylight from {light_side}; the paper's edges and one fold line catch the light.
Handwriting: in {pen}, natural joined-up adult handwriting, slightly uneven, lines about 4% of the image height, left-aligned with a 10% margin, exactly these lines, each once:
"{line1}"
"{line2}"
"{line3}"
"{line4}"
The bottom quarter of the paper is blank.
No other writing anywhere, no printed text, no letterhead, no signature, no date. No people, no hands. {exclusions}
```
Rules: first person, ≤ 35 words, and only facts the article states or clearly implies. Don't invent a backstory event
("my sills went after six months" is invented).

**Classic car:**
```
paper: a sheet of lined paper torn from a notebook, one fold across the middle
surface: a dark wooden table
pen: blue ballpoint
lines:
"Bought my first classic with my heart."
"Should have used my head too."
"Nine checks I'd do now,"
"before handing over a penny."
```
(The heart/head line paraphrases the article. "Bought my first classic" is a persona statement, not a fact claim
about the article. If the reviewer flags it, use "Buying your first classic?" as line 1.)

**Knitting:**
```
paper: a plain cream notecard
surface: the arm of a grey sofa with a folded oatmeal knitted jumper partly in frame at the bottom edge
pen: black fine felt-tip
lines:
"I spent years knitting scarves."
"A jumper felt like too big a leap."
"It took six weeks and two stitches."
"It fits better than anything I've bought."
```
(All four lines paraphrase the article, including "fits better than any shop-bought one".)

---

### Using the article's own photo (`fromPhoto`, edits endpoint)

Following [OAI-26]'s "separate changes from constraints" and "assign roles to references":
```
Image 1 is a real photograph. Keep everything in it unchanged: subject, colours, light, framing.
Change only: {the format's text/marks, written exactly as in the template's Text or Marks block}.
Do not add or remove objects, people, signs or text other than the above.
```
If a region must stay pixel-identical, composite the text in code rather than asking the model ([OAI-26]).

---

## 2b. Code-side rendering (overlay text and UI screens)

All values are for a **1080×1350** canvas, Meta's 4:5 feed size. The model photo (1024×1280) is scaled up by 1.0547.
Fonts are open-licence (SIL OFL) and should be bundled with the server so the result never depends on the machine:
**Inter** (UI and sticker sans), **Newsreader** (editorial serif), **Caveat** (handwriting fallback). This was
chosen by me (Medium); swap in another family only if it is free to embed.

### 2b.1 Safe zones and global rules
- Side margins: **76 px** (7%; allowed 65–86 px = 6–8%). Top and bottom safe margin: **68 px** (5%).
- Text goes only in the **upper third (y 68–450)** or the **lower third (y 900–1282)**, whichever the planner's
  `empty_zone` names. Never in the middle band, which is where the subject sits.
- **One line of 5–7 words is preferred; at most 2 lines.** Nothing taller than 8% of the frame (cap height ≤ 108 px).
- At most 2 type sizes per image. No full-frame gradient, no outline, no drop shadow, no banner bar, no drawn button,
  no emoji, no all-caps display fonts (Bebas, Montserrat caps), no script-plus-sans mixes.

### 2b.2 Overlay styles (pick one per image)

| style | Font | Size (px @1080) | Colour | Box | Use |
|---|---|---|---|---|---|
| `sticker` (Instagram story text look) | Inter SemiBold | 48 (range 40–56), line-height 1.2 | black on white **or** white on black | rounded rect, radius 14, padding 14 px vertical / 22 px horizontal, one box per line, hugging each line | default for F2; works on any photo |
| `editorial` | Newsreader Medium, optical size display | 68 (range 56–80), line-height 1.08, letter-spacing −0.5% | white on a dark zone / #111 on a light zone | none | a calm, even zone (sky, wall, tarmac in shade) |
| `whisper` | Newsreader Italic | 30 (range 28–34) | as editorial | none | one small line under an `editorial` headline only (the second of 2 sizes) |
| `hand` | Caveat Bold | 56, line-height 1.0 | #FFD400 | none | F10 fallback labels; SVG ovals in the same colour, stroke 10 px, round caps, drawn as slightly irregular ellipses (rotate 3–8°, ends overlapping by about 15°) |

- Alignment: left-aligned at x = 76 for `editorial`/`whisper`; `sticker` is left-aligned at x = 76, or centred only when
  the empty zone is centred.
- Max text width: 86% (928 px). Wrap to balance the lines (no single-word last line).
- **Legibility gate (code, no AI):** measure the mean luminance and its standard deviation in the text's bounding box
  plus 24 px. If the contrast against the text colour is < 4.5:1, **or** the luminance standard deviation is > 0.18
  (the zone is busy), switch the style to `sticker`. If the zone is busy even then, reject the photo for this format.

### 2b.3 UI screens (F3–F5, and the page part of F6): HTML/CSS → PNG at 1080×1350, then JPEG q 90

| | Notes (F3) | Thread (F4) | Search (F5) | Article card (F6) |
|---|---|---|---|---|
| Background | #FAF9F6 | #FFFFFF | #FFFFFF | #FFFFFF |
| Font | Inter | Inter | Inter | Inter (label), Newsreader (headline, standfirst) |
| Main size | title 600 weight 66 px; items 400 weight 48 px, line gap 30 px | 52 px, bubble padding 22 px/30 px, radius 40 px, gap 26 px (same side) / 44 px (side change) | query 48 px; suggestions 40 px, row height 92 px | label 26 px 600 caps, tracking +6%, #9B2C1F; headline 76 px 500 weight, line-height 1.06; standfirst 36 px #555 |
| Colours | text #1C1C1C; "+N more" #8E8E93 | incoming #E9E9EB with #000 text; outgoing #0A84FF with #FFF text | text #1C1C1C; field border 2 px #DADCE0, radius 48 px; icons #9AA0A6 | text #111 |
| Layout | left margin 86 px; title at y 120; checkbox: 40 px circle, 3 px #C7C7CC stroke, 24 px gap to text; bottom 30% empty | margins 44 px; max bubble width 72%; content from y 100 down; the tail drawn as a small SVG | field at y 400, width 928 px, height 104 px; panel below with 3 rows | label at y 80; photo block y 783–1350 full width (photo from the model at 1536×1024, centre-cropped) |
| Never | status bar, app name, logo, toolbar | names, avatars, timestamps, "read", keyboard | engine name/logo, buttons, tabs | site name, byline, date, share icons |

Optional realism for screens: none. A screenshot is already native. **Don't** add fake phone frames or paper textures.

### 2b.4 Optional colour correction for model photos (test before adopting)
- Take the brightest 3% of pixels (by luminance), excluding clipped 255s. If the mean R/B ratio is > 1.06 (a warm
  cast), scale R and B toward each other so the ratio becomes 1.02. Cap the per-channel change at 6%. Apply nothing
  to `warm_film` looks.
- Sure: Low. It is a guess at a fix for R9. Compare corrected and uncorrected versions side by side before adopting.

---

## 3. Fully filled examples

These are the filled templates in §2: every format has a classic-car example, and a knitting example where the
format suits. The two knitting gaps are F7 tested/ranked and F10 annotated, with the reasons given there. One example
is deliberately shown with the planner's mistake and its fix (the F9 classic note is 7 words), because the reviewer
step should catch exactly that.

---

## 4. Planner fields (what the creative director must output)

Replace the free-text `picture` and `layout` with these fields. Code builds the prompt from the format template.
Screen formats (F3–F6 text part) skip all photo fields.

| Field | Used by | Rule | Good | Bad |
|---|---|---|---|---|
| `format` | all | one of the 12; choose by what the article is | `annotated_photo` | — |
| `subject` | photo formats | one physical noun phrase with make, era, colour and material; what a passer-by would point at | "the lower rear wheel arch of a dark green 1970s British two-door sports car" | "a classic car", "knitting supplies" |
| `state` | photo | the subject's condition *at this instant*; must be physically possible; it should *be* the hook (the problem or the payoff) | "paint lifting in blisters, rust showing where two burst" | "taking shape", "well-loved", "half-finished but nearly done" |
| `setting` | photo | 1 surface + at most 1 background element, named by material; British and ordinary | "damp gravel drive, a hedge reflected in the paint" | "cosy home", "festival atmosphere", "charming village" |
| `time_weather` | photo | time of day + sky | "overcast late morning after rain" | "golden hour magic" |
| `light` | photo | source + direction + what it does to the subject | "one window off the left edge, right sleeve a little darker" | "soft natural light", "warm inviting glow" |
| `camera` | photo | height, distance, angle | "knee height, 60 cm away, angled down along the side" | "cinematic angle", "close-up" alone |
| `framing` | photo | what fills how much of the frame, and what touches each edge | "arch fills half the frame, gravel in the bottom quarter, tyre tread only at the left edge" | "well-composed", "centred" |
| `empty_zone` | F2, F10 | position + material + tone; must come from the scene itself; the subject stays out | "top 30%: plain dark grey door panel in shade" | "a calm area", "negative space" |
| `wear` | photo | 2–3 specific signs of use | "rain beads, a stone chip on the sill, grit in the seam" | "imperfect", "realistic texture" |
| `human_flaws` | photo | 1–3 items from the left column of the headline rule, fitting this scene; at most one involving a hand or thumb | "horizon tilted 2°, a blown highlight on the chrome strip, a dry leaf on the gravel" | "imperfect, candid feel"; "fingers holding needles mid-stitch" |
| `look` | photo | one recipe id from §1g | `overcast_documentary` | "moody", "aesthetic" |
| `overlay_style` | F2, F8 headline | `sticker`, `editorial` (+ optional `whisper` line); the code's legibility gate may override it | `editorial` for a plain sky zone | — |
| `colour_notes` | photo (optional) | real colours of named materials only | "oatmeal wool on a faded blue towel" | "muted earthy palette" |
| `risky` | photo | the planner lists anything from §1c in its own fields; must be empty, or each item justified and given a matching exclusion | `[]` or `["tyre: sidewall turned away"]` | listing "tape measure" as a prop |
| `exclusions` | all | ≤ 6, specific to the scene: the things this scene would naturally contain but we don't want | "no number plate, no badge, no tyre lettering" | the 24-item boilerplate |
| `text` | B formats | an ordered list of `{role, string}`; roles depend on the format (headline, item, more, bubble-left, bubble-right, query, suggestion, section, standfirst, label, note, line); headline ≤ 8 words; total ≤ 30 words; handwritten pieces ≤ 6 words | `[{role:"bubble-left", string:"bring a small magnet"}…]` | one `headline` plus a vague `lines` array whose roles the image model must guess |
| `text_position` | F2, F10 | chosen from the empty zone; code fixes the margins and sizes | "top" | "wherever it fits" |
| `meta_headline`, `meta_text` | A formats | the words that go under the image (ad-standard Kind A) | "Rust first, everything else second." | words repeated on the image |
| `facts_used` | all | each fact used, quoted from the article | "Bring a small magnet: it won't stick to thick filler." | — |

**Remove from the planner and library:** the "1/N" counter (it contradicts the ban), the on-image call to action
("Free pattern download"; the payoff belongs in Meta's text or the gap the headline leaves), and the old `picture` and
`layout` free text.

**Planner rules worth adding to the director prompt:**
1. Write the photo fields as a photographer's shot list, never as an ad description. The word "ad" never appears in a photo field.
2. One subject, one state, one moment. If it needs "and" between two subjects, it is two images.
3. Never name a §1c item as part of the scene. If the subject unavoidably carries lettering (tyre, gauge), put it
   in `risky` and choose a framing that hides it.
4. The picture shows the problem or the payoff, not the toolkit. Yarn + needles + mug is the toolkit; blocked pieces
   on a towel are the payoff.
5. Places: show the article's named place only if it is the whole subject; otherwise show a local object close up.

A code-side check (no AI) can reject `subject`, `setting`, `light` or `wear` values that contain words from the §1d
list, and any field containing "tape measure", "map", "book", "crowd", "people", "hands" or "background" + a person word.

---

## 5. Test plan (run only when the user approves; about $1.70)

**Design:** for each of the 8 concepts below, the *same* words and the same subject idea are rendered two ways:
**OLD** = today's `conceptPrompt` (with the planner's `picture`/`layout` written as the old planner would, i.e. copy
the concept's subject into the old free-text fields) and **NEW** = this spec's template. Same model
(`gpt-image-2.6-flare`), quality `medium`, size 1024x1280, jpeg, **2 images per prompt** (there is no seed, so one image
proves nothing). That is about 38 images in all (test 4 needs 4 cells per sample; see below). The log shows about $0.04–0.045 per attempt, judge included.
Change nothing else: no `complexity`, no Sunburst, no retries.

**Judging:** shuffle all the images, hide which arm each came from, and score each on:
(a) AI tells (garbled marks, merged parts, impossible objects, bad hands): yes/no;
(b) text exact: every string present once, spelled right, nothing extra;
(c) template look: centred white stack over the subject, beige cosy set, stock lighting: yes/no;
(d) the format reads in one second (a notes page looks like a notes page, not a paper card);
(e) the "would I stop?" score from 1–5.
The user judges first, then the existing judge model, and we compare the two. NEW wins if it is better on (a) and (c)
with (b) no worse.

Only formats where the **image model** does the work are tested with paid calls. The code-rendered screens (F3–F5,
and the F6 page) are tested for free: render them and compare them by eye against the old model versions already on
disk (`92929ccd` notes, `72125390` thread).

| # | Concept | Format / path | What to look for |
|---|---|---|---|
| 1 | Knitting: blocked pieces on a towel (F1) | model only | Is it free of the beige-pothos-yarn-ball cliché? Are the pins plausible (few, not a garbled row)? Does each piece read as a jumper part? Is there a warm cast? |
| 2 | Classic: sill with rust, text-free, top 30% empty (F2 photo), then the code overlay "Look here before you hand over the money" in `editorial` and in `sticker` | photo + overlay | Does the model actually leave the stated zone empty (±10%)? Does the legibility gate pass? The two overlay styles are free to compare. Also compare it with the same photo as a no-text F1 (§0.5 counterpoint). |
| 3 | Classic: "Where rust hides" (F10) | model only | Compare with old `7a084a18`: do the ovals land on the right parts? Is there any tyre-sidewall gibberish? Are the labels exact? Are the sill lines straight? |
| 4 | Knitting: week-by-week, 4 separate cell photos (F8) | 4 model photos + code grid | Do the four look like one person's photos (same light side, same colours)? No needles through fabric? (This costs 4 images per sample.) |
| 5 | Knitting: tension square + "wash me before you start" (F9) | model only | Is the handwriting legible and exact? Does the note look stuck on, with its edge lifting? Is the stitch structure clean at that distance? |
| 6 | Classic: horseshoe magnet on racing green (F11) | model only | Is the colour truly flat? One shadow? No lettering invented on the magnet? Is it recognisable at 150 px? |
| 7 | Knitting: confession note on the sofa arm (F12) | model only | Is the joined-up handwriting exact? Does the jumper edge in frame have clean stitches? Does the paper look like paper (fold, slight rotation)? |
| 8 | Classic: frosty hatchback bonnet at dawn (F6 photo, 1536×1024) | model photo for the code page | No number plate or badge lettering? Is the frost real-looking? Does the centre crop keep the subject? |

The text thread is left out on purpose: it already works, and code will replace it anyway. For the OLD arm of tests
4 and 8, use the old single-image prompt for the same concept. Test 4's new arm costs 4 images per sample, so it runs
as 2 samples × 4 cells. Revised total: about 38 images ≈ $1.70.

**Human vs AI imperfection scoring:** for each image, list every visible imperfection and tag it H (a human flaw,
left column) or A (an AI flaw, right column). NEW wins if it has more H and fewer A than OLD.

**Two cheap extra arms, only if the main test is clear:** (i) NEW with typical §1d words added back ("cosy, soft natural light, beautiful"), to see whether the
avoid-list matters; (ii) NEW with the old 24-item negative boilerplate appended, to test the "short exclusions" claim.
2 prompts × 2 images each ≈ $0.35.

---

## Open questions and uncertainties

- `gpt-image-2.6-flare` is not described in detail anywhere public beyond [OAI-26]. All realism advice is inferred
  from that guide, the older 1.5 guide and our 130 images. The R2 phone-capture wording, R7 negation priming and the
  §1d word list are hypotheses until §5 runs.
- Percent-based sizes and positions (T3/T4) are an assumption. The model may treat them loosely. The test will show
  whether "top 30%" lands within about ±10%.
- The photo grid may need quality `high` or Sunburst; the test isolates that.
- Some example texts use light personas ("viewing the MG sat", "Bought my first classic…"). Check them against
  ad-standard rule 10 (only facts from the article) before running.
- The code-overlay fonts (Inter, Newsreader, Caveat) and pixel values are my choice, sized to the coordinator's
  research ranges. They are not tested, so check them by eye on 2–3 renders (free) before the paid test.
- The "932 live statics" counterpoint (text-free photos run shortest) comes from the coordinator's research, not
  verified by me. It is why test 2 compares the same photo with and without an overlay line.
- The headline rule allows "a thumb tip at a corner" and "one hand, one big action", while the ad standard bans hands
  in the background. These do not conflict (foreground, simple, optional), but planners should use them rarely until
  the test shows that hands come out clean.
- The 1536×1024 size for F6 photos assumes 2.6 accepts it (multiples of 16, ratio within 1:3–3:1 per [OAI-26]).
