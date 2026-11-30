// node --test server/meta-create.test.mjs — creating your own Meta campaigns and ads, against a fake Graph API whose
// replies follow Meta's docs. Proves our checks and the requests we send, not that Meta accepts them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMeta, PREFIX } from './meta.mjs';
import { checkMetaAd, checkMetaCampaign } from './meta-create.mjs';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const cfg = { enabled: true, mode: 'sandbox', accounts: ['111'], pageId: '999', link: 'https://example.com', maxDaily: 10, monthlyCap: 20, capEveryHours: 2, capFirstRunSeconds: 60, graphBase: 'https://graph.facebook.com' };

const good = () => ({
  name: 'Lisbon events',
  link: 'https://lisbon-events.pt/whats-on',
  primaryText: 'Concerts, markets and festivals across Lisbon this week.',
  headline: 'What is on in Lisbon',
  description: 'Updated daily',
  cta: 'LEARN_MORE',
  image: { type: 'image/png', data: PNG },
  dailyBudget: 3,
  countries: ['GB'],
  notPolitical: true,
  notSpecialCategory: true,
});

// Fake Graph API: records requests; POSTs under act_<id> create objects; adimages returns a hash.
function fakeGraph({ objects = {}, edges = {}, failAt } = {}) {
  const calls = [];
  let next = 7000;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/v[\d.]+\//, '');
    const params = Object.fromEntries(init.method === 'POST' ? new URLSearchParams(init.body) : u.searchParams);
    calls.push({ method: init.method, path, params, headers: init.headers ?? {} });
    const reply = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
    if (init.method === 'POST') {
      if (failAt && path.endsWith(failAt)) return reply({ error: { message: 'Invalid parameter', code: 100 } }, 400);
      if (path.endsWith('/adimages')) return reply({ images: { [params.name]: { hash: 'abc123hash' } } });
      if (/^act_\d+\//.test(path)) {
        const id = String(next++);
        objects[id] = { id, status: params.status };
        return reply({ id });
      }
      return reply({ success: true });
    }
    if (edges[path]) return reply({ data: edges[path] });
    if (objects[path]) return reply(objects[path]);
    return reply({ error: { message: `Unknown path ${path}`, code: 100 } }, 400);
  };
  return { fetchImpl, calls };
}
const account = { act_111: { id: 'act_111', account_id: '111', name: 'Test', account_status: 1, currency: 'EUR', timezone_name: 'Europe/Lisbon' } };
const make = (g, over = {}) => createMeta({ cfg: { ...cfg, ...over }, token: 'EAAfaketokenfaketokenfaketoken', fetchImpl: g.fetchImpl, now: () => new Date('2026-11-25T10:00:00Z') });
const posts = (g) => g.calls.filter((c) => c.method === 'POST');

test('a correct campaign passes; long text only warns, because Meta only recommends lengths', () => {
  assert.deepEqual(checkMetaCampaign(good(), { maxDaily: 10 }).errors, []);
  const r = checkMetaAd({ ...good(), headline: 'A headline that is clearly longer than twenty-five', primaryText: 'x'.repeat(120) });
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 2);
});

test('the checks: link, text, button, image, budget, countries, and the two confirmations', () => {
  const e = (patch) => checkMetaCampaign({ ...good(), ...patch }, { maxDaily: 10 }).errors.join(' ');
  assert.match(e({ link: 'lisbon.pt' }), /https/);
  assert.match(e({ link: 'https://example.com/' }), /placeholder/);
  assert.match(e({ headline: ' ' }), /Headline is empty/);
  assert.match(e({ primaryText: '' }), /Primary text is empty/);
  assert.match(e({ cta: 'BUY_CRYPTO' }), /Button must be/);
  assert.match(e({ image: null }), /needs one/);
  assert.match(e({ image: { type: 'image/gif', data: PNG } }), /JPG or PNG/);
  assert.match(e({ image: { type: 'image/png', data: 'A'.repeat(12_000_000) } }), /our limit is 8 MB/);
  assert.match(e({ dailyBudget: 11 }), /cap of 10/);
  assert.match(e({ countries: [] }), /at least one country/);
  assert.match(e({ countries: ['FR'] }), /not in our list/);
  assert.match(e({ notPolitical: false }), /politics/);
  assert.match(e({ notSpecialCategory: undefined }), /housing, jobs, credit/);
});

test('an EU country needs both the beneficiary and the payer', () => {
  assert.match(checkMetaCampaign({ ...good(), countries: ['PT'] }, { maxDaily: 10 }).errors.join(), /beneficiary/);
  assert.match(checkMetaCampaign({ ...good(), countries: ['PT'], dsaBeneficiary: 'Lisbon Events' }, { maxDaily: 10 }).errors.join(), /beneficiary/);
  assert.deepEqual(checkMetaCampaign({ ...good(), countries: ['PT'], dsaBeneficiary: 'Lisbon Events', dsaPayor: 'Our Company Ltd' }, { maxDaily: 10 }).errors, []);
});

test('nothing reaches Meta when a check fails', async () => {
  const g = fakeGraph({ objects: { ...account } });
  const r = await make(g).steps.createCampaign('111', { ...good(), headline: '' });
  assert.equal(r.ok, false);
  assert.equal(r.httpStatus, 400);
  assert.equal(g.calls.length, 0);
});

