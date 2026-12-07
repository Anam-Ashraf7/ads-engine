// PROTOTYPE: talks to server/gads-server.mjs through the Vite proxy at /api. The server runs in test mode (a Google Ads
// test account) or live mode (real accounts on its allowlist). Everything else in the mockup stays on made-up data.
import { sessionEnded } from '../Login';

export interface StepResult {
  ok: boolean;
  warn?: boolean;
  refused?: boolean;
  step: string;
  httpStatus: number;
  durationMs: number;
  summary: string;
  google?: unknown;
  [extra: string]: unknown;
}

export interface LiveCampaign {
  id: string;
  name: string;
  type: string;
  status: 'ENABLED' | 'PAUSED' | string;
  primaryStatus: string;
  primaryStatusReasons: string[];
  dailyUsd: number; // in the account's currency
  monthToDate: { spendUsd: number; clicks: number; impressions: number; conversions: number };
  testCampaign: boolean;
  experimentType: 'BASE' | 'DRAFT' | 'EXPERIMENT' | string;
}

export interface CapEntry {
  time: string;
  mode: 'test' | 'live';
  account: string;
  source: 'auto' | 'manual' | 'api-check';
  apply?: boolean;
  action: 'none' | 'lower-budget' | 'pause' | 'error';
  summary?: string;
}

export interface Health extends StepResult {
  mode?: 'test' | 'live';
  allowlist?: string[];
  caps?: { maxDailyBudget: number; monthlyCap: number | null; capEveryHours: number | null };
  accounts?: { role: string; id: string; name?: string; currency?: string; testAccount?: boolean; error?: string[]; hint?: string | null }[];
  accessLevel?: string;
  lastCap?: CapEntry | null;
}

// The account every call is for. Only matters in live mode with more than one allowlisted account.
let account: string | null = null;
export const setAccount = (id: string | null) => {
  account = id;
};

// The type-to-confirm box for owners. OwnerConfirmHost registers it; null until then.
export type PhraseAsk = (q: { phrase: string; summary: string }) => Promise<string | null>;
let askPhrase: PhraseAsk | null = null;
export const setPhraseAsk = (f: PhraseAsk | null) => {
  askPhrase = f;
};

