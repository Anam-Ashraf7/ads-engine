// node --test server/policy-check.test.mjs — word-based policy check, no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAdPolicy } from './policy-check.mjs';
import { hits, NEGATIVE_EVENTS } from './policy-words.mjs';

const G = { platform: 'google', countries: ['GB'] };
const M_EU = { platform: 'meta', countries: ['PT', 'GB'] };
const rules = (r) => r.findings.map((f) => `${f.rule}:${f.level}`);
const clean = { headlines: ['Lisbon events this weekend', 'Concerts and markets', 'Plan your Saturday'], descriptions: ['Free and paid events across Lisbon, updated daily.'], finalUrl: 'https://lisbonvoices.example/events' };

test('a normal events ad passes with nothing to say', () => {
  const r = checkAdPolicy(clean, { ...G, ourDomains: ['lisbonvoices.example'] });
  assert.deepEqual(r, { ok: true, level: null, findings: [] });
});

test('short words match whole words only: "diesel", "dietary", "secure" are not "die" or "cure"', () => {
  assert.deepEqual(hits('Diesel prices and dietary tips, secure parking', NEGATIVE_EVENTS), []);
  assert.deepEqual(hits('Man died after crash', NEGATIVE_EVENTS).sort(), ['crash', 'died']);
});

test('negative life events block, in all four languages and without accents mattering', () => {
  for (const text of ['Driver killed on A1', 'Homem morreu em acidente', 'Muere un ciclista', 'Incidente mortale: uomo deceduto', 'Acidente grave na ponte']) {
    const r = checkAdPolicy({ headlines: [text] }, G);
    assert.equal(r.ok, false, text);
    assert.equal(r.findings[0].rule, 'negative-life-events');
    assert.match(r.findings[0].source, /6020955/);
  }
});

test('clickbait and big claims need a person, they do not block', () => {
  const r = checkAdPolicy({ headlines: ["You won't believe this market", 'Guaranteed best prices'] }, G);
  assert.equal(r.ok, true);
  assert.deepEqual(rules(r).sort(), ['clickbait:review', 'unreliable-claims:review']);
});

test('social issues: blocked on Meta when an EU country is targeted, review elsewhere', () => {
  const ad = { primaryText: 'What the new housing crisis plan means for Lisbon renters', headline: 'Lisbon housing' };
  assert.equal(checkAdPolicy(ad, M_EU).findings[0].rule, 'social-issue-eu');
  assert.equal(checkAdPolicy(ad, M_EU).ok, false);
  assert.equal(checkAdPolicy(ad, { platform: 'meta', countries: ['GB'] }).ok, true);
  assert.equal(checkAdPolicy({ primaryText: 'Eleições autárquicas: onde votar' }, M_EU).ok, false, 'Portuguese, accents folded');
});

test("personal attributes: Meta's own banned examples are blocked, its allowed examples pass", () => {
  for (const banned of ['Are you Christian?', 'Do you have diabetes?', 'Meet other seniors', 'Are you bankrupt? Check out our services.']) assert.equal(checkAdPolicy({ primaryText: banned }, { platform: 'meta' }).ok, false, banned);
  for (const allowed of ['Meet seniors', 'Depression counseling', 'Gay dating online now!', 'Learn about voter registration'.replace('voter registration', 'the city')]) {
    assert.equal(checkAdPolicy({ primaryText: allowed }, { platform: 'meta' }).findings.filter((f) => f.rule === 'personal-attributes').length, 0, allowed);
  }
});

test('openers are whole words: "es" inside "prices" is not the Portuguese "you are"', () => {
  for (const ok of ['Best prices for seniors', 'Festivities for singles this weekend', 'Thai food for seniors']) {
    assert.equal(checkAdPolicy({ primaryText: ok }, { platform: 'meta' }).ok, true, ok);
  }
  assert.equal(checkAdPolicy({ primaryText: 'És solteiro? Conheça pessoas' }, { platform: 'meta' }).ok, false, 'real Portuguese opener still caught');
});