test('create: image, campaign, ad set, creative, ad, in order, everything PAUSED', async () => {
  const g = fakeGraph({ objects: { ...account } });
  const r = await make(g).steps.createCampaign('111', { ...good(), countries: ['PT', 'GB'], dsaBeneficiary: 'Lisbon Events', dsaPayor: 'Our Company Ltd' });
  assert.equal(r.ok, true, r.summary);
  const [image, campaign, adset, creative, ad] = posts(g);
  assert.deepEqual([image, campaign, adset, creative, ad].map((c) => c.path), ['act_111/adimages', 'act_111/campaigns', 'act_111/adsets', 'act_111/adcreatives', 'act_111/ads']);
  assert.equal(image.params.bytes, PNG);
  assert.ok(image.params.name.endsWith('.png'));
  assert.equal(campaign.params.status, 'PAUSED');
  assert.equal(campaign.params.special_ad_categories, '[]');
  assert.ok(campaign.params.name.startsWith(`${PREFIX}Lisbon events-`));
  assert.equal(adset.params.status, 'PAUSED');
  assert.equal(adset.params.daily_budget, '300'); // 3 EUR in cents
  assert.deepEqual(JSON.parse(adset.params.targeting), { geo_locations: { countries: ['PT', 'GB'] } });
  assert.equal(adset.params.dsa_beneficiary, 'Lisbon Events');
  assert.equal(adset.params.dsa_payor, 'Our Company Ltd');
  const spec = JSON.parse(creative.params.object_story_spec);
  assert.equal(spec.page_id, '999');
  assert.deepEqual(spec.link_data, { link: 'https://lisbon-events.pt/whats-on', message: good().primaryText, name: 'What is on in Lisbon', description: 'Updated daily', image_hash: 'abc123hash', call_to_action: { type: 'LEARN_MORE', value: { link: 'https://lisbon-events.pt/whats-on' } } });
  assert.equal(ad.params.status, 'PAUSED');
  assert.equal(JSON.parse(ad.params.creative).creative_id, r.created.creative);
  for (const c of [campaign, adset, creative, ad]) assert.ok(c.headers['X-Client-Idempotent-Key']);
});

test('outside the EU the ad set carries no beneficiary or payer', async () => {
  const g = fakeGraph({ objects: { ...account } });
  await make(g).steps.createCampaign('111', good());
  const adset = posts(g).find((c) => c.path.endsWith('/adsets'));
  assert.equal(adset.params.dsa_beneficiary, undefined);
});

test('a refused step stops the rest and says what was made', async () => {
  const g = fakeGraph({ objects: { ...account }, failAt: '/adcreatives' });
  await assert.rejects(make(g).steps.createCampaign('111', good()), /Stopped after creating campaign, adSet \(all paused\)/);
  assert.equal(posts(g).filter((c) => c.path.endsWith('/ads')).length, 0);
});

test('no Facebook Page set: refused before anything is sent', async () => {
  const g = fakeGraph({ objects: { ...account } });
  const r = await make(g, { pageId: null }).steps.createCampaign('111', good());
  assert.match(r.summary, /Facebook Page/);
  assert.equal(g.calls.length, 0);
});

test('add ad: paused campaign gets a paused ad in its ad set', async () => {
  const g = fakeGraph({ objects: { ...account, 555: { id: '555', name: 'ae-meta-x', account_id: '111', status: 'PAUSED' } }, edges: { '555/adsets': [{ id: '600', name: 'ae-meta-x-adset', status: 'PAUSED' }] } });
  const r = await make(g).steps.addAd('555', good());
  assert.equal(r.ok, true);
  const ad = posts(g).find((c) => c.path.endsWith('/ads'));
  assert.equal(ad.params.adset_id, '600');
  assert.equal(ad.params.status, 'PAUSED');
});

test('add ad: a running campaign needs the typed confirmation, and the cap still applies', async () => {
  const objects = { ...account, 555: { id: '555', name: 'ae-meta-x', account_id: '111', status: 'ACTIVE' } };
  const edges = { '555/adsets': [{ id: '600', name: 'set', status: 'ACTIVE' }], 'act_111/insights': [{ spend: '5.00' }] };
  const g = fakeGraph({ objects, edges });
  await assert.rejects(make(g).steps.addAd('555', good()), (e) => e.httpCode === 409);
  assert.equal(posts(g).length, 0);
  const r = await make(g).steps.addAd('555', { ...good(), confirm: 'ENABLE 555' });
  assert.equal(posts(g).find((c) => c.path.endsWith('/ads')).params.status, 'ACTIVE');
  assert.equal(r.ok, true);
  const capped = fakeGraph({ objects, edges: { ...edges, 'act_111/insights': [{ spend: '25.00' }] } });
  await assert.rejects(make(capped).steps.addAd('555', { ...good(), confirm: 'ENABLE 555' }), /monthly cap/);
});

test('add ad: a campaign in another account is refused', async () => {
  const g = fakeGraph({ objects: { ...account, 777: { id: '777', name: 'theirs', account_id: '222', status: 'PAUSED' } } });
  await assert.rejects(make(g).steps.addAd('777', good()), (e) => e.httpCode === 403);
  assert.equal(posts(g).length, 0);
});
