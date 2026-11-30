# Page scorer: how it works

Code: `server/page-scorer.mjs`. Tests: `npm run test:page`. Route: `POST /api/checks/page {url}`.
Last updated: 30 Nov 2026.

## 1. The problem, from first principles

- Our money loop: **pay for a visit** with a Google or Meta ad → the visitor reads our article → AdSense ads on the
  page **earn money** → profit if earnings are more than the cost.
- So the page the ad sends people to matters as much as the ad itself. A bad page fails in two ways:
  1. **The platforms reject it.** Google disapproves ads that lead to pages that don't work, that redirect to another
     site, that are parked ("coming soon"), copied, or have "more ads than original content". AdSense also refuses
     sites without enough original content.
  2. **It doesn't earn.** A broken or thin page means people leave, so we paid for nothing.
- The page scorer answers one question before we spend: **is this page OK to send paid visitors to?**

## 2. What it does, step by step

1. **Is it ours?** It only opens pages on a site listed in `server/sites.json` (subdomains count). Anything else is
   refused. This stops the tool being used to open random web addresses.
2. **Open the page.** It fetches the page like a browser would, with a 10-second limit, reading at most 3 MB. It
   follows redirects and remembers where it landed.
3. **Find the article text.** It takes the largest `<article>` block. If there is none, it takes `<main>`, and if that
   is missing, `<body>`. Then it removes menus, headers, footers, side bars, forms, scripts and styles. What is left
   is the text a reader actually reads.
4. **Measure:**
   - the number of words in that text
   - the number of ad slots in the page (AdSense `<ins class="adsbygoogle">` boxes and Google ad frames)
   - words per ad slot
   - the page title and main heading
   - the "canonical" link (where the page says its original is)
   - whether the page asks not to be indexed
   - whether AdSense Auto ads is on
5. **Apply the rules** (next section) and give a verdict:
   - **fail**: any rule failed
   - **warn**: no fail, but at least one warning
   - **ok**: nothing found

## 3. The rules

| Rule | Result | Logic |
|---|---|---|
| Not working | fail | The page answered an error (400 or above) or did not answer at all |
| Not https | fail | The final address is not https |
| Redirects away | fail | It landed on a different site than asked (www. is ignored) |
| Parked | fail | Title, heading or first lines say "coming soon", "under construction", "domain for sale" (4 languages) |
| Thin | fail | Fewer than **300** words of article text |
| Short | warn | Fewer than **500** words |
| Copied | fail | The canonical link points to another site, so the page itself says it is a copy |
| Too many ads | fail | Fewer than **150** words per ad slot |
| Many ads | warn | Fewer than **250** words per ad slot |
| Auto ads | info | Auto ads is on, so Google adds more ads when the page runs. Our count is too low. |
| Noindex | warn | The page asks search engines not to list it. Fine for ads, but often a sign of a thin page. |
| Sensitive: negative events | warn | The article is about deaths, accidents, crime… Ads for it must not use that as the hook. |
| Sensitive: social issues | warn | Politics or social issues. Meta ads for it are not allowed in the EU. |

The sensitive-topic rules use the **same word lists** as the policy check. If a page has a sensitive topic, the
future ad writer should know before it writes.

**The numbers (300, 500, 150, 250) are ours.** Google's pages give no numbers. They say "enough original content"
and "not more ads than content". We picked these numbers as a starting point (spec questions Q-S1, Q-S2).

## 4. Known issues (tested, 30 Nov 2026)

| Case | What it says | Why it is wrong |
|---|---|---|
| An article titled "Coming soon: a new museum opens in Belém" | fail (parked) | The words "coming soon" are about the news, not the page |
| A page built only with JavaScript (an app that draws the text in the browser) | fail, 0 words | We read the page as sent and do not run JavaScript. Most news and WordPress sites send real text, so this is rare. |
| An address that redirects to the mobile site m.oursite.com | fail (redirects away) | Only "www." is treated as the same site |

**Other limits:**

- **Ads from other networks are not counted.** Only AdSense slots are. Ads added by JavaScript after loading aren't
  counted either. The real ad count can be higher.
- **The guess at the article text can be off.** Some site designs put comments or "related posts" inside the
  article block, which adds words. Some designs have no article block, which can let side text in.
- **"Copied" is only what the page admits.** We read the canonical link. We do not compare the text with other
  sites, or with our own other sites (question Q-S3, needs the database).
- **Sites that block robots.** Some sites block automated visitors (Cloudflare checks, for example). We would see an
  error and say "not working" even though people can read the page.
- **Not checked:** page speed, how it looks on a phone, pop-ups, cookie walls. Google's "landing page experience"
  looks at these too.
- **One page at a time, nothing saved.** No history and no batch of pages yet. Both need the database.

## 5. Settings to decide (spec, Section 13)

- **Q-S1:** minimum words
- **Q-S2:** words per ad
- **Q-S3:** comparing our own sites with each other
- **Q-S4:** marking AI-written articles
