# People, roles and approvals

Built 1 Dec 2026. Code: `server/access.mjs` (rules), `server/db.mjs` (database), `src/pages/AccessPages.tsx` (screens). Tests: `npm run test:access` (12 tests on a real in-memory Postgres).

## First principles

1. **The problem.** Several people use the tool. Some buttons cost money (switching a campaign on, raising a budget). One wrong or careless click can burn money, and "who did that?" needs an answer.
2. **Know who is clicking.** So: one login per person, never a shared password. Then every action has a name on it.
3. **Not everyone needs every button.** So: each person has one role, and each role can do a fixed list of things.
4. **Money needs two minds.** One person can make a mistake. Two people rarely make the same one. So anything that can spend waits until **someone else** says yes.
5. **The boss shouldn't wait.** The owner can act alone, but must **type a phrase** first (like GitHub or AWS before a delete). Typing "budget 123 to 50" makes you read the number. A click doesn't.
6. **The server decides, not the screen.** Hiding a button protects nothing: anyone can send a request by hand. So every rule runs on the server, before the request reaches Google or Meta. The screens only show what the server says.
7. **Stopping is always fast.** Pausing and lowering a budget save money, so they never wait for approval.

## Roles

| Role | Can do |
|---|---|
| Viewer | Look at everything. Change nothing. |
| Operator | Pause, lower budgets, make paused drafts, run the ad and page checks. Ask for anything that spends. |
| Manager | Everything an operator can, plus approve or reject other people's requests, plus run the monthly cap check. |
| Admin | Everything a manager can, plus the People page, setup, cleanup, experiments, and the log. |
| Owner | Everything, with no second person. Must type the phrase for anything that spends. Only an owner can make or change another owner. |

## What counts as "spends money"

| Action | Why |
|---|---|
| Switch a campaign on (Google `ENABLED`, Meta `ACTIVE`) | It starts buying clicks. |
| Raise a budget | It spends more per day. The server reads today's budget first. If it can't read it, it treats the change as a raise (safer). |
| Add an ad to a running campaign | The ad starts showing at once. |
| Start an experiment | It splits real traffic and spend. |

Lowering a budget and pausing are **not** money actions.

## How a request flows

```
click → server: who are you? (cookie) → what is this? (classify) → is your role allowed?
   ├─ not allowed            → 403 "needs manager or above"
   ├─ not a money action     → runs now
   ├─ money action, owner    → 428 "type: switch on 123" → typed right → runs now
   └─ money action, others   → 202 "sent for approval" → waits in Approvals (max 24 h)
                                  → another manager/admin/owner clicks Approve → runs then
```

When an approval runs, the server adds the live-mode safety check itself (`confirm: ENABLE <id>`). The person approving has seen the summary, so they don't type the campaign name again.

## Logins