/** Calls the server. A dead server or proxy error comes back as a failed step, never a thrown error. */
export async function call(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<StepResult> {
  const t0 = performance.now();
  const withAccount = method === 'GET' ? (account ? `${path}${path.includes('?') ? '&' : '?'}account=${account}` : path) : path;
  const payload = method === 'POST' ? { ...(body ?? {}), ...(account ? { account } : {}) } : undefined;
  try {
    const r = await fetch(`/api${withAccount}`, {
      method,
      headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const text = await r.text();
    try {
      const out = JSON.parse(text) as StepResult;
      if (out.signedOut) sessionEnded();
      // Owner, money action: the server wants the exact phrase typed. Ask, then send the same request again with it.
      if (out.needsConfirm && method === 'POST' && askPhrase) {
        const typed = await askPhrase({ phrase: String(out.phrase ?? ''), summary: out.summary });
        if (typed) return call(method, path, { ...(body ?? {}), ownerConfirm: typed });
        return { ...out, summary: 'Not done: you cancelled.' };
      }
      return out;
    } catch {
      return offline(path, t0, `The Google Ads server isn't answering (HTTP ${r.status}). Start it with "npm run dev:live".`);
    }
  } catch {
    return offline(path, t0, 'The Google Ads server isn\'t running. Start it with "npm run dev:live".');
  }
}

const offline = (path: string, t0: number, summary: string): StepResult => ({ ok: false, step: path, httpStatus: 0, durationMs: Math.round(performance.now() - t0), summary, offline: true });

export const api = {
  health: () => call('GET', '/health') as Promise<Health>,
  setup: () => call('POST', '/setup'),
  campaigns: () => call('GET', '/campaigns'),
  /** Live mode: switching on needs confirm "ENABLE <id>"; the server refuses it otherwise. */
  setStatus: (id: string, status: 'PAUSED' | 'ENABLED', confirm?: string) => call('POST', `/campaigns/${id}/status`, { status, confirm }),
  setBudget: (id: string, dailyUsd: number) => call('POST', `/campaigns/${id}/budget`, { dailyUsd }),
  /** Your own Search campaign, always created paused. The server checks every field against Google's limits. */
  createCampaign: (body: Record<string, unknown>) => call('POST', '/campaigns/create', body),
  /** A new ad in an existing campaign. Live mode, running campaign: needs confirm "ENABLE <id>". */
  addAd: (id: string, ad: Record<string, unknown>, confirm?: string) => call('POST', `/campaigns/${id}/ads`, { ...ad, confirm }),
  ads: () => call('GET', '/ads'),
  keywords: () => call('GET', '/keywords'),
  conversions: () => call('GET', '/conversions'),
  /** Test mode: a cap for the ae-apitest- campaigns. Live mode: the account cap (a request can lower it, never raise it). */
  capCheck: (monthlyCapUsd: number | undefined, apply: boolean) => call('POST', '/cap-check', { monthlyCapUsd, apply }),
  capLog: () => call('GET', '/cap-log'),
  experiments: () => call('POST', '/experiments'),
  keywordIdeas: () => call('GET', '/keyword-ideas'),
  cleanup: () => call('POST', '/cleanup'),
};

/** Money in the account's currency, e.g. "$3.00" or "€3.00"; falls back to the bare number. */
export function money(n: number, currency = 'USD') {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(n);
  } catch {
    return n.toFixed(2);
  }
}
export const usd = (n: number) => money(n, 'USD');

// ---------- Meta (Facebook and Instagram) ----------
export interface MetaHealth extends StepResult {
  enabled?: boolean;
  mode?: 'sandbox' | 'live';
  accounts?: { id: string; name?: string; currency?: string; status?: string; error?: string }[];
  pageConfigured?: boolean;
  caps?: { maxDailyBudget: number; monthlyCap: number; capEveryHours: number };
  lastCap?: { time: string; source: string; summary?: string } | null;
}
export interface MetaLiveCampaign {
  id: string;
  name: string;
  objective: string;
  status: string;
  effectiveStatus: string;
  daily: number | null;
  budgetAt: string;
  monthToDate: { spend: number; clicks: number; impressions: number };
}
export const metaApi = {
  health: () => call('GET', '/meta/health') as Promise<MetaHealth>,
  campaigns: () => call('GET', '/meta/campaigns'),
  setStatus: (id: string, status: 'PAUSED' | 'ACTIVE', confirm?: string) => call('POST', `/meta/campaigns/${id}/status`, { status, confirm }),
  setBudget: (id: string, daily: number) => call('POST', `/meta/campaigns/${id}/budget`, { daily }),
  capCheck: (apply: boolean) => call('POST', '/meta/cap-check', { apply }),
  /** Image, campaign, ad set, creative and ad, all created paused. */
  createCampaign: (body: Record<string, unknown>) => call('POST', '/meta/campaigns/create', body),
  /** Running campaign: needs confirm "ENABLE <id>". */
  addAd: (id: string, ad: Record<string, unknown>, confirm?: string) => call('POST', `/meta/campaigns/${id}/ads`, { ...ad, confirm }),
};

// ---------- AdSense setup checker, read-only ----------
export interface AdsenseRow {
  domain: string;
  platform: 'custom' | 'wordpress' | 'webflow' | 'other';
  access: boolean | null;
  unlisted?: boolean;
  note?: string;
  adsense: { domain: string; state: string; autoAdsEnabled: boolean; coveredBy?: string } | null;
  code: { script: boolean; meta: boolean; otherPublisher: boolean; error?: string } | null;
  adsTxt: boolean | null;
  stage: string;
  ready: boolean;
  step: string;
  blockers?: string[];
}
export const adsenseApi = {
  health: () => call('GET', '/adsense/health'),
  sites: (refresh = false) => call('GET', `/adsense/sites${refresh ? '?refresh=1' : ''}`),
};

// ---------- Search Console (SEO), read-only ----------
export interface SeoHealth extends StepResult {
  enabled?: boolean;
  sites?: { siteUrl: string; permissionLevel: string }[];
  others?: { siteUrl: string; permissionLevel: string }[];
  hint?: string | null;
}
export interface SeoOverviewSite {
  siteUrl: string;
  last?: string | null;
  start?: string;
  totals?: { clicks: number; impressions: number; ctr: number; position: number };
  previous?: { clicks: number; impressions: number; ctr: number; position: number };
  error?: string;
  hint?: string | null;
}
export const seoApi = {
  health: () => call('GET', '/seo/health') as Promise<SeoHealth>,
  overview: (days: number) => call('GET', `/seo/overview?days=${days}`) as Promise<StepResult & { sites?: SeoOverviewSite[] }>,
  performance: (site: string, days: number, type = 'web') => call('GET', `/seo/performance?site=${encodeURIComponent(site)}&days=${days}&type=${type}`),
  inspect: (site: string, url: string) => call('POST', '/seo/inspect', { site, url }),
};

// ---------- Policy check (ad text) and page scorer (landing pages), both read-only ----------
export interface PolicyFinding {
  rule: string;
  level: 'block' | 'review' | 'warn' | 'fail' | 'info';
  platform?: string;
  message: string;
  source?: string;
  words?: string[];
}
export interface PolicyResult {
  ok: boolean;
  level: 'block' | 'review' | 'warn' | null;
  findings: PolicyFinding[];
  /** The AI second opinion (server/policy-ai.mjs). used: false when it is off or failed; the word check then stands alone. */
  ai?: { used: boolean; reason?: string; error?: string; model?: string; costUsd?: number };
}
export interface PageScore extends StepResult {
  verdict?: 'ok' | 'warn' | 'fail';
  findings?: PolicyFinding[];
  measures?: { status: number; title: string; h1: string; words: number; adSlots: number; wordsPerAd: number | null; autoAds: boolean; canonical: string | null; noindex: boolean };
}
// ---------- AI ad writer (server/ad-writer.mjs): article in, checked ad text out ----------
export interface GoogleDraftAd { headlines: string[]; descriptions: string[]; path1: string; path2: string }
export interface MetaDraftAd { primaryText: string; headline: string; description: string }
export interface WriteAdResult extends StepResult {
  written?: boolean;
  platform?: 'google' | 'meta';
  language?: string;
  model?: string;
  results?: { ad: GoogleDraftAd | MetaDraftAd; policy?: PolicyResult }[];
  dropped?: Record<string, unknown>[];
  tries?: number;
  usd?: number;
  usage?: { input: number; output: number };
  voice?: VoiceUse | null;
}
/** Proof the site voice was used, measured by code on the ad's own words (server/ad-creative.mjs voiceCheck). null = written without it. */
export interface VoiceUse { site: string; confirmed: boolean; builtAt?: string; source?: 'site' | 'sample'; words: string[]; phrases: string[]; banned: string[]; sentenceAvg: number; siteSentenceAvg: number | null }
export const writerApi = {
  write: (b: { title: string; text: string; url?: string; context?: string; language: string; platform: 'google' | 'meta'; countries: string[]; useVoice?: boolean }) => call('POST', '/ai/write-ad', b) as Promise<WriteAdResult>,
};
// ---------- AI image maker (server/image-maker.mjs): article in, 4 judged Meta images out ----------
export interface MadeImage {
  id: string | null;
  format: string;
  formatName: string;
  angle: string;
  ratio: '4:5';
  attempt: number;
  pass: boolean | null; // null = not judged (the judge is off by default)
  textOk?: boolean | null; // judge off: true = every word right; false = wrong/extra words; null = check broke
  why: string[];
  critique: string;
  textSeen: string[];
  words: string[];
  score: number | null;
  usd: number;
}
/** The layers of one ad idea (server/ad-creative.mjs): who, why, hook, the fact it rests on, slot and scene. */
export interface AdLayers { reader: string; awareness: string; angle: string; hook: string; factQuote: string; pull?: number; typicality: number; slot: 'fit' | 'open' | 'random'; world: string | null }
export interface AdConcept { format: string; shape_name?: string; angle: string; headline: string; lines: string[]; picture: string; layout: string; why: string; layers?: AdLayers }
export interface MakeImagesResult extends StepResult {
  plan?: { concepts: AdConcept[]; timingProblem: string; factsUsed: string[] };
  dropped?: { format: string; words: string[]; why: string[] }[];
  images?: MadeImage[];
  kind?: 'article' | 'site';
  sample?: { title: string; url: string } | null;
  fromPhoto?: string | null;
  photoNote?: string | null;
  model?: string;
  judged?: boolean;
  judgeModel?: string | null;
  judgeVersion?: string | null;
  voice?: VoiceUse | null;
  usd?: number;
}
export const imageUrl = (id: string) => `/api/ai/images/${id}.jpg`;
export const imagesApi = {
  make: (b: { title: string; text: string; url?: string; context?: string; language: string; headline?: string; useVoice?: boolean }) => call('POST', '/ai/make-images', b) as Promise<MakeImagesResult>,
};
/** A site's voice card (server/ad-creative.mjs): how the site writes, quoted from its own pages. */
export interface VoiceCard {
  site: string;
  builtAt: string;
  source: 'site' | 'sample';
  pages: string[];
  confirmed: boolean;
  pov: string;
  sentence: { avg: number; max: number };
  humour: { kind: string; evidence: string[] };
  signature_phrases: string[];
  hobby_words: string[];
  local_words: string[];
  banned: string[];
  never_does: string[];
  examples_on: string[];
  examples_off: string[];
  visual: { known: boolean; subjects: string[]; people: string; light: string; never_show: string[] };
  questions: string[];
  warnings: string[];
  owner_notes?: string;
}
export interface VoiceCardResult { ok: boolean; summary: string; site?: string; card?: VoiceCard | null; usd?: number }
export const voiceApi = {
  get: (url: string) => call('GET', `/ai/voice-card?url=${encodeURIComponent(url)}`) as Promise<VoiceCardResult>,
  build: (url: string) => call('POST', '/ai/voice-card', { url }) as Promise<VoiceCardResult>,
  confirm: (b: { url: string; banned?: string[]; never_does?: string[]; notes?: string }) => call('POST', '/ai/voice-card/confirm', b) as Promise<VoiceCardResult>,
};
/** Hand-off from the image maker to Meta's "New campaign" form (Meta tab): the chosen image and the ad text. */
export interface MetaDraft { link: string; primaryText: string; headline: string; description: string; image: { type: string; data: string; name: string; size: number } }
let metaDraft: MetaDraft | null = null;
export const NEW_META_CAMPAIGN_EVENT = 'ae:new-meta-campaign-from-draft';
export function offerMetaDraft(d: MetaDraft) {
  metaDraft = d;
  window.dispatchEvent(new Event(NEW_META_CAMPAIGN_EVENT));
}
export function takeMetaDraft(): MetaDraft | null {
  const d = metaDraft;
  metaDraft = null;
  return d;
}

/** Hand-off from the ad writer to the "New campaign" form: the writer leaves a draft here and fires the event. */
export interface CampaignDraft { name: string; finalUrl: string; headlines: string[]; descriptions: string[]; path1: string; path2: string; language: string; countries: string[] }
let campaignDraft: CampaignDraft | null = null;
export const NEW_CAMPAIGN_EVENT = 'ae:new-campaign-from-draft';
export function offerCampaignDraft(d: CampaignDraft) {
  campaignDraft = d;
  window.dispatchEvent(new Event(NEW_CAMPAIGN_EVENT));
}
export function takeCampaignDraft(): CampaignDraft | null {
  const d = campaignDraft;
  campaignDraft = null;
  return d;
}

export const checksApi = {
  ad: (ad: Record<string, unknown>, platform: 'google' | 'meta', countries: string[]) => call('POST', '/checks/ad', { ad, platform, countries }) as Promise<StepResult & { policy?: PolicyResult }>,
  page: (url: string) => call('POST', '/checks/page', { url }) as Promise<PageScore>,
};
/** " · 2 things for a person to check: …" when a sent ad had review-level policy findings, else ''. */
export function policyNote(r: StepResult): string {
  const pol = r.policy as PolicyResult | undefined;
  const review = pol?.findings.filter((f) => f.level === 'review') ?? [];
  return review.length ? ` · Policy check: ${review.length} thing${review.length > 1 ? 's' : ''} for a person to check (${review.map((f) => f.rule).join(', ')}).` : '';
}

// ---------- people and approvals (server/access.mjs) ----------
export type ServerRole = 'viewer' | 'operator' | 'manager' | 'admin' | 'owner';
export const SERVER_ROLES: ServerRole[] = ['viewer', 'operator', 'manager', 'admin', 'owner'];
export interface Person {
  id: number;
  name: string;
  displayName: string;
  role: ServerRole;
}
export interface PersonRow extends Person {
  active: boolean;
  hasPassword: boolean;
  setupPending: boolean;
  createdAt: string;
  createdBy: string | null;
}
export interface Approval {
  id: number;
  action: string;
  summary: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired' | 'done' | 'failed';
  requestedAt: string;
  expiresAt: string;
  decidedAt: string | null;
  note: string | null;
  result: { ok: boolean; summary: string } | null;
  requestedById: number;
  requestedBy: string;
  decidedBy: string | null;
}
export const accessApi = {
  people: () => call('GET', '/people') as Promise<StepResult & { people?: PersonRow[] }>,
  add: (name: string, role: ServerRole, displayName?: string) => call('POST', '/people', { name, role, displayName }) as Promise<StepResult & { setupLink?: string }>,
  change: (id: number, change: { role?: ServerRole; active?: boolean }) => call('POST', `/people/${id}`, change),
  reset: (id: number) => call('POST', `/people/${id}/reset`) as Promise<StepResult & { setupLink?: string }>,
  approvals: (all = false) => call('GET', `/approvals${all ? '?status=all' : ''}`) as Promise<StepResult & { approvals?: Approval[]; canApprove?: boolean; me?: number }>,
  decide: (id: number, verdict: 'approve' | 'reject', note?: string) => call('POST', `/approvals/${id}/${verdict}`, { note }),
  cancel: (id: number) => call('POST', `/approvals/${id}/cancel`),
};
