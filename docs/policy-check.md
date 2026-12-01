# Policy check: how it works

Code: `server/policy-check.mjs` (rules), `server/policy-words.mjs` (word lists). Tests: `npm run test:policy`.
Last updated: 1 Dec 2026. The AI second opinion (Jev) that fixes some known issues below: [policy-ai.md](policy-ai.md).

## 1. The problem, from first principles

- Google and Meta only show ads that follow their advertising policies.
- A person at Google or Meta does not read every ad. A machine reads it first, and people step in for some cases.
- If an ad breaks a rule, three things can happen:
  1. **The ad is rejected.** We lose time.
  2. **The ad runs, then is taken down.** We lose money and data.
  3. **The account is suspended.** This is the worst case. Google can suspend an account for some rules
     ("misrepresentation") **without warning**. A suspended account means no ads on any of our sites.
- So we check the ad text **before** we send it. We copy the platforms' rules as closely as we can.

## 2. Where it sits

```
person or AI writes an ad
        │
        ▼
 our input checks (lengths, fields)      ← already existed
        │
        ▼
 POLICY CHECK  ──── "block" ───► not sent. The form says why.
        │
        ├── "review" or "warn" ───► sent PAUSED, the findings shown to a person
        ▼
 Google / Meta (their own review)
```

It runs on every ad our server creates (Google and Meta, new campaign or new ad). You can also test any text with the
"Check ad text" box on the Campaigns page. It costs nothing and answers instantly.

## 3. How it decides: plain code, no AI

It reads the ad's text (headlines, descriptions, main text, link) and runs **rules**. Each rule is either:

- **A word list.** For example, the words for death, accidents, illness or arrests.
- **A pattern.** For example "two or more `!` in a row", or "8 or more digits that look like a phone number".

Before matching, the text is made simple:

- lower case
- accents removed, so "Morreu" and "morreu" are the same
- curly quotes made straight

**How a word matches.** Short words (under 5 letters) must be a **whole word**, so "die" never matches "diesel".
Longer words match **at the start of a word**, so "injur" matches "injured" and "injury".

**Languages.** The lists exist in English, Portuguese, Spanish and Italian. Every ad is checked against all four.

**Three levels of finding:**

| Level | What happens | Used when |
|---|---|---|
| **block** | The server refuses to send the ad | The platform's rule is clear-cut |
| **review** | Sent paused; a person must read the note | The rule needs judgement |
| **warn** | Shown only | Style advice |

## 4. The rules, one by one

| # | Rule | Level | Comes from |
|---|---|---|---|
| 1 | Death, accidents, illness, arrests, bankruptcy | block | Google Misrepresentation ("negative life events") |
| 2 | Clickbait phrases ("you won't believe", "shocking") | review | Google Misrepresentation; Meta ad standards |
| 3 | Big claims ("guaranteed", "miracle", "100%") | review | Google Misrepresentation ("unreliable claims") |
| 4 | Social issues and politics (elections, immigration, housing crisis…) | **block** on Meta when an EU country is targeted; review otherwise | Meta: no social-issue ads in the EU |
| 5 | "Are you…/Do you have…/Meet other…" plus a personal trait (religion, health, debt, age…) in the same sentence | block on Meta, review on Google | Meta personal attributes (their own examples: "Are you Christian?", "Do you have diabetes?") |
| 6a | Mostly capitals ("BEST EVENTS IN LISBON") | review | Google Editorial |
| 6b | Some words in capitals that are not known short forms (UK, EU, FREE…) | warn | Google Editorial |
| 6c | Repeated punctuation ("!!", "??") | review | Google Editorial |
| 6d | Gimmicky spacing ("F R E E") | review | Google Editorial |
| 6e | Two or more symbols or emoji in a row ("★★★") | review | Google Editorial |
| 6f | A phone number in the text (Google only; dates are ignored) | block | Google Editorial |
| 6g | The same word 4+ times (Google) or 3+ times (Meta) | warn | Google Editorial |
| 7 | Fake system messages ("virus detected", "you have 3 new messages") | block | Google Misrepresentation ("misleading design") |
| 8a | Link not a real address, or not https | block | Google Destination requirements |
| 8b | Link not on one of our own sites | review | Our rule: paid visitors only go to our pages |
| 8c | Shown domain differs from the link's domain | block | Google Destination requirements |

Each finding carries a link to the policy page it comes from, so a person can check us.

Findings are sorted worst first. The ad's overall result is its worst finding.

## 5. Known issues (tested, 30 Nov 2026)

**It blocks some harmless ads** (false alarms), because it sees words, not meaning:

| Ad text | What it said | Why it is wrong |
|---|---|---|
| "Murder mystery dinner in Sintra" | block | A game, not a death |
| "Fatal Attraction tribute show" | block | A film title |
| "Charity run against cancer" | block | A good cause, not fear |
| "Vote for the best pastel de nata" (Meta, PT) | block | A food poll, not politics |
| "Este evento es para solteros" (Meta) | block | Spanish "es" means "it is", not "you are" |
| Four headlines that all say "Lisbon" | warn | Normal for one city's site |

**It misses some bad ads**, because the words are not on a list:

| Ad text | What it said |
|---|---|
| "Grandmother passed away, family mourns" | nothing |

**Other limits:**

- **No images.** Text written inside an image is not checked.
- **Only four languages.** French or German text passes without being checked.
- **Keywords are not checked**, only the ad text.
- **The social-issue list is ours.** Meta's own category list is on a help page we could not read.
- **A pass is not an approval.** Google and Meta still do their own review.

**Fixed on 30 Nov 2026:**

- "es" matched inside words like "prices", so "Best prices for seniors" was blocked on Meta.
- Dates like "12.06.2026" were read as phone numbers, which would have blocked most event ads.

## 6. What would fix the rest: an AI check after the code

- Add a second step that only runs after the code check. An AI model reads the ad with the policy rules in front of it,
  and says block / review / OK with a reason.
- **Why both:**
  - The code is free, instant and always gives the same answer. It is good for the clear-cut rules.
  - The AI understands meaning. It would catch "passed away" and let "murder mystery dinner" through.
- **Proposed model:** Claude Haiku 5.5, Anthropic's cheapest model.
- **Cost estimate:** about $0.0007 per ad, or about $7 per 10,000 ads (list prices, Nov 2026; to be measured before
  switching on).
- **Not built yet.** It needs an Anthropic API key (spec, question Q-P3).

## 7. Settings to decide (spec, Section 13)

- **Q-P1:** which words to add or drop
- **Q-P2:** which rules block and which only ask a person
- **Q-P3:** the AI check
- **Q-P4:** real people's names in ads
