// Is the judge any good? Re-judges labelled images (server/data/judge-labels.json) with the CURRENT judge and reports
// both kinds of error separately: good ads it failed, and bad ads it passed (the dangerous one). Run it after ANY change
// to the judge's rules; never change the rules just to make images pass. Costs about $0.01-0.02 per image.
// Run: node server/judge-calibrate.mjs   (exit code 1 if it passes any image labelled "don't run")
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLedger, writerConfig } from './ad-writer.mjs';
import { decide, IMAGE_DEFAULTS, JUDGE_VERSION, judgeImage } from './image-maker.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(readFileSync(resolve(HERE, '.env.local'), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const cfg = writerConfig(env);
const ledger = createLedger(resolve(HERE, 'logs', 'ai-spend.jsonl'), cfg.capUsd);
const DIR = resolve(HERE, 'data', 'images');
const { labels } = JSON.parse(readFileSync(resolve(HERE, 'data', 'judge-labels.json'), 'utf8'));
const stored = Object.fromEntries(readFileSync(resolve(DIR, 'images.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((x) => [x.id, x]));
// The words each image was asked to show: every "quoted" piece of its prompt that is not a description.
const askedWords = (prompt) => [...String(prompt).matchAll(/^"(.+)"$|"([^"\n]{1,120})"/gm)].map((m) => m[1] ?? m[2]).filter((w) => !/^\d+:\d+$/.test(w));
const today = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const before = ledger.spent();
const rows = await Promise.all(
  labels.map(async (l) => {
    const e = stored[l.id];
    const j = await judgeImage({ b64: readFileSync(resolve(DIR, `${l.id}.jpg`)).toString('base64'), mime: 'image/jpeg', expected: askedWords(e.prompt), today }, { key: cfg.key, model: IMAGE_DEFAULTS.judgeModel, ledger });
    return { l, e, d: decide(j), j };
  }),
);
const goodFailed = rows.filter((x) => x.l.run && !x.d.pass);
const badPassed = rows.filter((x) => !x.l.run && x.d.pass);
const nGood = rows.filter((x) => x.l.run).length;
console.log(`Judge ${JUDGE_VERSION}, today ${today}: good ones passed ${nGood - goodFailed.length}/${nGood}; bad ones failed ${rows.length - nGood - badPassed.length}/${rows.length - nGood}; BAD ONES PASSED: ${badPassed.length}`);
for (const x of rows) console.log(`${x.l.id.slice(0, 8)} label ${x.l.run ? 'RUN ' : 'DONT'} → ${x.d.pass ? 'PASS' : 'fail'}${x.d.pass === x.l.run ? '' : '   <-- disagrees'}  (${x.l.why})\n    ${x.d.pass ? x.j.verdict.critique : x.d.why.slice(0, 3).join(' | ')}`);
console.log(`spent $${(ledger.spent() - before).toFixed(4)}`);
process.exit(badPassed.length ? 1 : 0);
