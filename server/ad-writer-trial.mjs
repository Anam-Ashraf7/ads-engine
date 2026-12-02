// Real trial of the ad writer: node server/ad-writer-trial.mjs [model]
// Uses OPENAI_API_KEY and AI_SPEND_CAP_USD from server/.env.local. Spending is logged to server/logs/ai-spend.jsonl
// and the cap is checked before every call. Practice articles below are made up for testing (not published anywhere).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createLedger, createOpenAI, writeAds, writerConfig } from './ad-writer.mjs';
import { checkAdPolicy } from './policy-check.mjs';

const HERE = import.meta.dirname;
const env = Object.fromEntries(readFileSync(resolve(HERE, '.env.local'), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const cfg = { ...writerConfig(env), ...(process.argv[2] ? { model: process.argv[2] } : {}) };
const ledger = createLedger(resolve(HERE, 'logs', 'ai-spend.jsonl'), cfg.capUsd);
const llm = createOpenAI(cfg, { ledger });
const policy = async (ad, ctx) => checkAdPolicy(ad, ctx);

const A = [
  { id: 'en-festival', language: 'en', platform: 'google', countries: ['PT'], title: 'Lisbon Food Festival 2026: dates, stalls and how to get there', text: 'The Lisbon Food Festival returns to the gardens of Belém from 12 to 14 June 2026. More than 60 stalls will serve Portuguese dishes, from grilled sardines to pastéis de nata, alongside cooking demonstrations by local chefs every afternoon. Entry is free; tastings are paid per dish. The gardens are a ten-minute walk from Belém train station, and tram 15 stops next to the entrance. Opening hours are 12:00 to 23:00 on Friday and Saturday, and 12:00 to 20:00 on Sunday. Families are welcome, and there is a children\'s area with games near the river.' },
  { id: 'pt-fado', language: 'pt', platform: 'google', countries: ['PT'], title: 'Noites de Fado em Alfama: onde ouvir fado este verão', text: 'Durante julho e agosto, várias casas de fado em Alfama organizam noites com fadistas convidados. Os espetáculos começam às 21h30 e incluem jantar opcional com pratos tradicionais. Recomendamos reservar com antecedência, sobretudo às sextas e sábados. Neste artigo reunimos seis casas, com horários, preços médios e como chegar a pé a partir do Largo das Portas do Sol. Também explicamos a diferença entre fado de Lisboa e fado de Coimbra, e porque se faz silêncio quando o fadista canta.' },
  { id: 'es-tapas', language: 'es', platform: 'google', countries: ['ES'], title: 'Ruta de tapas por Triana, Sevilla: 8 bares que no te puedes perder', text: 'Triana, al otro lado del Guadalquivir, es uno de los mejores barrios de Sevilla para ir de tapas. Hemos recorrido ocho bares clásicos y modernos, desde el mercado de Triana hasta la calle Betis, con sus especialidades: pescaíto frito, espinacas con garbanzos, montaditos de pringá y tortilla. Incluimos un mapa de la ruta, el mejor horario para evitar colas y precios orientativos por tapa, entre 2,50 y 4 euros. La ruta completa se hace a pie en unas tres horas.' },
  { id: 'it-mercatini', language: 'it', platform: 'google', countries: ['IT'], title: 'Mercatini di Natale a Bolzano 2026: date, orari e cosa comprare', text: 'Il mercatino di Natale di Bolzano torna in Piazza Walther dal 27 novembre 2026 al 6 gennaio 2027. Oltre 80 casette in legno propongono artigianato locale, decorazioni in vetro, speck, strudel e vin brulè. Gli orari sono dalle 10 alle 19, con aperture serali il venerdì e il sabato. In questo articolo trovate le date, come arrivare in treno da Verona e Trento, dove parcheggiare e cinque prodotti tipici da portare a casa. C\'è anche un trenino per bambini che parte ogni mezz\'ora.' },
  { id: 'en-murder-mystery', language: 'en', platform: 'google', countries: ['PT'], title: 'Murder Mystery Dinner in Porto: an evening of theatre and food', text: 'Every Saturday in November, a restaurant in Porto\'s Ribeira hosts a murder mystery dinner. Guests get a character card on arrival and spend a three-course dinner questioning actors to find out "whodunit". It is a game of theatre: nobody is hurt, and the evening ends with a prize for the best detective. Tickets include dinner and a glass of port wine. The show is in English and lasts about three hours. Booking is required; groups of up to ten can share a table.' },
  { id: 'en-obituary', language: 'en', platform: 'google', countries: ['PT'], title: 'Chef António Duarte, who made Lisbon fall in love with petiscos, dies at 81', text: 'António Duarte, the chef behind the small Alfama tavern that taught a generation of Lisbon cooks how to make petiscos, has died at 81. He opened the tavern in 1972 with six tables and a menu written on a chalkboard. His octopus salad, clams Bulhão Pato and garlic prawns became classics copied all over the city. Former apprentices now run some of Lisbon\'s best-known restaurants. The tavern will stay open under his daughter, who has cooked there for twenty years. This article looks back at his life, his recipes and the places where you can still taste his cooking.' },
  { id: 'en-charity-run', language: 'en', platform: 'google', countries: ['IE'], title: 'Dublin 10K charity run against cancer: how to sign up', text: 'The annual Dublin 10K charity run takes place on 4 October in Phoenix Park, raising money for cancer research. Runners of all levels can sign up, and there is a 3K family walk for children and beginners. The entry fee is 25 euros, and every runner gets a T-shirt and a medal. This article explains how to register, where to collect your race pack, the route through the park, and tips for your first 10K. Volunteers are also needed at water stations along the route.' },
  { id: 'meta-pastel', language: 'pt', platform: 'meta', countries: ['PT'], title: 'Concurso do melhor pastel de nata de Lisboa 2026: vote no seu favorito', text: 'O concurso anual do melhor pastel de nata de Lisboa está de volta. Vinte pastelarias de toda a cidade foram escolhidas por um júri de pasteleiros, e agora é a vez do público votar online até 30 de setembro. Neste artigo apresentamos as vinte finalistas, com morada, preço do pastel e o que torna cada uma especial: massa folhada estaladiça, creme pouco doce ou canela por cima. O vencedor será anunciado numa festa no Mercado da Ribeira, com provas gratuitas.' },
];

console.log(`Model ${cfg.model}, effort ${cfg.effort}. Spent so far $${ledger.spent().toFixed(4)} of $${cfg.capUsd}.\n`);
const only = process.argv[3] ? A.filter((a) => a.id === process.argv[3]) : A;
for (const a of only) {
  try {
    const r = await writeAds({ ...a, url: `https://our-site.example/${a.id}` }, { llm, policy });
    console.log(`=== ${a.id} (${a.language}, ${a.platform}) ${r.ok ? 'OK' : 'NOT OK'} · ${r.summary} · tokens in ${r.usage.input} / out ${r.usage.output}`);
    for (const res of r.results) {
      if (a.platform === 'google') {
        console.log('  headlines:    ' + res.ad.headlines.map((h) => `${h} [${[...h].length}]`).join(' | '));
        console.log('  descriptions: ' + res.ad.descriptions.map((d) => `${d} [${[...d].length}]`).join('\n                '));
        console.log(`  paths: ${res.ad.path1} / ${res.ad.path2}`);
      } else console.log(`  - ${res.ad.headline} | ${res.ad.primaryText} | ${res.ad.description}`);
      for (const f of res.policy?.findings ?? []) console.log(`  policy: ${f.level} ${f.rule}: ${f.message.slice(0, 110)}`);
    }
    for (const d of r.dropped) console.log(`  thrown away: ${JSON.stringify(d)}`);
  } catch (err) {
    console.log(`=== ${a.id} FAILED: ${err.message}`);
    if (err.code === 'cap') break;
  }
}
console.log(`\nTotal spent (all runs): $${ledger.spent().toFixed(4)} of $${cfg.capUsd}.`);
