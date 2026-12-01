// The database. One small interface, query(sql, params) → { rows }, over two engines:
//   - DATABASE_URL set → real Postgres (Supabase, Render Postgres, …) through node-postgres.
//   - not set → PGlite: real Postgres compiled to WebAssembly, running inside this process. Free, no server.
//     Locally it keeps its files in server/.data/. On Render that folder is wiped on every deploy, so the
//     server says loudly that nothing is kept until DATABASE_URL is set.
//
// Supabase (https://supabase.com/docs/guides/database/connecting-to-postgres): use the "Shared pooler, session mode"
// string (port 5432). It's the one that works over IPv4, which Render needs. SSL: Supabase asks for at least
// "require" (encrypted). Verifying the server certificate needs their root certificate: put it in DATABASE_CA to turn
// verification on. Without it the connection is encrypted but not verified (same as sslmode=require).
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

/** Tables, created on start if missing. Each statement runs on its own (simple and portable). */
export const SCHEMA = [
  `create table if not exists people (
     id serial primary key,
     name text not null unique,              -- login name, lower case
     display_name text not null,
     role text not null check (role in ('viewer','operator','manager','admin','owner')),
     password_hash text,                      -- null until the person sets one with their setup link
     active boolean not null default true,
     session_version integer not null default 1, -- raised to log someone out everywhere
     setup_token_hash text,
     setup_expires_at timestamptz,
     created_at timestamptz not null default now(),
     created_by text
   )`,
  `create table if not exists approvals (
     id serial primary key,
     action text not null,                   -- e.g. google.switch-on
     summary text not null,                  -- what a person reads before approving
     route text not null,                    -- the request to run once approved
     method text not null,
     path text not null,
     account text,
     body jsonb not null default '{}'::jsonb,
     status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled','expired','done','failed')),
     requested_by integer not null references people(id),
     requested_at timestamptz not null default now(),
     expires_at timestamptz not null,
     decided_by integer references people(id),
     decided_at timestamptz,
     note text,
     result jsonb
   )`,
  `create index if not exists approvals_status on approvals(status, requested_at desc)`,
  `create table if not exists audit_log (
     id bigserial primary key,
     at timestamptz not null default now(),
     person_id integer,
     person_name text,
     role text,
     action text not null,
     outcome text not null,                  -- allowed, refused, requested, approved, rejected, confirmed, done, failed…
     detail jsonb
   )`,
  `create index if not exists audit_at on audit_log(at desc)`,
  `create table if not exists settings (
     key text primary key,                   -- e.g. install_id: random per database, part of every login cookie
     value text not null
   )`,
];

/** Strips sslmode from a URL: node-postgres reads it in its own way, and we set SSL explicitly below. */
function withoutSslMode(url) {
  try {
    const u = new URL(url);
    u.searchParams.delete('sslmode');
    return u.toString();
  } catch {
    return url;
  }
}

/**
 * @param {{ env?: Record<string,string|undefined>, dataDir?: string|null, memory?: boolean }} opts
 * memory: true → a throwaway in-memory database (tests).
 */
export async function openDb({ env = process.env, dataDir = null, memory = false } = {}) {
  let db;
  if (!memory && env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const ssl = env.DATABASE_SSL === 'off' ? false : env.DATABASE_CA ? { ca: env.DATABASE_CA.replace(/\\n/g, '\n'), rejectUnauthorized: true } : { rejectUnauthorized: false };
    const pool = new pg.Pool({ connectionString: withoutSslMode(env.DATABASE_URL), ssl, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
    pool.on('error', (err) => console.log(`Database connection error: ${err.message}`));
    db = {
      kind: 'postgres',
      kept: true,
      verified: !!(ssl && ssl.rejectUnauthorized),
      query: (sql, params = []) => pool.query(sql, params),
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    let dir = null;
    if (!memory) {
      dir = resolve(dataDir ?? resolve(import.meta.dirname, '.data', 'pglite'));
      mkdirSync(dir, { recursive: true });
    }
    const lite = dir ? new PGlite(dir) : new PGlite();
    await lite.waitReady;
    db = {
      kind: memory ? 'memory' : 'pglite',
      kept: !memory && !env.RENDER, // on Render the disk is wiped on every deploy
      verified: true,
      query: (sql, params = []) => lite.query(sql, params),
      close: () => lite.close(),
    };
  }
  for (const statement of SCHEMA) await db.query(statement);
  return db;
}

/** One line for the start-up log and the health check. */
export const describeDb = (db) =>
  db.kind === 'postgres'
    ? `Database: Postgres (DATABASE_URL)${db.verified ? ', certificate verified' : ', encrypted (certificate not verified: set DATABASE_CA to verify)'}.`
    : db.kept
      ? 'Database: built-in (PGlite) in server/.data. Fine for testing on this computer.'
      : 'Database: built-in (PGlite) on a disk that is WIPED on every deploy. People, approvals and the log are NOT kept. Set DATABASE_URL.';
