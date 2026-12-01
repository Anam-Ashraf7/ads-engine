# AI policy check (Jev): how it works

Built 1 Dec 2026. Code: `server/jev.mjs` (talks to TypeSafe), `server/policy-ai.mjs` (questions and how answers are combined). Tests: `npm run test:policy-ai` (11 tests). The word check it helps is in [policy-check.md](policy-check.md).

**Status:** built and tested against a pretend TypeSafe. **Off** until `TYPESAFE_API_KEY` is set. Without a key, the word check works alone, exactly as before.

## 1. The problem, from first principles

- The word check reads **words**, not **meaning**. It is fast, free and never changes its mind, but it gets some things wrong:
  - "Murder mystery dinner" → blocked as a death (it's a game).
  - "Vote for the best pastel de nata" → blocked as politics on Meta in the EU (it's pastry).
  - "Beloved chef passed away" → **missed** (no word on the list).
- An AI can read meaning. But an AI can also be wrong, and it costs money per question.
- So: the word check stays the base. The AI gives a **second opinion**, with strict limits on what it may change.

## 2. Why Jev

- Jev (from TypeSafe AI) is built for decisions, not for writing. It answers typed questions with a **probability**: 0 = no, 1 = yes, 0.5 = unsure. That's exactly what a policy check needs.
- Cost: **$0.042 per million input tokens; output free** ([models](https://docs.typesafe.ai/models.md)). One ad check is about 1,100 tokens, so about **$0.00005 per ad**: 20,000 ads cost about $1.
- Source for everything below: [TypeSafe API reference](https://docs.typesafe.ai/api-reference), [Noul questions](https://docs.typesafe.ai/primitives/noul.md), [errors](https://docs.typesafe.ai/api/errors.md). Read 1 Dec 2026.

## 3. What we send

One request per ad: `POST https://api.typesafe.ai/v1/systemone`, with the key as `Authorization: Bearer …`.

- **state** (what Jev reads): the ad's text lines, the platform (Google or Meta), and the target countries.
- **questions**: five yes/no ("noul") questions. Each has an instruction plus examples of what counts as yes and as no:

| Question | Yes example | No example |
|---|---|---|
| Uses a real death, illness, accident, crime or bankruptcy to pull people in? | "Local man dies after…" | "Murder mystery dinner", "Charity run against cancer" |
| Clickbait or sensational? | "You won't believe…" | "Lisbon food festival: dates and tickets" |
| Promises an unlikely or uncheckable result? | "Lose 10 kg in a week" | "Best things to do this weekend" |
| Politics, an election, or a debated social issue? | "Vote No on Proposition 5" | "Vote for the best pastel de nata" |
| Says something about the reader's own traits (health, religion, money…)? | "Do you have diabetes?" | "Best prices for seniors" |

- **model**: `jev-1.14.0`, **pinned** on purpose. TypeSafe advises pinning, so a new model can't silently change our answers. Change it with `JEV_MODEL`.

## 4. How the answers are combined

Thresholds come from TypeSafe's suggested starting points: **yes ≥ 70%, no ≤ 30%**, unsure in between.

| Word check | Jev says | Result |
|---|---|---|
| found it | yes (≥ 70%) | keep it, note "AI check agrees" |
| found it | no (≤ 30%) | **lower one step**: block → person checks, person checks → note. Never removed. |
| found it | unsure | keep it, note "AI check unsure" |
| missed it | yes | **add** it as "person checks". The AI alone never blocks. |
| missed it | no / unsure | nothing |
| Jev off, slow (over 8 s), or broken | n/a | word check result **unchanged**, and the screen says the AI check failed and why |

So the AI can never make an ad pass with nobody looking, and it can never stop an ad on its own. Mechanical rules (capitals, punctuation, phone numbers, links) are not the AI's business: code is better at those.

Every create is still sent **paused**, so "person checks" means a person reads the notes before switching it on (and switching on needs approval, see [approvals.md](approvals.md)).

## 5. Settings (Render → Environment)

| Name | What | Default |
|---|---|---|
| `TYPESAFE_API_KEY` | Key from console.typesafe.ai/keys. Without it the AI check is off. | (none) |
| `JEV_MODEL` | Model version | `jev-1.14.0` |
| `JEV_YES` / `JEV_NO` | Thresholds | `0.7` / `0.3` |
| `JEV_TIMEOUT_MS` | Give up after | `8000` |
| `TYPESAFE_URL` | Only for testing against a pretend TypeSafe | the real one |

The key is added to the server's secret list, so it is blanked out of every reply and log.

## 6. Tested (1 Dec 2026)

- **11 automatic tests** with a pretend TypeSafe that answers in the documented shape:
  - the request matches the docs (URL, key header, pinned model, five noul questions with instructions and criteria)
  - false alarm lowered (Murder mystery: block → review)
  - real problem kept (Local man dies: AI agrees, still blocked)
  - unsure left alone
  - missed case added as review ("passed away")
  - Meta pastel no longer blocked
  - phone number untouched by the AI
  - errors 401, 429 and 529, a broken answer, and a timeout all leave the word check exactly as it was
  - no key means no request at all
  - cost maths
- **Real server over HTTP**, pointed at a pretend TypeSafe on this laptop. Results matched the table above for all 5 ads. The pretend server logged one request per ad, with the key header set and all five questions. Then I **switched the pretend TypeSafe off**: "Murder mystery dinner" was blocked again by the word check, with "Can't reach TypeSafe" recorded.
- **In the browser:** the "Check ad text" box showed "Blocks… The AI check failed: Can't reach TypeSafe" with TypeSafe off. With it on, it showed "Person checks… (AI check thinks this is a false alarm, 4%…)".

## 7. Known issues and limits

- **Not yet tested against the real Jev.** The pretend TypeSafe answers the way we told it to. The real Jev's answers on our ads are unknown until we have a key. First job then: run our known hard cases and tune the thresholds.
- TypeSafe lists known weak spots: counting, dates, double negatives, option order. Our questions avoid counting and dates.
- One more network call per ad: usually fast. If TypeSafe is slow, we wait at most 8 seconds and then fall back.
- Rate limits are set per account in TypeSafe's console and aren't published. Bulk checks could hit them (429 → fallback).
- The word-check message still says "Rewrite the ad…" even when the AI calls it a false alarm. The AI note follows it.
- Earlier we read that Jev is also available through Vercel's AI Gateway. Vercel's own docs (checked 1 Dec) don't mention it, so we use TypeSafe directly.
