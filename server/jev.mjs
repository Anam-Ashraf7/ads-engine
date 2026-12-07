// Jev, TypeSafe AI's decision model. It answers typed questions about some content with probabilities.
// Primary source: https://docs.typesafe.ai/api-reference (read 1 Dec 2026).
//   POST https://api.typesafe.ai/v1/systemone   Authorization: Bearer <key>
//   body:   { model, state, questions: { <id>: { type: "noul", instructions, criteria: { true, false } } } }
//   answer: { model, answers: { <id>: { type: "noul", noul: <0..1 = probability of yes> } }, usage: { input_tokens, output_tokens } }
// Price: $0.042 per million input tokens; output free (https://docs.typesafe.ai/models.md).
// Context: 64k tokens per request, 32k per question. No fixed limit on the number of questions.

export const JEV_URL = 'https://api.typesafe.ai/v1/systemone';
export const JEV_PRICE_PER_INPUT_TOKEN = 0.042 / 1_000_000;

const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

/** Settings from the environment. No TYPESAFE_API_KEY = Jev is off and the word check works alone. */
export function jevConfig(env = process.env) {
  return {
    key: env.TYPESAFE_API_KEY || '',
    // Pinned on purpose: TypeSafe advises pinning once thresholds are tuned, so a new model can't shift our answers silently.
    model: env.JEV_MODEL || 'jev-1.14.0',
    url: env.TYPESAFE_URL || JEV_URL,
    yes: num(env.JEV_YES, 0.7), // TypeSafe's suggested starting points (https://docs.typesafe.ai/primitives/noul.md)
    no: num(env.JEV_NO, 0.3),
    timeoutMs: num(env.JEV_TIMEOUT_MS, 8000),
  };
}

// What each documented error code means, in our words (https://docs.typesafe.ai/api/errors.md).
const ERRORS = {
  400: 'TypeSafe could not read the request (or it was too long).',
  401: 'TypeSafe refused the API key. Check TYPESAFE_API_KEY.',
  413: 'The request was too big for TypeSafe.',
  415: 'TypeSafe could not read the request encoding.',
  422: 'TypeSafe said a question was malformed.',
  429: 'Too many requests to TypeSafe right now (rate limit).',
  529: 'TypeSafe is overloaded right now.',
};

/**
 * @returns {{ enabled: boolean, cfg: object, ask: (state: unknown, questions: Record<string, object>) => Promise<{ model: string, answers: Record<string, any>, usage: { input_tokens: number, output_tokens: number }, costUsd: number }> }}
 * ask() throws an Error with .code ('off', 'timeout', 'network', 'http-<status>', 'bad-answer') when it can't get an answer.
 */
export function createJev(cfg = jevConfig(), fetchImpl = fetch) {
  const fail = (code, message) => Object.assign(new Error(message), { code });
  /** opts.assets: images, as { <ref>: { type: 'image', format: 'jpg'|'png', data_base64 } } (https://docs.typesafe.ai/images.md).
   *  Sending images turns on TypeSafe's experimental image mode (header TypeSafe-Danger-Zone-Images). */
  async function ask(state, questions, opts = {}) {
    if (!cfg.key) throw fail('off', 'Jev is off (no TYPESAFE_API_KEY).');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? cfg.timeoutMs);
    const images = opts.assets && Object.keys(opts.assets).length > 0;
    let r;
    try {
      r = await fetchImpl(cfg.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json', ...(images ? { 'TypeSafe-Danger-Zone-Images': 'true' } : {}) },
        body: JSON.stringify({ model: cfg.model, state, questions, ...(images ? { assets: opts.assets } : {}) }),
        signal: ctrl.signal,
      });
    } catch (err) {
      throw err?.name === 'AbortError' ? fail('timeout', `TypeSafe did not answer within ${(opts.timeoutMs ?? cfg.timeoutMs) / 1000} s.`) : fail('network', `Can't reach TypeSafe: ${err?.message ?? err}`);
    } finally {
      clearTimeout(timer);
    }
    if (!r.ok) throw fail(`http-${r.status}`, ERRORS[r.status] ?? `TypeSafe answered HTTP ${r.status}.`);
    let out;
    try {
      out = await r.json();
    } catch {
      throw fail('bad-answer', 'TypeSafe sent something that is not JSON.');
    }
    // Every question must come back as a noul with a number from 0 to 1. Anything else: we don't guess.
    for (const id of Object.keys(questions)) {
      const a = out?.answers?.[id];
      if (questions[id].type === 'noul' && !(a?.type === 'noul' && typeof a.noul === 'number' && a.noul >= 0 && a.noul <= 1)) throw fail('bad-answer', `TypeSafe's answer to "${id}" is missing or not a probability.`);
    }
    const usage = { input_tokens: Number(out.usage?.input_tokens) || 0, output_tokens: Number(out.usage?.output_tokens) || 0 };
    return { model: String(out.model ?? cfg.model), answers: out.answers, usage, costUsd: usage.input_tokens * JEV_PRICE_PER_INPUT_TOKEN };
  }
  return { enabled: !!cfg.key, cfg, ask };
}
