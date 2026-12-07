// Who may do what. Every /api request passes through here before it reaches Google or Meta.
//
// People log in with their own name and password. Each has one role:
//   viewer   reads everything, changes nothing
//   operator creates paused campaigns and ads, pauses, lowers budgets, ASKS for anything that spends more
//   manager  operator + approves other people's requests, runs the monthly cap
//   admin    manager + manages people (not owners), test tools
//   owner    everything, with no second person: instead they type an exact phrase to confirm each money action
//
// "Spends more money" actions (switch on, raise a budget, add an ad to a running campaign, start an experiment) never
// run on one person's click: a non-owner's request waits for a DIFFERENT manager/admin/owner to approve it; an owner
// runs it by typing the phrase the server shows (like GitHub's "type the repository name to delete").
// Nobody approves their own request. Pausing and lowering budgets are never held up: they only reduce spending.
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
export const ROLES = ['viewer', 'operator', 'manager', 'admin', 'owner'];
const rank = (r) => ROLES.indexOf(r);
export const atLeast = (role, min) => rank(role) >= rank(min);

const COOKIE = 'ae_session';
const SESSION_SECONDS = 7 * 24 * 3600;
const SETUP_HOURS = 72;
const APPROVAL_HOURS = 24;
const MIN_PASSWORD = 12;
const MAX_FAILS = 30;
const FAIL_WINDOW_MS = 15 * 60_000;
const CACHE_MS = 10_000;

export const refuse = (httpCode, summary, extra = {}) => Object.assign(new Error(summary), { httpCode, ...extra });
const cleanName = (s) => String(s ?? '').trim().toLowerCase();
const sha = (s) => createHmac('sha256', 'setup-token').update(String(s)).digest('hex');
const same = (a, b) => {
  const x = createHmac('sha256', 'compare').update(String(a)).digest();
  const y = createHmac('sha256', 'compare').update(String(b)).digest();
  return timingSafeEqual(x, y);
};

// ---------- passwords ----------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const key = await scrypt(String(pw), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}
export async function checkPassword(pw, stored) {
  const [kind, N, r, p, salt, key] = String(stored ?? '').split('$');
  if (kind !== 'scrypt' || !key) {
    await scrypt('x', 'y', 64, SCRYPT); // same time either way
    return false;
  }
  const want = Buffer.from(key, 'base64url');
  const got = await scrypt(String(pw), Buffer.from(salt, 'base64url'), want.length, { N: Number(N), r: Number(r), p: Number(p) });
  return timingSafeEqual(got, want);
}
const passwordProblem = (pw) => (String(pw ?? '').length < MIN_PASSWORD ? `Passwords need at least ${MIN_PASSWORD} characters.` : null);

// ---------- what each request is ----------
/**
 * Decides what kind of request this is. `kind`:
 *   read  → role `min` is enough
 *   write → role `min` is enough, runs at once (nothing new is spent)
 *   spend → may spend more money: approval by a second person, or an owner's typed phrase
 * `stepConfirm` is what the Google/Meta step itself expects once a person has approved (its own live-mode guard).
 * `lookups` reads current budgets so a budget change can be called a raise or a cut; unknown counts as a raise.
 */