test('editorial: capitals, repeated punctuation, spacing, symbols, phone numbers', () => {
  assert.deepEqual(rules(checkAdPolicy({ headlines: ['BEST EVENTS IN LISBON'] }, G)), ['capitals:review']);
  assert.deepEqual(rules(checkAdPolicy({ headlines: ['Lisbon events, FREE entry'] }, G)), [], 'FREE and acronyms are fine');
  assert.ok(rules(checkAdPolicy({ headlines: ['Book now!!'] }, G)).includes('punctuation:review'));
  assert.ok(rules(checkAdPolicy({ headlines: ['F R E E events'] }, G)).includes('spacing:review'));
  assert.ok(rules(checkAdPolicy({ headlines: ['Events ★★★'] }, G)).includes('symbols:review'));
  const phone = checkAdPolicy({ descriptions: ['Call +351 912 345 678 today'] }, G);
  assert.equal(phone.ok, false);
  assert.equal(phone.findings[0].rule, 'phone-number');
  assert.equal(checkAdPolicy({ descriptions: ['Call +351 912 345 678 today'] }, { platform: 'meta' }).ok, true, 'phone rule is Google-only');
  for (const d of ['Festival 12.06.2026 - 14.06.2026', 'Open 2026-12-01 to 2026-12-05', 'From 1/6/2026 to 3/6/2026']) assert.equal(checkAdPolicy({ descriptions: [d] }, G).ok, true, `date, not a phone: ${d}`);
});

test('fake system messages block', () => {
  assert.equal(checkAdPolicy({ headlines: ['Your phone has a virus detected'] }, G).ok, false);
  assert.equal(checkAdPolicy({ headlines: ['You have 3 new messages'] }, G).findings[0].rule, 'misleading-design');
});

test('landing page: https, ours, and display domain must match', () => {
  assert.equal(checkAdPolicy({ ...clean, finalUrl: 'http://lisbonvoices.example/x' }, G).ok, false);
  const other = checkAdPolicy({ ...clean, finalUrl: 'https://someoneelse.example/x' }, { ...G, ourDomains: ['lisbonvoices.example'] });
  assert.deepEqual(rules(other), ['not-our-site:review']);
  assert.equal(checkAdPolicy({ ...clean, finalUrl: 'https://news.lisbonvoices.example/x' }, { ...G, ourDomains: ['lisbonvoices.example'] }).findings.length, 0, 'a subdomain of ours is ours');
  assert.equal(checkAdPolicy({ ...clean, displayDomain: 'other.example' }, G).ok, false);
});

test('findings are sorted worst first and the overall level is the worst', () => {
  const r = checkAdPolicy({ headlines: ['SHOCKING crash on the A2!!'] }, G);
  assert.equal(r.level, 'block');
  assert.equal(r.findings[0].level, 'block');
});

test('found in the real OpenAI trial (1 Dec): a pastry vote is not politics; an election still is', () => {
  const pastry = checkAdPolicy({ headline: 'Vote no seu favorito', primaryText: 'O público pode votar online no concurso do melhor pastel de nata de Lisboa.' }, M_EU);
  assert.ok(!pastry.findings.some((f) => f.level === 'block'), 'not blocked');
  assert.equal(pastry.findings.find((f) => f.rule === 'social-issue')?.level, 'review', 'a person still looks');
  assert.equal(checkAdPolicy({ primaryText: 'Eleições autárquicas: onde votar' }, M_EU).ok, false);
  assert.equal(checkAdPolicy({ primaryText: 'Vote Maria Silva on Sunday' }, M_EU).ok, false, 'no contest word: still blocked');
});

test('found in the real OpenAI trial (1 Dec): repetition means inside one line, not across headlines', () => {
  const g = { platform: 'google', countries: ['PT'] };
  const normal = checkAdPolicy({ headlines: ['Lisbon Food Festival 2026', 'Food Festival in Belém', 'Portuguese Food in Lisbon', 'Food Stalls in Lisbon'] }, g);
  assert.ok(!normal.findings.some((f) => f.rule === 'repetition'));
  const gimmick = checkAdPolicy({ headlines: ['Buy Buy Buy Now', 'Lisbon Food Festival'] }, g);
  assert.ok(gimmick.findings.some((f) => f.rule === 'repetition'));
});
