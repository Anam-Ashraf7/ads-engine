// Word lists shared by the policy check (ad text) and the page scorer (landing pages), in the four languages our sites use:
// English, Portuguese, Spanish, Italian. Each list is a set of word STEMS matched at the start of a word, lower-case,
// accents removed. They are deliberately short and reviewable: a person should be able to read every entry.
// OPEN QUESTION Q-P1 (QUESTIONS in the spec): which words to add or drop is a judgement; these are a first pass.

/** Google Misrepresentation: ads must not use death, accidents, illness, arrests or bankruptcy to induce fear or guilt.
 *  https://support.google.com/adspolicy/answer/6020955 */
export const NEGATIVE_EVENTS = {
  en: ['dead', 'death', 'die', 'died', 'dies', 'dying', 'killed', 'kill', 'murder', 'fatal', 'accident', 'crash', 'collision', 'injur', 'illness', 'cancer', 'disease', 'arrest', 'jail', 'prison', 'bankrupt', 'tragedy', 'tragic', 'stabb', 'shot dead', 'suicide', 'overdose', 'funeral'],
  pt: ['morre', 'morte', 'morreu', 'morto', 'falec', 'assassin', 'homicid', 'acidente', 'atropel', 'ferid', 'doenca', 'cancro', 'cancer', 'detid', 'preso', 'prisao', 'falencia', 'tragedia', 'tragico', 'esfaque', 'suicid', 'funeral'],
  es: ['muere', 'muerte', 'murio', 'muerto', 'fallec', 'asesin', 'homicid', 'accidente', 'atropell', 'herid', 'enfermedad', 'cancer', 'detenid', 'arrest', 'carcel', 'prision', 'quiebra', 'tragedia', 'tragico', 'apunal', 'suicid', 'funeral'],
  it: ['muore', 'morte', 'morto', 'deced', 'uccis', 'omicid', 'incidente', 'investit', 'ferit', 'malattia', 'cancro', 'tumore', 'arrestat', 'arresto', 'carcere', 'prigione', 'fallimento', 'tragedia', 'tragico', 'accoltell', 'suicid', 'funerale'],
};

/** Meta: ads about social issues, elections or politics are not allowed in the EU and need authorization elsewhere.
 *  Meta's category list sits on a help page we could not read, so these are common topics, not Meta's list.
 *  https://transparency.meta.com/policies/ad-standards/SIEP-advertising/SIEP/ */
export const SOCIAL_ISSUES = {
  en: ['election', 'vote', 'voting', 'ballot', 'referendum', 'candidate', 'politic', 'parliament', 'government', 'minister', 'mayor', 'council vote', 'immigra', 'refugee', 'asylum', 'abortion', 'gun control', 'firearm', 'climate change', 'protest', 'housing crisis', 'rent control', 'civil rights', 'lgbt', 'police reform', 'crime rate'],
  pt: ['eleic', 'voto', 'votar', 'referendo', 'candidat', 'politic', 'parlamento', 'governo', 'ministr', 'autarqu', 'presidente da camara', 'imigra', 'refugiad', 'asilo', 'aborto', 'armas', 'alteracoes climaticas', 'protesto', 'manifestac', 'greve', 'habitacao', 'rendas', 'direitos'],
  es: ['eleccion', 'voto', 'votar', 'referendum', 'candidat', 'politic', 'parlamento', 'gobierno', 'ministr', 'alcald', 'inmigra', 'refugiad', 'asilo', 'aborto', 'armas', 'cambio climatico', 'protesta', 'manifestacion', 'huelga', 'vivienda', 'alquiler', 'derechos'],
  it: ['elezion', 'voto', 'votare', 'referendum', 'candidat', 'politic', 'parlamento', 'governo', 'ministr', 'sindaco', 'immigra', 'rifugiat', 'asilo', 'aborto', 'armi', 'cambiamento climatico', 'protesta', 'manifestazion', 'sciopero', 'casa popolare', 'affitti', 'diritti'],
};

/** Phrases typical of clickbait or sensational text (Google Misrepresentation "clickbait"; Meta "shocking, sensational").
 *  Google gives no list, so this is ours. */
