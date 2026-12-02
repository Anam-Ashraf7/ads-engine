// node --test server/access.test.mjs — people, roles, approvals and owner confirmation, on a real (in-memory) Postgres.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { openDb } from './db.mjs';
import { checkPassword, classify, createAccess, hashPassword } from './access.mjs';

const SECRET = 'x'.repeat(40);
async function setup({ loginRequired = true } = {}) {
  const db = await openDb({ memory: true });
  let clock = Date.parse('2026-12-01T10:00:00Z');
  const access = createAccess({ db, secret: SECRET, secure: false, loginRequired, now: () => clock });
  await access.bootstrap({ name: 'Admin', password: 'owner-password-1' });
  const owner = (await db.query(`select * from people where name = 'admin'`)).rows[0];
  // People made directly, as an admin would through the screen.
  const make = async (name, role) => {
    const r = await access.addPerson(owner, { name, role });
    const token = r.setupLink.split('token=')[1];
    await callGate(access, 'POST', '/api/setup-password', { token, password: `${name}-password-1` });
    return (await db.query('select * from people where name = $1', [name])).rows[0];
  };
  return { db, access, owner, make, tick: (ms) => (clock += ms) };
}

/** Calls the gate like the server does; returns { code, body, headers } or null when it let the request through. */
async function callGate(access, method, path, body, cookie) {
  const req = Readable.from(body ? [JSON.stringify(body)] : []);
  Object.assign(req, { method, url: path, headers: { host: 'x', ...(cookie ? { cookie } : {}) } });
  let out = null;
  const res = { writeHead: (code, headers) => (out = { code, headers }), end: (b) => (out.body = JSON.parse(b)) };
  const answered = await access.gate(req, res, new URL(path, 'http://x'));
  return answered ? out : { through: true, person: req.person };
}
const loginCookie = async (access, name, password) => {
  const r = await callGate(access, 'POST', '/api/login', { name, password });
  assert.equal(r.code, 200, `login ${name}`);
  return r.headers['Set-Cookie'].split(';')[0];
};

test('passwords are hashed, and checked', async () => {
  const h = await hashPassword('correct horse battery');
  assert.match(h, /^scrypt\$/);
  assert.ok(!h.includes('correct'));
  assert.equal(await checkPassword('correct horse battery', h), true);
  assert.equal(await checkPassword('wrong', h), false);
  assert.equal(await checkPassword('x', null), false);
});

test('what each request is: reads, writes, and money actions', async () => {
  const lookups = { googleDaily: async () => 20, metaDaily: async () => 30 };
  const c = (route, ctx) => classify(route, { method: 'POST', match: [null, '123'], account: '1', ...ctx }, lookups);
  assert.equal((await c('campaigns', { method: 'GET' })).kind, 'read');
  assert.equal((await c('check-ad', {})).kind, 'read');
  assert.deepEqual(await c('write-ad', {}), { kind: 'write', min: 'operator', action: 'ai.write-ad' }, 'AI writing: operators and up, no ad money');
  assert.deepEqual(await c('status', { body: { status: 'PAUSED' } }), { kind: 'write', min: 'operator', action: 'google.pause' });
  const on = await c('status', { body: { status: 'ENABLED' } });
  assert.equal(on.kind, 'spend');
  assert.equal(on.phrase, 'switch on 123');
  assert.equal(on.stepConfirm, 'ENABLE 123');
  assert.equal((await c('meta-status', { body: { status: 'ACTIVE' } })).kind, 'spend');
  assert.equal((await c('budget', { body: { dailyUsd: 10 } })).kind, 'write', 'lowering 20 → 10 is not held up');
  const up = await c('budget', { body: { dailyUsd: 25 } });
  assert.equal(up.kind, 'spend');
  assert.equal(up.phrase, 'budget 123 to 25');
  assert.equal((await c('meta-budget', { body: { daily: 40 } })).kind, 'spend');
  assert.equal((await classify('budget', { method: 'POST', match: [null, '9'], body: { dailyUsd: 5 } }, { googleDaily: async () => { throw new Error('down'); } })).kind, 'spend', 'unknown current budget counts as a raise');
  assert.equal((await c('add-ad', { body: {} })).kind, 'write');
  assert.equal((await c('add-ad', { body: { confirm: 'ENABLE 123' } })).kind, 'spend', 'an ad on a running campaign starts spending');
  assert.equal((await c('something-new', {})).min, 'admin', 'unknown routes are admin-only');
});

test('login: own name and password; a role change logs the person out everywhere', async () => {
  const { access, owner, make } = await setup();
  await make('maria', 'operator');
  assert.equal((await callGate(access, 'POST', '/api/login', { name: 'maria', password: 'nope' })).code, 401);
  const cookie = await loginCookie(access, 'Maria', 'maria-password-1');
  const through = await callGate(access, 'GET', '/api/campaigns', null, cookie);
  assert.equal(through.person.role, 'operator');
  await access.changePerson(owner, through.person.id, { role: 'viewer' });
  assert.equal((await callGate(access, 'GET', '/api/campaigns', null, cookie)).code, 401, 'old session no longer works');
  assert.equal((await callGate(access, 'GET', '/api/campaigns')).code, 401, 'no cookie, no entry');
});

