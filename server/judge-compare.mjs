// How good is each judge? Runs Jev (TypeSafe, image mode) on labelled images and compares with the labels and with
// the current judge's stored verdicts. Labels: server/data/judge-labels.json ({ labels: [{ id, run: true|false }] }).
// Cost: Jev only, about $0.0001 per image (input tokens; output free). Needs TYPESAFE_API_KEY in server/.env.local.
// Run: node server/judge-compare.mjs
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJev, jevConfig } from './jev.mjs';
import { jevJudgeImage } from './jev-image-judge.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(readFileSync(resolve(HERE, '.env.local'), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const jev = createJev(jevConfig(env));
if (!jev.enabled) {
  console.log('No TYPESAFE_API_KEY in server/.env.local, so Jev is off. Add the key (never paste it in chat) and run again.');
  process.exit(1);
}
const DIR = resolve(HERE, 'data', 'images');
const { labels } = JSON.parse(readFileSync(resolve(HERE, 'data', 'judge-labels.json'), 'utf8'));
const stored = Object.fromEntries(readFileSync(resolve(DIR, 'images.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((x) => [x.id, x]));

const rows = [];
let cost = 0;
for (const l of labels) {
  const old = stored[l.id];
  const words = old?.words ? (old.verdict?.text_seen ?? []) : [];
  try {
    const j = await jevJudgeImage({ b64: readFileSync(resolve(DIR, `${l.id}.jpg`)).toString('base64'), words }, { jev });
    cost += j.costUsd;
    rows.push({ id: l.id, label: l.run, gpt: old?.pass ?? null, jev: j.pass, jevUnsure: j.unsure, jevBad: j.bad, good: j.good, tokens: j.usage.input_tokens });
  } catch (err) {
    rows.push({ id: l.id, label: l.run, gpt: old?.pass ?? null, jev: null, error: String(err.message) });
  }
}
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');
for (const [name, key] of [['current judge (gpt)', 'gpt'], ['Jev', 'jev']]) {
  const r = rows.filter((x) => typeof x[key] === 'boolean');
  const tp = r.filter((x) => x.label && x[key]).length;
  const tn = r.filter((x) => !x.label && !x[key]).length;
  const fp = r.filter((x) => !x.label && x[key]).length;
  const fn = r.filter((x) => x.label && !x[key]).length;
  // Hamel Husain's advice: report the two error kinds separately, not one "agreement" number.
  console.log(`${name}: agrees ${pct(tp + tn, r.length)} of ${r.length} | good ones passed ${tp}/${tp + fn} | bad ones failed ${tn}/${tn + fp} | bad ones it PASSED: ${fp}`);
}
for (const x of rows) console.log(`${x.id.slice(0, 8)} label ${x.label ? 'RUN ' : 'DONT'} gpt ${x.gpt ? 'pass' : 'fail'} jev ${x.jev === null ? 'ERR ' + x.error : x.jev ? 'pass' : 'fail'}${x.jevBad?.length ? ` bad: ${x.jevBad.join(',')}` : ''}${x.jevUnsure?.length ? ` unsure: ${x.jevUnsure.join(',')}` : ''}${x.tokens ? ` (${x.tokens} tokens)` : ''}`);
console.log(`Jev cost $${cost.toFixed(5)}`);
