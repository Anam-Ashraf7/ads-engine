# AI ad writer

`server/ad-writer.mjs` · route `POST /api/ai/write-ad` · tests `npm run test:writer` · real trial `node server/ad-writer-trial.mjs [model] [article-id]`

## Why it exists (first principles)

Every article we publish needs ads. Writing 10 headlines and 4 descriptions by hand, in the article's language, for each one does not scale. A language model can write a first draft in a few seconds for a fraction of a cent. But a model can break rules: it can make lines too long, invent facts or write clickbait. So the model only **drafts**. Our own code decides what is allowed.

## How it works

1. **Input:** the article's title, its text (200 to 6,000 characters), language, platform (Google or Meta) and countries.
2. **Spending cap first:** before every call we work out the *worst* possible cost: our input estimate plus the maximum output allowed. If that would go over `AI_SPEND_CAP_USD` (default $1), we refuse **before** anything is sent.
3. **One call to OpenAI** (Responses API) with:
   - strict JSON output, so we always get `headlines[]`, `descriptions[]` and paths, or Meta `versions[]`;
   - `store: false`, so OpenAI does not keep the conversation.
   The rules in the prompt:
   - only facts from the article;
   - no deaths, accidents or illness as a hook;
   - no clickbait, promises, personal attributes or politics;
   - the platform's length limits.
4. **Our own checks trim the result.** Lines that are too long, repeated, or have "!" in a headline are thrown away, and the reply lists each one with the reason. Google needs at least 3 headlines and 2 descriptions; if fewer are left, we retry **once** and tell the model what was wrong. We never retry more than once.
5. **The policy check** (word check, plus Jev when it is on) runs on what is left.
6. **Every call's real cost** goes into `server/logs/ai-spend.jsonl`, worked out from the token counts OpenAI returns. This happens even when the call fails, if it was billed.

Who can use it: **operator** and up. It is a "write" action: it spends a little AI money, never ad money.

## Generate ads on each campaign and site (one click)

Every campaign's Details page (Google and Meta) and every site page has a **Generate ads** button. One click opens a window that writes straight away. It needs nothing pasted, because the dashboard gathers the context itself:

- **Site:** its name, address, kind (for example a local news site for Lisbon), place and country. The country sets the language: PT gives Portuguese, ES Spanish, IT Italian, UK and US English.
- **Campaign:** its name and type, its keywords, and what people searched (Google). For Meta, who sees it.
- **What worked so far:** the past ads with their click and conversion rates. The AI learns from these angles but must not copy them.
- **The article page:** the server opens the landing page and reads its text, but **only pages on our own sites** (`server/sites.json`). It never opens any other page.

**What you see first is the ad itself**, drawn as people would see it (`src/live/AdPreview.tsx`):
- **Google:** a search result ("Sponsored", site name, address with the display path, a blue headline, the description). Google mixes the headlines and descriptions on its own, so **Show another mix** steps through other combinations.
- **Meta:** one Facebook/Instagram feed post per version: the text, a picture placeholder (until the image maker exists), the link bar with the headline, and a "Learn more" button.

These are close mock-ups, not exact copies: Google and Meta decide the final layout. Underneath, folded away: all the headlines and descriptions with character counts, any lines thrown away, and a folded list of exactly what the AI read, and whether the article page was read or not and why. Then it shows the ads after our checks, with **Write again** and **Copy ads** buttons.

On a **site** page the window has a **Google | Meta** switch. Each platform is written the first time it is opened, then kept, so switching back costs nothing.

Why: each site and campaign has its own place, language and audience. The writer should know them without a person typing them in.

Tested in the browser on 1 Dec, with real OpenAI calls:
- a UK Google campaign, written in English;
- a Rome Meta campaign, written in **Italian** on its own;
- a US site page.

There were no console errors.

**Known limit today:** the sample sites aren't in our site list, so no article page is read. The ads come only from the site and campaign facts, so they are generic. Once a real site is in `server/sites.json`, its article text is read and the ads become specific to that article.

## Pasting an article (Campaigns tab card)

Campaigns → Google Ads (or Meta) tab → **Write ads with AI**:
1. Paste an article, or pick a sample.
2. Click **Write**. The ads appear after our checks: kept lines with character counts, lines thrown away and why, policy notes, and the cost.
3. **Use in a new campaign** opens the normal New campaign form, already filled in. From there it is the usual path: the person adds keywords and a budget, the policy check runs again, the campaign is created **paused**, and switching it on needs the usual approval.

Tested in the browser on 1 Dec: a real write ($0.0003), the hand-off into the form, no console errors, and phone width.

## Model choice

Default: **`gpt-6-luna`**. It is the cheapest current OpenAI model that supports structured outputs:
- $0.10 per 1M input tokens, $0.50 per 1M output tokens;
- labelled "Latest · Cost efficiency";
- not on the deprecations page.

Sources, read 1 Dec 2026: developers.openai.com/api/docs/pricing, /models/gpt-6-luna, /deprecations.

To change it, set `AD_WRITER_MODEL` (and `AD_WRITER_EFFORT`, default `low`).

## Tested (1 Dec 2026), real OpenAI calls

Eight made-up articles: EN, PT, ES, IT, an obituary, a murder-mystery dinner, a cancer charity run, and a Meta pastry vote.

| Model | Cost per ad | Lines thrown away by our checks | Notes |
|---|---|---|---|
| gpt-6.1-terra | ~$0.0018 | 0 | Tidy |
| **gpt-6-luna** | **~$0.0003** | 4 of ~120 (too long) | Same quality to our eyes; the trimming caught every long line |

What the trial showed:
- The obituary ad did **not** mention the death; it was built around the chef's recipes and tavern.
- The cancer run ad did not lead with the illness.
- Every line we kept was within the length limits.

Total spent on all trials: $0.0159.

The trial also found **2 false alarms in our word check**, now fixed and tested:
- **"Repetition"** fired on every Google ad, because a place name appeared across 10 separate headlines. It now flags only repeats inside **one line** ("Buy Buy Buy").
- **"vote / votar"** blocked a pastry contest as politics on Meta in the EU. A vote next to a contest word ("awards", "concurso") is now marked for a person to read (review) instead of blocked. "Vote" without a contest word, and real election words, still block. Review does not hold an ad back by itself.

Route test against the real local server:
- Without a login: refused (401).
- Short article: refused with a plain message.
- Real call: 200, written with gpt-6-luna for $0.0003.
- The key does not appear in the reply.

## Known issues

- **The spending log is a file.** On Render the disk is not kept, so the $1 counter starts again from zero. The real hard stop must be a **budget on the OpenAI project** (OpenAI dashboard → Limits). Later, move the log into the database.
- Luna writes over-length lines more often than terra. Our checks catch them, but sometimes only 2 to 3 descriptions are left instead of 4.
- Headline Title Case is not consistent (for example "Octopus Salad And More").
- The card's sample articles are made up, with example.com addresses; they are for demos only.
- Meta versions are shown but can't yet be sent to the Meta create form (Google only for now).
- Google **Display** and Performance Max campaigns get search-style text and a search preview. Their real ads are image-led (responsive display ads). Writing per campaign type is not built yet.
- On sample campaigns "Generate ads" only shows and copies the ads: there is no real account to add them to.
- The Claude side of the blind writing test (D2) is not built; it needs the Anthropic key.
- The model is only asked to stick to facts; nothing checks every fact against the article. A person should still read ads before they go live.
