// node server/db-check.mjs: can we reach the Supabase database? Asks for the password (hidden), connects the same way
// the server does (server/db.mjs), and only reads. It never prints, saves or sends the password anywhere else.
import pg from 'pg';

const HOST = process.env.DB_CHECK_HOST || 'aws-0-ap-northeast-1.pooler.supabase.com';
const PORT = Number(process.env.DB_CHECK_PORT || 5432);
const USER = 'postgres.mooxzqwbueimyxxgoilx';

function askHidden(question) {
  return new Promise((done) => {
    const { stdin, stdout } = process;
    stdout.write(question);
    let value = '';
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    const finish = () => {
      if (stdin.isTTY) stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      stdout.write('\n');
      done(value);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return finish();
        if (ch === '\u0003') process.exit(1); // Ctrl+C
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
    stdin.on('end', finish);
  });
}

const password = (await askHidden('Database password (hidden, then Enter): ')).trim();
if (!password) {
  console.log('No password typed. Nothing was tried.');
  process.exit(1);
}
const client = new pg.Client({ host: HOST, port: PORT, user: USER, password, database: 'postgres', ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10_000 });
try {
  const t0 = Date.now();
  await client.connect();
  const { rows } = await client.query("select split_part(version(), ' ', 2) as version, has_schema_privilege(current_user, 'public', 'create') as can_create");
  console.log(`WORKS: connected in ${Date.now() - t0} ms, Postgres ${rows[0].version}.`);
  console.log(rows[0].can_create ? 'The server can create its tables.' : 'PROBLEM: this user may not create tables.');
  const same = encodeURIComponent(password) === password;
  console.log(same ? 'Your password can go into DATABASE_URL exactly as it is.' : 'Your password has special characters: URL-encode it before putting it in DATABASE_URL.');
} catch (err) {
  console.log(`DID NOT WORK: ${String(err.code ?? '')} ${String(err.message ?? err).split(password).join('[hidden]')}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