test('setup links work once and expire', async () => {
  const { access, owner, tick } = await setup();
  const r = await access.addPerson(owner, { name: 'joao', role: 'manager' });
  const token = r.setupLink.split('token=')[1];
  assert.equal((await callGate(access, 'POST', '/api/setup-password', { token, password: 'short' })).code, 400);
  assert.equal((await callGate(access, 'POST', '/api/setup-password', { token, password: 'joao-password-1' })).code, 200);
  assert.equal((await callGate(access, 'POST', '/api/setup-password', { token, password: 'joao-password-2' })).code, 400, 'used up');
  const r2 = await access.resetPerson(owner, (await access.listPeople()).find((p) => p.name === 'joao').id);
  tick(73 * 3_600_000);
  assert.equal((await callGate(access, 'POST', '/api/setup-password', { token: r2.setupLink.split('token=')[1], password: 'joao-password-3' })).code, 400, 'expired after 72 h');
});

test('roles: a viewer changes nothing; an operator can pause but not switch on alone', async () => {
  const { access, make } = await setup();
  const viewer = await make('vera', 'viewer');
  const op = await make('otto', 'operator');
  const ctx = (route, body) => ({ method: 'POST', body, match: [null, '555'], account: '1', path: `/api/campaigns/555/${route}` });
  assert.equal((await access.authorize(viewer, 'status', ctx('status', { status: 'PAUSED' }))).reply[0], 403);
  assert.equal((await access.authorize(op, 'status', ctx('status', { status: 'PAUSED' }))).run, true);
  const asked = await access.authorize(op, 'status', ctx('status', { status: 'ENABLED' }));
  assert.equal(asked.reply[0], 202);
  assert.equal(asked.reply[1].pending, true);
});

test('approvals: someone else must approve; it then runs with the step confirmation; nobody approves their own', async () => {
  const { access, make } = await setup();
  const op = await make('otto', 'operator');
  const mgr = await make('mila', 'manager');
  const mgr2 = await make('max', 'manager');
  const ctx = { method: 'POST', body: { status: 'ENABLED' }, match: [null, '555'], account: '1', path: '/api/campaigns/555/status' };
  const { approvalId } = (await access.authorize(op, 'status', ctx)).reply[1];
  const ran = [];
  const execute = async (a) => (ran.push(a), { ok: true, summary: 'Google says ENABLED.' });
  await assert.rejects(access.decide(op, approvalId, 'approve', null, execute), /Only a manager/);
  const own = (await access.authorize(mgr, 'status', ctx)).reply[1].approvalId;
  await assert.rejects(access.decide(mgr, own, 'approve', null, execute), /someone else/);
  const r = await access.decide(mgr, approvalId, 'approve', null, execute);
  assert.equal(r.ok, true);
  assert.equal(ran[0].body.confirm, 'ENABLE 555', 'the approved run carries the live-mode confirmation');
  await assert.rejects(access.decide(mgr2, approvalId, 'approve', null, execute), /done, not waiting/);
  const list = await access.listApprovals('all');
  assert.equal(list.find((a) => a.id === approvalId).status, 'done');
});

test('approvals expire after 24 hours, can be rejected or cancelled', async () => {
  const { access, make, tick } = await setup();
  const op = await make('otto', 'operator');
  const mgr = await make('mila', 'manager');
  const ctx = (id) => ({ method: 'POST', body: { status: 'ENABLED' }, match: [null, id], account: '1', path: `/api/campaigns/${id}/status` });
  const a1 = (await access.authorize(op, 'status', ctx('1'))).reply[1].approvalId;
  const a2 = (await access.authorize(op, 'status', ctx('2'))).reply[1].approvalId;
  const a3 = (await access.authorize(op, 'status', ctx('3'))).reply[1].approvalId;
  await access.decide(mgr, a2, 'reject', 'not this week', async () => assert.fail('must not run'));
  const routes = access.routes(async () => ({ ok: true }));
  const cancel = routes.find((r) => r[2] === 'approvals-cancel');
  await assert.rejects(cancel[3](null, [null, String(a3)], {}, null, mgr), /Only the person who asked/);
  await cancel[3](null, [null, String(a3)], {}, null, op);
  tick(25 * 3_600_000);
  await assert.rejects(access.decide(mgr, a1, 'approve', null, async () => assert.fail('must not run')), /expired/);
  const byId = Object.fromEntries((await access.listApprovals('all')).map((a) => [a.id, a.status]));
  assert.deepEqual([byId[a1], byId[a2], byId[a3]], ['expired', 'rejected', 'cancelled']);
});

