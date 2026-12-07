import test from 'node:test';
import assert from 'node:assert/strict';
import { publicSiteFacts } from './ad-material.mjs';

test('campaign facts never become ad material; what the site is does', () => {
  const ctx = 'Site: Novacare Hoboken (novacarehoboken.com); Kind of site: local news and guide site for Hoboken, New Jersey, US; Campaign: Hoboken; Who sees it: People within 15 km; What worked so far: “Version B” 1.31% click rate';
  const out = publicSiteFacts(ctx);
  assert.equal(out, 'Site: Novacare Hoboken (novacarehoboken.com); Kind of site: local news and guide site for Hoboken, New Jersey, US');
  assert.doesNotMatch(out, /15 km|click rate|Version B|Campaign/);
  assert.equal(publicSiteFacts('Site: X\nWho sees it: everyone'), 'Site: X');
  assert.equal(publicSiteFacts(undefined), '');
});