- **Adding a person:** an admin types a login name and picks a role. The server makes a **one-time setup link** (works once, for 72 hours). The admin sends it privately, and the person picks their own password (12+ characters). Nobody else ever sees it.
- **Passwords** are stored as scrypt hashes (Node's built-in, salted). The real password is never stored.
- **Session cookie:** `HttpOnly`, `SameSite=Strict`, `Secure` on Render. It is signed with `AE_SESSION_SECRET`, so it can't be faked.
- **One database, one key:** every database gets a random install ID on first start, and it is part of every cookie's signature. A new or wiped database (the built-in one on Render is wiped on each deploy) refuses all older cookies. Without this, an old cookie for person number 2 could have opened the account of a *different* new person number 2. Found while testing on 1 Dec, fixed and tested the same day.
- **Logout everywhere:** changing someone's role, switching them off or resetting their password bumps a counter. Every old cookie stops working at once.
- **Too many wrong passwords:** 30 wrong tries within 15 minutes (counted across everyone) pause all logins until the oldest try is 15 minutes old.
- **Requests from other sites** are refused (Origin check), so a bad web page can't click buttons for you.
- **First start:** if no one can log in yet, the name from `AE_LOGIN_NAME` (default `admin`) becomes an owner, using the `AE_LOGIN_PASSWORD` password. After that, people are managed on the People page.

## Safety rules for people

- Nobody approves their own request.
- Nobody changes their own role or switches themself off.
- An admin can't touch an owner. Only an owner can make or change another owner.
- The last owner can't be removed. Make someone else an owner first.

## The log

Every decision is written to the `audit_log` table: who, which role, what, and the outcome. Outcomes are allowed, refused, requested, confirmed, approved, rejected, done or failed. Admins can read it at `GET /api/audit`.

## The database

Primary sources: [Supabase: connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres), [Supabase pricing / free plan](https://supabase.com/pricing), [PGlite](https://pglite.dev/docs/), [node-postgres SSL](https://node-postgres.com/features/ssl).

- **`DATABASE_URL` set:** real Postgres through node-postgres (`pg`). For Supabase, use the **Shared pooler, session mode** string, port 5432: `postgresql://postgres.[PROJECT-REF]:[PASSWORD]@[POOLER-HOST]:5432/postgres`. It works over IPv4. Render needs that, because Supabase's direct address is IPv6 only. If the password has special characters, percent-encode them.
- **SSL:** always encrypted. To also *verify* Supabase's certificate, put their root certificate in `DATABASE_CA`.
- **Not set:** PGlite, the real Postgres engine compiled to WebAssembly, inside our own process. Free, no server. On your laptop it keeps its files in `server/.data/`. **On Render that folder is wiped on every deploy**, so people and approvals vanish. The start-up log and `GET /api/system` say so.
- **Tables:** `people`, `approvals`, `audit_log`. They are created on start if missing.

Supabase free plan (from their docs, 1 Dec 2026): 500 MB database, 2 free projects. It **pauses after 1 week with little activity** (you can restore it from the dashboard). There are **no automatic backups** on free. Our use is tiny (people + approvals + log), so 500 MB lasts years.

## Tested (1 Dec 2026)

- 13 automated tests (the 13th: a cookie from an old database is refused by a new one; it fails without the fix): password hashing, classifying every action, login and logout-everywhere, setup links (once, 72 h), viewer/operator limits, approve by someone else, own-approval refused, reject, cancel, 24 h expiry, owner phrase (wrong amount refused), people rules, log entries, no-password laptop mode, other-site requests refused.
- Real server over HTTP: login, add person, setup link, operator switch-on → 202 waiting, owner → 428 phrase, approvals list, logout.
- In the browser, against the Google Ads **test account**:
  - Otto (operator) asked to switch a campaign on, and it waited. Pause ran at once. Cleanup was refused.
  - Admin (owner) approved it. It really ran, and Google answered "not found" (the test id doesn't exist), so it was marked **failed** with Google's reason.
  - Owner "Restart" opened the phrase box. The button stayed locked until the phrase was exact. The campaign really switched on, then was paused again.

## Known issues / limits

- **Only Google and Meta write buttons are covered.** Buttons on sample-data screens (sponsors, global pause) are still mockups and change nothing.
- **An approved request runs with the facts at approval time.** If someone changes the campaign in Google between asking and approving, the approval still runs the original request. The summary shows what will happen, so read it.
- **Budget raise vs cut** is decided by reading today's budget from Google or Meta. If that read fails, the change counts as a raise and needs approval. Safe, but sometimes slower.
- **Pasting the phrase is blocked** in the box, on purpose. Determined people can still send it by hand; that is their own typed intent.
- **The login lock is per server process**, not per person. A restart clears it, and one attacker can briefly lock everyone out.
- **No email.** Setup links are copied and sent by hand. Nobody is told when a request is waiting, except by the number on "Approvals" (checked every minute).
- **Old shared password login (`hosting.mjs` gate) is no longer used** by the server. It stays only for its tests.
