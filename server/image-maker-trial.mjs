// Real trial of the image maker (costs money, about $0.20–0.50): node server/image-maker-trial.mjs [article-id] [photo.jpg]
// Uses the sample articles in ad-writer-trial.mjs. With a photo file, it tests the "start from the article photo" path.
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLedger, createOpenAI, writerConfig } from './ad-writer.mjs';
import { createImageStore, makeImages } from './image-maker.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(readFileSync(resolve(HERE, '.env.local'), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const [id = 'en-festival', photoFile] = process.argv.slice(2);
const line = readFileSync(resolve(HERE, 'ad-writer-trial.mjs'), 'utf8').split('\n').find((l) => l.includes(`id: '${id}'`));
if (!line) throw new Error(`No sample article ${id}`);
const art = Function(`return ${line.trim().replace(/,$/, '')}`)();
const cfg = writerConfig(env);
const ledger = createLedger(resolve(HERE, 'logs', 'ai-spend.jsonl'), cfg.capUsd);
const photo = photoFile ? { ok: true, type: 'image/jpeg', bytes: readFileSync(photoFile), url: `file:${photoFile}` } : { ok: false, reason: 'no photo given to the trial' };
const before = ledger.spent();
const t0 = Date.now();
const r = await makeImages({ title: art.title, text: art.text, language: art.language, photo }, { llm: createOpenAI(cfg, { ledger }), key: cfg.key, ledger, store: createImageStore(resolve(HERE, 'data', 'images')) });
console.log(r.summary, `(${Math.round((Date.now() - t0) / 1000)} s)`);
console.log('plan:', JSON.stringify(r.plan, null, 1));
for (const i of r.images) console.log(`${i.pass ? 'PASS' : 'FAIL'} ${i.format} ${i.ratio} try ${i.attempt} score ${i.score} $${i.usd.toFixed(4)} ${i.id ?? ''}\n  read: ${JSON.stringify(i.textSeen)}\n  why: ${i.why.join(' | ')}`);
console.log(`spent this run $${(ledger.spent() - before).toFixed(4)}, total $${ledger.spent().toFixed(4)} of $${cfg.capUsd}`);