export async function classify(route, { method, body = {}, match = [], account }, lookups = {}) {
  const id = match[1];
  const money = (n) => Number(n).toFixed(2).replace(/\.00$/, '');
  if (method === 'GET') return { kind: 'read', min: 'viewer' };
  switch (route) {
    case 'write-ad': // costs a little AI money, never ad money; the AI spending cap still applies
      return { kind: 'write', min: 'operator', action: 'ai.write-ad' };
    case 'make-images': // same: a little AI money (about $0.20 a click), capped, never ad money
      return { kind: 'write', min: 'operator', action: 'ai.make-images' };
    case 'voice-card-build': // one text call (about $0.01-0.02), capped
    case 'voice-card-confirm': // the owner's yes and edits to the site's voice card
      return { kind: 'write', min: 'operator', action: `ai.${route}` };
    case 'check-ad':
    case 'score-page':
      return { kind: 'read', min: 'viewer' };
    case 'seo-inspect':
    case 'create-campaign':
    case 'meta-create-campaign':
      return { kind: 'write', min: 'operator', action: route };
    case 'cap-check':
    case 'meta-cap-check':
      return { kind: 'write', min: 'manager', action: route }; // the cap only ever lowers or pauses
    case 'setup':
    case 'meta-setup':
    case 'cleanup':
      return { kind: 'write', min: 'admin', action: route }; // API-check tools; setup is always paused
    case 'experiments':
      if (!body.confirm) return { kind: 'write', min: 'admin', action: route }; // created, not scheduled
      return { kind: 'spend', min: 'admin', action: 'google.start-experiment', summary: 'Start a Google Ads experiment (it begins serving and can spend money)', phrase: 'start experiment', stepConfirm: body.confirm };
    case 'status':
    case 'meta-status': {
      const meta = route === 'meta-status';
      const on = meta ? body.status === 'ACTIVE' : body.status === 'ENABLED';
      if (!on) return { kind: 'write', min: 'operator', action: `${meta ? 'meta' : 'google'}.pause` };
      return { kind: 'spend', min: 'operator', action: `${meta ? 'meta' : 'google'}.switch-on`, summary: `Switch on ${meta ? 'Meta' : 'Google Ads'} campaign ${id}`, phrase: `switch on ${id}`, stepConfirm: `ENABLE ${id}` };
    }
    case 'add-ad':
    case 'meta-add-ad': {
      const meta = route === 'meta-add-ad';
      if (!body.confirm) return { kind: 'write', min: 'operator', action: `${meta ? 'meta' : 'google'}.add-ad` };
      return { kind: 'spend', min: 'operator', action: `${meta ? 'meta' : 'google'}.add-ad-running`, summary: `Add an ad to running ${meta ? 'Meta' : 'Google Ads'} campaign ${id} (it starts as soon as approved by the platform)`, phrase: `add ad to ${id}`, stepConfirm: `ENABLE ${id}` };
    }
    case 'budget':
    case 'meta-budget': {
      const meta = route === 'meta-budget';
      const to = Number(meta ? body.daily : body.dailyUsd);
      let from = null;
      try {
        from = meta ? await lookups.metaDaily?.(id) : await lookups.googleDaily?.(account, id);
      } catch {
        from = null;
      }
      const platform = meta ? 'meta' : 'google';
      if (from != null && Number.isFinite(to) && to <= from) return { kind: 'write', min: 'operator', action: `${platform}.lower-budget` };
      return { kind: 'spend', min: 'operator', action: `${platform}.raise-budget`, summary: `Raise the daily budget of ${meta ? 'Meta' : 'Google Ads'} campaign ${id} ${from != null ? `from ${money(from)} ` : ''}to ${money(to)}`, phrase: `budget ${id} to ${money(to)}` };
    }
    default:
      // Anything new that isn't listed here is treated as the most careful case: admins only, at once.
      return { kind: 'write', min: 'admin', action: route };
  }
}

// ---------- the access layer ----------
/**
 * @param {{ db, secret: string, secure: boolean, loginRequired: boolean, now?: () => number }} opts
 * loginRequired false = a laptop with no password set: everyone is the built-in "local" owner.
 */