test('owner: no second person, but must type the exact phrase', async () => {
  const { access, owner } = await setup();
  const ctx = (extra) => ({ method: 'POST', body: { dailyUsd: 50, ...extra }, match: [null, '777'], account: '1', path: '/api/campaigns/777/budget' });
  const lookups = { googleDaily: async () => 20 };
  const first = await access.authorize(owner, 'budget', ctx({}), lookups);
  assert.equal(first.reply[0], 428);
  assert.equal(first.reply[1].phrase, 'budget 777 to 50');
  assert.equal((await access.authorize(owner, 'budget', ctx({ ownerConfirm: 'budget 777 to 500' }), lookups)).reply[0], 428, 'a different amount is not the same phrase');
  const ok = await access.authorize(owner, 'budget', ctx({ ownerConfirm: '  Budget 777 to 50 ' }), lookups);
  assert.equal(ok.run, true);
  assert.equal(ok.body.ownerConfirm, undefined, 'the phrase is not passed on');
  const on = await access.authorize(owner, 'status', { method: 'POST', body: { status: 'ENABLED', ownerConfirm: 'switch on 777' }, match: [null, '777'], account: '1', path: '/x' });
  assert.equal(on.body.confirm, 'ENABLE 777');
});

test('people rules: admins cannot touch owners; nobody demotes themself; the last owner stays', async () => {
  const { access, owner, make } = await setup();
  const admin = await make('ana', 'admin');
  await assert.rejects(access.addPerson(admin, { name: 'boss', role: 'owner' }), /Only an owner/);
  await assert.rejects(access.changePerson(admin, owner.id, { role: 'viewer' }), /Only an owner/);
  await assert.rejects(access.changePerson(admin, admin.id, { role: 'owner' }), /owner/);
  await assert.rejects(access.changePerson(owner, owner.id, { active: false }), /your own/);
  await assert.rejects(access.addPerson(admin, { name: 'ana', role: 'viewer' }), /already exists/);
  await assert.rejects(access.addPerson(admin, { name: 'bad name!', role: 'viewer' }), /Login name/);
  const second = await make('olga', 'owner');
  await access.changePerson(second, owner.id, { role: 'admin' });
  await assert.rejects(access.changePerson(admin, second.id, { active: false }), /Only an owner/);
  const ops = await make('otto', 'operator');
  await assert.rejects(access.addPerson(ops, { name: 'x1', role: 'viewer' }), /Only an admin/);
});

test('every decision is written to the log', async () => {
  const { db, access, make } = await setup();
  const op = await make('otto', 'operator');
  await access.authorize(op, 'status', { method: 'POST', body: { status: 'ENABLED' }, match: [null, '9'], account: '1', path: '/x' });
  await access.authorize(op, 'cleanup', { method: 'POST', body: {}, match: [], account: '1', path: '/api/cleanup' });
  const { rows } = await db.query('select person_name, action, outcome from audit_log order by id');
  const seen = rows.map((r) => `${r.person_name}:${r.action}:${r.outcome}`);
  assert.ok(seen.includes('otto:google.switch-on:requested'));
  assert.ok(seen.includes('otto:cleanup:refused'));
  assert.ok(seen.includes('admin:people.add:done'));
});

test('a laptop with no password: everyone is the built-in local owner', async () => {
  const { access } = await setup({ loginRequired: false });
  const r = await callGate(access, 'GET', '/api/campaigns');
  assert.equal(r.through, true);
  assert.equal(r.person.role, 'owner');
});

test('a request from another site is refused before anything else', async () => {
  const { access } = await setup();
  const req = Readable.from([]);
  Object.assign(req, { method: 'POST', url: '/api/campaigns/1/status', headers: { host: 'x', origin: 'https://evil.example' } });
  let code = 0;
  await access.gate(req, { writeHead: (c) => (code = c), end: () => {} }, new URL('/api/campaigns/1/status', 'http://x'));
  assert.equal(code, 403);
});

test('a wiped or new database never accepts a cookie made for an older one', async () => {
  const a = await setup();
  const cookie = await loginCookie(a.access, 'admin', 'owner-password-1');
  assert.equal((await callGate(a.access, 'GET', '/api/campaigns', null, cookie)).through, true);
  // Same secret, same person number (1), same session version: only the database is new.
  const b = await setup();
  assert.equal((await callGate(b.access, 'GET', '/api/campaigns', null, cookie)).code, 401);
  // A restart on the SAME database keeps people logged in.
  const again = createAccess({ db: a.db, secret: SECRET, secure: false, loginRequired: true });
  await again.bootstrap({ name: 'Admin', password: 'owner-password-1' });
  assert.equal((await callGate(again, 'GET', '/api/campaigns', null, cookie)).through, true);
});