export const CLICKBAIT = {
  en: ["you won't believe", 'you will not believe', 'shocking', 'shocked', 'jaw-dropping', 'what happened next', 'this one trick', 'doctors hate', 'gone wrong', 'unbelievable', 'insane', 'mind-blowing', 'nobody tells you', 'they don\'t want you to know', 'before it\'s deleted', 'must see', 'last chance', 'act now', 'secret revealed', 'exposed'],
  pt: ['nao vai acreditar', 'chocante', 'inacreditavel', 'o que aconteceu a seguir', 'ninguem te conta', 'antes que apaguem', 'segredo revelado', 'imperdivel', 'ultima oportunidade'],
  es: ['no vas a creer', 'no creeras', 'impactante', 'increible lo que', 'lo que paso despues', 'nadie te cuenta', 'antes de que lo borren', 'secreto revelado', 'ultima oportunidad'],
  it: ['non crederai', 'scioccante', 'incredibile cosa', 'quello che e successo dopo', 'nessuno ti dice', 'prima che lo cancellino', 'segreto svelato', 'ultima occasione'],
};

/** Claims Google calls unreliable when improbable results are presented as likely. Ours, not Google's list. */
export const BIG_CLAIMS = {
  en: ['guaranteed', '100%', 'miracle', 'cure', 'risk-free', 'instant results', 'get rich', 'lose weight fast'],
  pt: ['garantido', 'milagre', 'cura', 'sem risco', 'resultados imediatos'],
  es: ['garantizado', 'milagro', 'cura', 'sin riesgo', 'resultados inmediatos'],
  it: ['garantito', 'miracolo', 'cura', 'senza rischi', 'risultati immediati'],
};

/** Meta personal attributes: ads must not assert or imply that the reader has one of these.
 *  https://transparency.meta.com/policies/ad-standards/objectionable-content/privacy-violations-personal-attributes/ */
export const PERSONAL_ATTRIBUTES = {
  en: ['black', 'white', 'asian', 'hispanic', 'latino', 'christian', 'muslim', 'jewish', 'buddhist', 'hindu', 'atheist', 'gay', 'lesbian', 'bisexual', 'trans', 'disabled', 'depress', 'anxious', 'anxiety', 'diabet', 'cancer', 'pregnant', 'overweight', 'fat', 'bankrupt', 'in debt', 'broke', 'unemployed', 'divorced', 'single', 'felon', 'criminal record', 'senior', 'over 50', 'over 60', '18'],
  pt: ['negro', 'cristao', 'muculmano', 'judeu', 'gay', 'lesbica', 'deficien', 'deprimid', 'ansios', 'diabet', 'gravida', 'obes', 'endividad', 'falid', 'desempregad', 'divorciad', 'solteir', 'cadastro criminal'],
  es: ['negro', 'cristiano', 'musulman', 'judio', 'gay', 'lesbiana', 'discapacit', 'deprimid', 'ansios', 'diabet', 'embarazada', 'obes', 'endeudad', 'en quiebra', 'desemplead', 'divorciad', 'soltero', 'antecedentes penales'],
  it: ['nero', 'cristiano', 'musulmano', 'ebreo', 'gay', 'lesbica', 'disabil', 'depress', 'ansios', 'diabet', 'incinta', 'obes', 'indebitat', 'fallit', 'disoccupat', 'divorziat', 'single', 'precedenti penali'],
};

/** Second-person openers that turn an attribute into "you are / you have …". */
export const YOU = {
  en: ['are you', 'do you have', 'do you suffer', 'you are', "you're", 'your', 'meet other'],
  pt: ['es ', 'voce e', 'voce tem', 'sofre de', 'tens ', 'conheca outros', 'conhece outros'],
  es: ['eres', 'usted es', 'tienes', 'sufres', 'conoce a otros'],
  it: ['sei ', 'hai ', 'soffri', 'conosci altri'],
};

export const LANGS = ['en', 'pt', 'es', 'it'];

/** Lower-case, accents removed, curly quotes straightened, so one list matches "Morreu" and "morreu". */
export const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase();

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Entries found in a text. An entry of 5+ characters matches at the start of a word ("injur" → "injured");
 *  a shorter one only as a whole word, so "die" never matches "diesel". Returns the distinct entries hit. */
export function hits(text, lists, langs = LANGS) {
  const t = fold(text);
  const found = new Set();
  for (const lang of langs)
    for (const w of lists[lang] ?? []) {
      const e = esc(fold(w));
      const rx = fold(w).length >= 5 ? `(^|[^a-z0-9])${e}` : `(^|[^a-z0-9])${e}($|[^a-z0-9])`;
      if (new RegExp(rx).test(t)) found.add(w);
    }
  return [...found];
}
