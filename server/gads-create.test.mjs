// node --test server/gads-create.test.mjs — the campaign and ad checks, and the operations sent to Google. No network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adOperation, campaignOperations, charCount, checkAd, checkCampaign } from './gads-create.mjs';

const good = () => ({
  name: 'Lisbon events',
  finalUrl: 'https://lisbon-events.pt/whats-on',
  headlines: ['Events in Lisbon this week', 'Free and paid events', 'Plan your weekend'],
  descriptions: ['Concerts, markets and festivals across Lisbon, updated daily.', 'Find something to do tonight.'],
  path1: 'events',
  keywords: [{ text: 'lisbon events', matchType: 'PHRASE' }, { text: 'things to do in lisbon', matchType: 'BROAD' }],
  dailyBudget: 3,
  maxCpc: 0.4,
  countries: ['PT'],
  language: 'pt',
  notPolitical: true,
});

test('a correct campaign passes with no errors', () => {
  const { errors, campaign } = checkCampaign(good(), { maxDaily: 5 });
  assert.deepEqual(errors, []);
  assert.equal(campaign.eu, true);
  assert.equal(campaign.keywords.length, 2);
});

test("Google's ad limits: 3-15 headlines of 30, 2-4 descriptions of 90, paths of 15", () => {
  const e = (patch) => checkAd({ ...good(), ...patch }).errors;
  assert.match(e({ headlines: ['One', 'Two'] }).join(), /3 to 15/);
  assert.match(e({ headlines: Array.from({ length: 16 }, (_, i) => `Headline ${i}`) }).join(), /3 to 15/);
  assert.match(e({ headlines: ['A'.repeat(31), 'B', 'C'] }).join(), /31 characters; Google allows 30/);
  assert.deepEqual(e({ headlines: ['A'.repeat(30), 'B', 'C'] }), []);
  assert.match(e({ descriptions: ['Only one'] }).join(), /2 to 4/);
  assert.match(e({ descriptions: ['D'.repeat(91), 'E'] }).join(), /Google allows 90/);
  assert.match(e({ path1: 'p'.repeat(16) }).join(), /Google allows 15/);
  assert.match(e({ path1: '', path2: 'x' }).join(), /needs display path 1/);
  assert.match(e({ headlines: ['Same', 'same', 'Other'] }).join(), /twice/);
});

test('Chinese, Japanese and Korean characters count as two', () => {
  assert.equal(charCount('abc'), 3);
  assert.equal(charCount('東京'), 4);
  assert.match(checkAd({ ...good(), headlines: ['東'.repeat(16), 'B', 'C'] }).errors.join(), /32 characters/);
});

test('landing page must be a real https address', () => {
  assert.match(checkAd({ ...good(), finalUrl: 'lisbon-events.pt' }).errors.join(), /https/);
  assert.match(checkAd({ ...good(), finalUrl: 'http://lisbon-events.pt/' }).errors.join(), /https/);
  assert.match(checkAd({ ...good(), finalUrl: 'https://example.com/' }).errors.join(), /placeholder/);
});

test("budget can't pass the server's cap, and the price per click can't pass the budget", () => {
  assert.match(checkCampaign({ ...good(), dailyBudget: 6 }, { maxDaily: 5 }).errors.join(), /above this server's cap of 5/);
  assert.match(checkCampaign({ ...good(), maxCpc: 4 }, { maxDaily: 5 }).errors.join(), /cannot be more than the daily budget/);
  assert.match(checkCampaign({ ...good(), dailyBudget: 0 }, { maxDaily: 5 }).errors.join(), /more than 0/);
});

test('countries, language, keywords and the politics question are all required', () => {
  const e = (patch) => checkCampaign({ ...good(), ...patch }, { maxDaily: 5 }).errors.join();
  assert.match(e({ countries: [] }), /at least one country/);
  assert.match(e({ countries: ['FR'] }), /not in our list/);
  assert.match(e({ language: 'fr' }), /Pick a language/);
  assert.match(e({ keywords: [] }), /1 to 200/);
  assert.match(e({ keywords: [{ text: '[lisbon]', matchType: 'EXACT' }] }), /leave out/);
  assert.match(e({ keywords: [{ text: 'lisbon', matchType: 'FUZZY' }] }), /match type/);
  assert.match(e({ notPolitical: false }), /politics/);
  assert.match(e({ notPolitical: 'yes' }), /politics/);
});

test('repeated keywords are sent once', () => {
  const { campaign } = checkCampaign({ ...good(), keywords: [{ text: 'Lisbon  events', matchType: 'phrase' }, { text: 'lisbon events', matchType: 'PHRASE' }] }, { maxDaily: 5 });
  assert.deepEqual(campaign.keywords, [{ text: 'lisbon events', matchType: 'PHRASE' }]);
});

test('one all-or-nothing call: budget, PAUSED campaign, countries, language, ad group, ad, keywords', () => {
  const { campaign } = checkCampaign({ ...good(), countries: ['PT', 'ES'] }, { maxDaily: 5 });
  const { fullName, mutateOperations: ops } = campaignOperations('123', campaign, { prefix: 'ae-live-', stamp: '20261124120000' });
  assert.equal(fullName, 'ae-live-Lisbon events-20261124120000');
  const kinds = ops.map((o) => Object.keys(o)[0]);
  assert.deepEqual(kinds, ['campaignBudgetOperation', 'campaignOperation', 'campaignCriterionOperation', 'campaignCriterionOperation', 'campaignCriterionOperation', 'adGroupOperation', 'adGroupAdOperation', 'adGroupCriterionOperation', 'adGroupCriterionOperation']);
  const camp = ops[1].campaignOperation.create;
  assert.equal(camp.status, 'PAUSED');
  assert.equal(camp.containsEuPoliticalAdvertising, 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING');
  assert.equal(ops[0].campaignBudgetOperation.create.amountMicros, '3000000');
  assert.deepEqual(ops.slice(2, 4).map((o) => o.campaignCriterionOperation.create.location.geoTargetConstant), ['geoTargetConstants/2620', 'geoTargetConstants/2724']);
  assert.equal(ops[4].campaignCriterionOperation.create.language.languageConstant, 'languageConstants/1014');
  assert.equal(ops[5].adGroupOperation.create.cpcBidMicros, '400000');
  const rsa = ops[6].adGroupAdOperation.create.ad;
  assert.deepEqual(rsa.finalUrls, ['https://lisbon-events.pt/whats-on']);
  assert.equal(rsa.responsiveSearchAd.headlines.length, 3);
  assert.equal(rsa.responsiveSearchAd.path1, 'events');
  assert.equal(rsa.responsiveSearchAd.path2, undefined);
  for (const o of ops) assert.ok(!JSON.stringify(o).includes('customers/999'));
});

test('adding an ad targets the given ad group', () => {
  const { ad } = checkAd(good());
  const op = adOperation('customers/1/adGroups/55', ad);
  assert.equal(op.adGroupAdOperation.create.adGroup, 'customers/1/adGroups/55');
  assert.equal(op.adGroupAdOperation.create.ad.responsiveSearchAd.descriptions.length, 2);
});
