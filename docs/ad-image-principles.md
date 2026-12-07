# Ad image principles (the judge)

Approved on 3 Dec 2026. Every image the image maker makes is checked against these rules before a person sees it. The reference images are in `docs/ad-image-reference/`.

## Why (first principles)

People scroll fast and decide in a fraction of a second. An image that looks like an ad, looks fake, or makes a promise the article doesn't keep gets skipped, costs more, or hurts trust in the site. So the image must look like a real moment from the article, say one clear fact fast, and be honest.

The rules come from marketers who run ads and from measured studies, not only from Meta's and Google's own advice.

## The rules

1. **Look like a post, not an ad.** Polished "designed" ads lose to native-looking ones. *Barry Hott; Motion data on 578,750 ads: text-forward 11.6% winners vs high-production 6.97%.*
2. **A real photo, not an illustration.** *Measured: Taboola +19% (travel, 7.8M clicks) and +89%; ProPublica's Facebook tests on news articles.*
3. **It must not look AI-made.** Avoid a glossy finish, strong colour, perfect symmetry, waxy skin, and garbled signs. *Measured: Columbia/Harvard with Taboola, 500M views. AI ads do as well as human ones unless they look AI.*
4. **One clear subject.** A hand or a person doing the thing helps (holding the food, at the stall). *Taboola creative guidance.*
5. **One big headline, a few words, read first.** *Alex Cooper, Dara Denney, Obvi founders.*
6. **Facts, not hype.** Use dates, places and numbers from the article only. "It's back" and news hooks work. *Outbrain, 3.3M headlines: hype words win clicks but readers leave sooner. Motion: newness hooks lead.*
7. **No clickbait.** No "you won't believe", no all caps, no "!!!", no shock or disaster pictures. *Meta can mark the whole Page or domain low quality (Jon Loomer).*
8. **Text on the image: Meta yes, Google no.** Meta images carry the headline. Google and native images stay clean, and the words go in the text fields. *Taboola: no text +42% clicks.*
9. **Many genuinely different versions, refreshed about weekly.** *Jon Loomer; Revcontent, 1.1M ads: clicks roughly halve by day 7.*

### Added 3 Dec (after every image failed): the words must convince a stranger

The first 9 rules made images look right, but the words only said the site exists ("Hoboken Local Guide"). Research
on people who grow local news sites and newsletters with Meta ads added these (sources at the end, under "Convincing words"):

10. **Never just "this site exists".** Every ad needs a reason to stop, one specific thing the reader gets, and one next step.
11. **Start from the reader's want, not the brand.** Strangers don't know us, so open with their place or interest ("Something to do in Hoboken this weekend?"). *Eugene Schwartz's awareness levels, via Ralph Burns (Tier 11) and Demand Curve.*
12. **Be specific.** A number, a day, a street, a real story. The best ads are often the site's most-read stories. *Local Media Association: New Bedford Light, Mississippi Today (900+ sign-ups at about $1).*
13. **Say what it is and that it is free.** "Free weekly guide to [town]". Free offers beat paid. *Matt McGarry (via SparkLoop); Center for Media Engagement, UT Austin.*
14. **One easy next step** ("Read it free", "See this week's list"). *Gunnar Holm, Billy Howell.*
15. **Proof only if real** ("Join 3,500+ local readers"). Never invent numbers. *McGarry; Howell.*

## Decisions (3 Dec)

- **No logo on the image.** The Page name and photo above the ad already show who it is from (Hott, Obvi founders, Alex Cooper).
- **Starting picture:** the article's own photo, even if that photo is AI-made. Only if the article has none does the AI draw a new realistic one.
- **Words on the image:** the AI writes them first. If our tests show spelling errors, switch to our code adding the words.
- **Formats:** both references are approved: "headline + phone photo" and "postcard" (the format Going uses).
- **Four images per click, Meta 4:5 and 1:1 first.** Google comes later.
- **Model:** `gpt-image-2.6-flare`, medium quality, about $0.04 per image (measured 2–3 Dec). `gpt-image-2` is deprecated.

## The reference images

| File | Format | Notes |
|---|---|---|
| `meta-headline.jpg` | Meta 4:5, headline band over a phone photo | Passes all rules. |
| `meta-postcard.jpg` | Meta 4:5, handwritten postcard over a photo | **Flaw:** the AI added a chalkboard menu ("Pastéis de Bacalhau…") that is not in the article. The judge must catch invented words like this. |
| `google-clean.jpg` | Google 1:1, no words | Passes. |

The `.prompt.json` file next to each image is the exact request that made it. The article and the brand are made up.

## Known gaps

- Most measured data is old (2012–2018) or published by ad platforms, which have an interest in the results.
- None of the studies tested static images for events or news specifically.
- The Google experts we looked for have published nothing on images.

## Sources (read 3 Dec 2026)

- Barry Hott: practicalecommerce.com/ugly-ads-perform-best-marketer-says
- Motion creative benchmarks 2026: runneth.com/thumbstop-pulse/creative-benchmarks-2026
- Obvi founders on statics: runneth.com/blog/static-ads-creative-strategy
- Alex Cooper: alexcooper.beehiiv.com/p/7-rules-for-high-converting-static-ads
- Dara Denney: runneth.com/library/talk/this-one-ad-format-wins-for-dara-denney-s-clients/
- Jon Loomer: jonloomer.com/fundamental-principles-creating-meta-ads/ ; jonloomer.com/low-quality-ad-content-and-post-click-experiences/
- Going's ads: runneth.com/library/brands/going
- Taboola travel report 2018: taboola.com/documents/travel-global-native-advertising-2018.pdf
- AI in Disguise (Columbia/Taboola): columbia.edu/~on2110/Papers/AI_in_disguise.pdf
- ProPublica / UT Austin tests: mediawell.ssrc.org/news-items/images-that-generate-clicks-among-both-liberals-and-conservatives-center-for-media-engagement/
- Outbrain / HubSpot headlines: outbrain.com/blog/hubspot-outbrain-ebook/
- Revcontent creative fatigue: everflow.io/post/guest-post-you-can-beat-a-poor-placement-but-youll-never-beat-a-poor-creative

### Convincing words (read 3 Dec 2026; operator-reported numbers, not independently checked)

- Inbox Collective, Meta ads for newsletters: https://inboxcollective.com/why-you-should-run-meta-ads-in-2027-to-grow-your-newsletter/
- Matt McGarry via SparkLoop: https://sparkloop.app/blog/how-to-grow-your-newsletter-with-fb-and-tiktok-ads
- Center for Media Engagement (via Nieman Lab), logo images lose: https://niemanlab.org/2018/09/what-works-and-doesnt-for-advertising-your-news-organizations-subscriptions
- Local Media Association, Meta accelerator results: https://localmedia.org/2022/12/tips-for-creating-successful-facebook-ads-for-newsletter-acquisition/
- Gunnar Holm (Oslo events newsletter): https://sparkloop.app/blog/friday-feature-gunnar-holm
- Billy Howell, local newsletter to 3,500: https://localmediahq.beehiiv.com/p/the-facebook-ad-strategy-that-grew-billy-howell-s-local-newsletter-to-3-500-subscribers
- Ralph Burns, awareness levels: https://www.socialmediaexaminer.com/how-to-customize-facebook-ads-customer-awareness-principles-ralph-burns/
- Demand Curve, making ads: https://www.demandcurve.com/growth/make-ads
- RJI, advertising on Meta: https://rjionline.org/news/advertising-on-meta/
