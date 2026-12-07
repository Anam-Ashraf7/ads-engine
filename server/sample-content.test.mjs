import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadSampleContent } from './sample-content.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sample-'));
const file = join(dir, 's.json');
writeFileSync(file, JSON.stringify({ sites: { 'knit.example': { name: 'Knit', about: 'About knitting.', newsletter: 'Free, every Friday.', articles: [
  { title: 'A', url: 'https://knit.example/a', text: 'aaa' },
  { title: 'B', url: 'https://knit.example/b', text: 'bbb\n\nAll shops here are fictional examples for this sample site.', popular: true },
] } } }));

test('the named article, else the popular one; the site facts ride along', () => {
  const s = loadSampleContent(file);
  assert.equal(s.find('https://knit.example/a').title, 'A');
  assert.equal(s.find('https://www.knit.example/').title, 'B');
  assert.match(s.find('https://knit.example/').text, /^bbb[\s\S]*About the site \(Knit\): About knitting\. Free, every Friday\.$/);
});

test('unknown sites, bad addresses and a missing or broken file give nothing, never a crash', () => {
  const s = loadSampleContent(file);
  assert.equal(s.find('https://other.example/'), null);
  assert.equal(s.find('not a url'), null);
  assert.equal(loadSampleContent(join(dir, 'missing.json')).find('https://knit.example/'), null);
  writeFileSync(join(dir, 'bad.json'), '{ nope');
  assert.equal(loadSampleContent(join(dir, 'bad.json')).count, 0);
});