export function createAccess({ db, secret, secure, loginRequired, now = () => Date.now(), log = () => {} }) {
  const flags = `Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
  // installId: random, made once per database (bootstrap). It is part of every cookie's signature, so a new or wiped
  // database (PGlite on Render) can never accept a cookie made for an older one, where person 2 may have been someone else.
  let installId = '';
  const sign = (pid, ver, exp) => createHmac('sha256', secret || 'local-only').update(`${installId}.${pid}.${ver}.${exp}`).digest('base64url');
  const cache = new Map();
  let fails = [];
  const forget = (pid) => (pid == null ? cache.clear() : cache.delete(Number(pid)));
  const nowIso = () => new Date(now()).toISOString();

  async function audit(person, action, outcome, detail = {}) {
    try {
      await db.query('insert into audit_log (at, person_id, person_name, role, action, outcome, detail) values ($1,$2,$3,$4,$5,$6,$7)', [nowIso(), person?.id ?? null, person?.name ?? null, person?.role ?? null, action, outcome, JSON.stringify(detail)]);
    } catch (err) {
      log(`audit log write failed: ${err.message}`);
    }
  }

  async function personById(pid) {
    const hit = cache.get(Number(pid));
    if (hit && now() - hit.at < CACHE_MS) return hit.person;
    const { rows } = await db.query('select id, name, display_name, role, active, session_version, password_hash is not null as has_password from people where id = $1', [pid]);
    const person = rows[0] ?? null;
    cache.set(Number(pid), { at: now(), person });
    return person;
  }

  /** First start: makes sure someone can log in. With a password set: that name becomes an owner. Without: "local". */
  async function bootstrap({ name, password }) {
    await db.query(`insert into settings (key, value) values ('install_id', $1) on conflict (key) do nothing`, [randomBytes(16).toString('hex')]);
    installId = (await db.query(`select value from settings where key = 'install_id'`)).rows[0].value;
    if (!loginRequired) {
      await db.query(`insert into people (name, display_name, role, created_by) values ('local', 'This computer', 'owner', 'start-up') on conflict (name) do nothing`);
      return;
    }
    const { rows } = await db.query('select count(*)::int as n from people where active and password_hash is not null');
    if (rows[0].n > 0) return;
    const hash = await hashPassword(password);
    await db.query(
      `insert into people (name, display_name, role, password_hash, created_by) values ($1, $2, 'owner', $3, 'start-up')
       on conflict (name) do update set role = 'owner', active = true, password_hash = excluded.password_hash, session_version = people.session_version + 1`,
      [cleanName(name), name, hash],
    );
    log(`No one could log in yet, so "${cleanName(name)}" was made an owner with the AE_LOGIN_PASSWORD password.`);
  }

  /** The person behind a request, or null. */
  async function whoIs(req) {
    if (!loginRequired) {
      const { rows } = await db.query(`select id, name, display_name, role, active, session_version, true as has_password from people where name = 'local'`);
      return rows[0] ?? null;
    }
    const value = (req.headers.cookie ?? '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    if (!value) return null;
    const [pid, ver, exp, sig] = value.split('.');
    if (!sig || !(Number(exp) * 1000 > now()) || !same(sig, sign(pid, ver, exp))) return null;
    const person = await personById(pid);
    if (!person || !person.active || String(person.session_version) !== ver) return null;
    return person;
  }

  const publicPerson = (p) => (p ? { id: p.id, name: p.name, displayName: p.display_name, role: p.role } : null);

  // ---------- approvals ----------
  async function expireOld() {
    await db.query(`update approvals set status = 'expired' where status = 'pending' and expires_at < $1`, [nowIso()]);
  }

  async function request(person, c, { route, method, path, account, body }) {
    const { confirm, ownerConfirm, ...keep } = body ?? {};
    const expires = new Date(now() + APPROVAL_HOURS * 3_600_000).toISOString();
    const { rows } = await db.query(
      `insert into approvals (action, summary, route, method, path, account, body, requested_by, requested_at, expires_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [c.action, c.summary, route, method, path, account ?? null, JSON.stringify({ ...keep, ...(c.stepConfirm ? { confirm: c.stepConfirm } : {}) }), person.id, nowIso(), expires],
    );
    await audit(person, c.action, 'requested', { approval: rows[0].id, summary: c.summary });
    return rows[0].id;
  }

  /**
   * The checkpoint. Returns { run: true, body } to go ahead (body may carry the step's own confirmation), or a reply
   * to send instead: 401/403 refused, 202 waiting for approval, 428 an owner must type the phrase.
   */
  async function authorize(person, route, ctx, lookups) {
    if (!person) return { reply: [401, { ok: false, refused: true, signedOut: true, summary: 'Please log in.' }] };
    const c = await classify(route, ctx, lookups);
    if (!atLeast(person.role, c.min)) {
      await audit(person, c.action ?? route, 'refused', { reason: `needs ${c.min}` });
      return { reply: [403, { ok: false, refused: true, summary: `Your role (${person.role}) can't do this. It needs ${c.min} or above.` }] };
    }
    if (c.kind !== 'spend') {
      if (c.kind === 'write') await audit(person, c.action ?? route, 'allowed', { path: ctx.path });
      return { run: true, body: ctx.body };
    }
    if (person.role === 'owner') {
      const typed = String(ctx.body?.ownerConfirm ?? '').trim().toLowerCase();
      if (typed !== c.phrase) {
        return { reply: [428, { ok: false, needsConfirm: true, phrase: c.phrase, action: c.action, summary: `${c.summary}. This can spend money: type "${c.phrase}" to confirm.` }] };
      }
      await audit(person, c.action, 'confirmed', { summary: c.summary, phrase: c.phrase });
      const { ownerConfirm, ...rest } = ctx.body ?? {};
      return { run: true, body: { ...rest, ...(c.stepConfirm ? { confirm: c.stepConfirm } : {}) } };
    }
    const approvalId = await request(person, c, { ...ctx, route });
    return { reply: [202, { ok: true, pending: true, approvalId, summary: `Sent for approval: ${c.summary}. A manager, admin or owner other than you has to approve it within ${APPROVAL_HOURS} hours.` }] };
  }

  /** Approve and run. `execute(approval)` runs the stored request and returns the step's result. */
  async function decide(person, id, verdict, note, execute) {
    if (!atLeast(person.role, 'manager')) throw refuse(403, 'Only a manager, admin or owner can approve or reject.');
    await expireOld();
    const { rows: found } = await db.query('select a.*, p.name as requester from approvals a join people p on p.id = a.requested_by where a.id = $1', [id]);
    const a = found[0];
    if (!a) throw refuse(404, `No approval ${id}.`);
    if (a.status !== 'pending') throw refuse(409, `Approval ${id} is ${a.status}, not waiting.`);
    if (a.requested_by === person.id) throw refuse(403, 'You asked for this, so someone else has to approve it.');
    const status = verdict === 'approve' ? 'approved' : 'rejected';
    const { rows } = await db.query(`update approvals set status = $1, decided_by = $2, decided_at = $3, note = $4 where id = $5 and status = 'pending' returning *`, [status, person.id, nowIso(), note ?? null, id]);
    if (!rows[0]) throw refuse(409, `Approval ${id} was decided by someone else a moment ago.`);
    await audit(person, a.action, status, { approval: a.id, requester: a.requester, summary: a.summary, note });
    if (status === 'rejected') return { ok: true, summary: `Rejected: ${a.summary}.` };
    let result;
    try {
      result = await execute(rows[0]);
    } catch (err) {
      result = { ok: false, summary: err?.message ?? String(err), httpStatus: err?.httpCode ?? 0 };
    }
    const done = result?.ok ? 'done' : 'failed';
    await db.query('update approvals set status = $1, result = $2 where id = $3', [done, JSON.stringify({ ok: !!result?.ok, summary: result?.summary ?? '' }), id]);
    await audit(person, a.action, done, { approval: a.id, summary: result?.summary });
    return { ok: !!result?.ok, summary: `Approved and ${result?.ok ? 'done' : 'FAILED'}: ${a.summary}. ${result?.summary ?? ''}`.trim(), result };
  }

  async function listApprovals(status) {
    await expireOld();
    const where = status === 'pending' ? `where a.status = 'pending'` : '';
    const { rows } = await db.query(
      `select a.id, a.action, a.summary, a.status, a.requested_at, a.expires_at, a.decided_at, a.note, a.result,
              a.requested_by, r.display_name as requested_by_name, d.display_name as decided_by_name
         from approvals a join people r on r.id = a.requested_by left join people d on d.id = a.decided_by
         ${where} order by a.requested_at desc limit 100`,
    );
    return rows.map((r) => ({ id: r.id, action: r.action, summary: r.summary, status: r.status, requestedAt: r.requested_at, expiresAt: r.expires_at, decidedAt: r.decided_at, note: r.note, result: r.result, requestedById: r.requested_by, requestedBy: r.requested_by_name, decidedBy: r.decided_by_name }));
  }

  // ---------- people ----------
  const setupLink = (token) => `/setup#token=${token}`;
  async function newSetupToken(pid) {
    const token = randomBytes(24).toString('base64url');
    await db.query('update people set setup_token_hash = $1, setup_expires_at = $2 where id = $3', [sha(token), new Date(now() + SETUP_HOURS * 3_600_000).toISOString(), pid]);
    return setupLink(token);
  }

  async function ownersLeft(exceptId) {
    const { rows } = await db.query(`select count(*)::int as n from people where role = 'owner' and active and id <> $1`, [exceptId]);
    return rows[0].n;
  }

  async function addPerson(actor, { name, displayName, role }) {
    if (!atLeast(actor.role, 'admin')) throw refuse(403, 'Only an admin or owner can add people.');
    const login = cleanName(name);
    if (!/^[a-z0-9][a-z0-9._-]{1,39}$/.test(login)) throw refuse(400, 'Login name: 2 to 40 letters, digits, dots, dashes or underscores.');
    if (!ROLES.includes(role)) throw refuse(400, `Role must be one of ${ROLES.join(', ')}.`);
    if (role === 'owner' && actor.role !== 'owner') throw refuse(403, 'Only an owner can make another owner.');
    const { rows } = await db.query(`insert into people (name, display_name, role, created_by) values ($1,$2,$3,$4) on conflict (name) do nothing returning id`, [login, String(displayName || name).trim().slice(0, 80), role, actor.name]);
    if (!rows[0]) throw refuse(409, `Someone called "${login}" already exists.`);
    const link = await newSetupToken(rows[0].id);
    await audit(actor, 'people.add', 'done', { person: login, role });
    return { ok: true, summary: `Added ${login} as ${role}. Send them the setup link; it works once, for ${SETUP_HOURS} hours.`, setupLink: link };
  }

  async function changePerson(actor, pid, { role, active, displayName }) {
    if (!atLeast(actor.role, 'admin')) throw refuse(403, 'Only an admin or owner can change people.');
    const { rows } = await db.query('select * from people where id = $1', [pid]);
    const p = rows[0];
    if (!p) throw refuse(404, `No person ${pid}.`);
    if (p.role === 'owner' && actor.role !== 'owner') throw refuse(403, 'Only an owner can change an owner.');
    if (role !== undefined && !ROLES.includes(role)) throw refuse(400, `Role must be one of ${ROLES.join(', ')}.`);
    if (role === 'owner' && actor.role !== 'owner') throw refuse(403, 'Only an owner can make another owner.');
    if (p.id === actor.id && ((role !== undefined && role !== p.role) || active === false)) throw refuse(403, "You can't change your own role or switch yourself off. Ask another admin or owner.");
    const losingOwner = p.role === 'owner' && ((role !== undefined && role !== 'owner') || active === false);
    if (losingOwner && (await ownersLeft(p.id)) === 0) throw refuse(409, 'This is the last owner. Make someone else an owner first.');
    const newRole = role ?? p.role;
    const newActive = active ?? p.active;
    const bump = newRole !== p.role || newActive !== p.active;
    await db.query('update people set role = $1, active = $2, display_name = $3, session_version = session_version + $4 where id = $5', [newRole, newActive, String(displayName ?? p.display_name).trim().slice(0, 80), bump ? 1 : 0, pid]);
    forget(pid);
    await audit(actor, 'people.change', 'done', { person: p.name, from: { role: p.role, active: p.active }, to: { role: newRole, active: newActive } });
    return { ok: true, summary: `${p.name}: ${newActive ? newRole : 'switched off'}.${bump ? ' They were logged out everywhere.' : ''}` };
  }

  async function resetPerson(actor, pid) {
    if (!atLeast(actor.role, 'admin')) throw refuse(403, 'Only an admin or owner can reset a password.');
    const { rows } = await db.query('select * from people where id = $1', [pid]);
    const p = rows[0];
    if (!p) throw refuse(404, `No person ${pid}.`);
    if (p.role === 'owner' && actor.role !== 'owner') throw refuse(403, 'Only an owner can reset an owner.');
    await db.query('update people set password_hash = null, session_version = session_version + 1 where id = $1', [pid]);
    forget(pid);
    const link = await newSetupToken(pid);
    await audit(actor, 'people.reset', 'done', { person: p.name });
    return { ok: true, summary: `${p.name} was logged out and needs a new password. Send them the setup link; it works once, for ${SETUP_HOURS} hours.`, setupLink: link };
  }

  async function listPeople() {
    const { rows } = await db.query('select id, name, display_name, role, active, password_hash is not null as has_password, setup_expires_at, created_at, created_by from people order by active desc, role desc, name');
    return rows.map((r) => ({ id: r.id, name: r.name, displayName: r.display_name, role: r.role, active: r.active, hasPassword: r.has_password, setupPending: !r.has_password && !!r.setup_expires_at && new Date(r.setup_expires_at).getTime() > now(), createdAt: r.created_at, createdBy: r.created_by }));
  }

  // ---------- HTTP ----------
  function json(res, code, obj, headers = {}) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(obj));
  }
  async function readBody(req, limit = 8192) {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > limit) return null;
    }
    try {
      return raw ? JSON.parse(raw) : {};
    } catch {
      return null;
    }
  }

  /**
   * Login routes that need no session (/api/session, /api/login, /api/logout, /api/setup-password), and the
   * cross-site check. Returns true when it answered, false to let the request go on. Sets req.person.
   */
  async function gate(req, res, url) {
    if (!url.pathname.startsWith('/api/')) return false;
    if (req.method !== 'GET' && req.headers.origin) {
      let host = null;
      try {
        host = new URL(req.headers.origin).host;
      } catch {
        /* an unreadable origin counts as foreign */
      }
      if (host !== req.headers.host) return json(res, 403, { ok: false, refused: true, summary: 'Request came from another site.' }), true;
    }
    if (url.pathname === '/api/session' && req.method === 'GET') {
      const p = await whoIs(req);
      return json(res, 200, { signedIn: !!p, loginRequired, person: publicPerson(p) }), true;
    }
    if (url.pathname === '/api/login' && req.method === 'POST') {
      if (!loginRequired) return json(res, 200, { ok: true }), true;
      fails = fails.filter((t) => now() - t < FAIL_WINDOW_MS);
      if (fails.length >= MAX_FAILS) return json(res, 429, { ok: false, summary: 'Too many failed logins. Try again in 15 minutes.' }), true;
      const body = await readBody(req);
      const { rows } = await db.query('select * from people where name = $1', [cleanName(body?.name)]);
      const p = rows[0];
      const okPw = await checkPassword(body?.password ?? '', p?.password_hash);
      if (!p || !p.active || !okPw) {
        fails.push(now());
        await audit(p ? { id: p.id, name: p.name, role: p.role } : { name: cleanName(body?.name) }, 'login', 'refused', {});
        return json(res, 401, { ok: false, summary: 'That name or password is wrong.' }), true;
      }
      const exp = String(Math.floor(now() / 1000) + SESSION_SECONDS);
      await audit(p, 'login', 'allowed', {});
      return json(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=${p.id}.${p.session_version}.${exp}.${sign(p.id, p.session_version, exp)}; Max-Age=${SESSION_SECONDS}; ${flags}` }), true;
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; Max-Age=0; ${flags}` }), true;
    if (url.pathname === '/api/setup-password' && req.method === 'POST') {
      const body = await readBody(req);
      const problem = passwordProblem(body?.password);
      if (problem) return json(res, 400, { ok: false, summary: problem }), true;
      const { rows } = await db.query('select * from people where setup_token_hash = $1 and active', [sha(body?.token ?? '')]);
      const p = rows[0];
      if (!p || !(new Date(p.setup_expires_at).getTime() > now())) return json(res, 400, { ok: false, summary: 'This setup link is used up or expired. Ask an admin for a new one.' }), true;
      await db.query('update people set password_hash = $1, setup_token_hash = null, setup_expires_at = null, session_version = session_version + 1 where id = $2', [await hashPassword(body.password), p.id]);
      forget(p.id);
      await audit(p, 'password.set', 'done', {});
      return json(res, 200, { ok: true, name: p.name, summary: `Password set. Log in as ${p.name}.` }), true;
    }
    req.person = await whoIs(req);
    if (!req.person) return json(res, 401, { ok: false, refused: true, signedOut: true, summary: 'Please log in.' }), true;
    return false;
  }

  /** Routes for people, approvals and the log. `execute` runs an approved request (given by the server). */
  function routes(execute) {
    const me = (p) => p;
    return [
      ['GET', /^\/api\/me$/, 'me', async (cid, m, b, url, p) => ({ ok: true, httpStatus: 200, summary: `${p.display_name} (${p.role})`, person: publicPerson(me(p)) })],
      ['GET', /^\/api\/people$/, 'people', async (cid, m, b, url, p) => {
        if (!atLeast(p.role, 'admin')) throw refuse(403, 'Only an admin or owner can see the people list.');
        const people = await listPeople();
        return { ok: true, httpStatus: 200, summary: `${people.length} people.`, people };
      }],
      ['POST', /^\/api\/people$/, 'people-add', async (cid, m, b, url, p) => addPerson(p, b)],
      ['POST', /^\/api\/people\/(\d+)$/, 'people-change', async (cid, m, b, url, p) => changePerson(p, Number(m[1]), b)],
      ['POST', /^\/api\/people\/(\d+)\/reset$/, 'people-reset', async (cid, m, b, url, p) => resetPerson(p, Number(m[1]))],
      ['GET', /^\/api\/approvals$/, 'approvals', async (cid, m, b, url, p) => {
        const list = await listApprovals(url.searchParams.get('status') === 'all' ? 'all' : 'pending');
        return { ok: true, httpStatus: 200, summary: `${list.filter((a) => a.status === 'pending').length} waiting.`, approvals: list, canApprove: atLeast(p.role, 'manager'), me: p.id };
      }],
      ['POST', /^\/api\/approvals\/(\d+)\/(approve|reject)$/, 'approvals-decide', async (cid, m, b, url, p) => decide(p, Number(m[1]), m[2], b.note, execute)],
      ['POST', /^\/api\/approvals\/(\d+)\/cancel$/, 'approvals-cancel', async (cid, m, b, url, p) => {
        const { rows } = await db.query(`update approvals set status = 'cancelled', decided_by = $1, decided_at = $2 where id = $3 and status = 'pending' and requested_by = $1 returning summary`, [p.id, nowIso(), Number(m[1])]);
        if (!rows[0]) throw refuse(409, 'Only the person who asked can cancel, and only while it is waiting.');
        await audit(p, 'approval.cancel', 'done', { approval: Number(m[1]) });
        return { ok: true, httpStatus: 200, summary: `Cancelled: ${rows[0].summary}.` };
      }],
      ['GET', /^\/api\/audit$/, 'audit', async (cid, m, b, url, p) => {
        if (!atLeast(p.role, 'admin')) throw refuse(403, 'Only an admin or owner can read the log.');
        const { rows } = await db.query('select id, at, person_name, role, action, outcome, detail from audit_log order by at desc, id desc limit 200');
        return { ok: true, httpStatus: 200, summary: `${rows.length} entries.`, entries: rows };
      }],
    ];
  }

  return { gate, authorize, bootstrap, routes, whoIs, audit, publicPerson, classify, decide, listApprovals, addPerson, changePerson, resetPerson, listPeople };
}

/** Routes that the access layer answers itself (they check roles on their own), so the checkpoint lets them through. */
export const ACCESS_ROUTES = new Set(['me', 'people', 'people-add', 'people-change', 'people-reset', 'approvals', 'approvals-decide', 'approvals-cancel', 'audit']);
