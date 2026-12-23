// model-budget: the API-equivalent price table (item 12). Pure: no I/O, no network.
//
// Kept by hand from Anthropic's public price page (platform.claude.com/docs/en/about-claude/pricing),
// checked on PRICES_AS_OF. Update it at each release. A plan user pays no per-token price: these
// numbers are only a common unit to weigh token kinds and models against each other.

/** The date the prices were checked, "YYYY-MM-DD". */
export const PRICES_AS_OF = "2026-12-23";

/** Cache writes are priced from the input price: 1.25 times for the 5-minute cache, 2 times for the 1-hour cache. */
export const CACHE_5M = 1.25;
export const CACHE_1H = 2;

const p = (input, output, cache_read) => Object.freeze({ input, output, cache_read });

/**
 * US dollars per million tokens per normalised model id: { input, output, cache_read }.
 * Standard speed, global routing, no batch discount. Claude Haiku 5.5 has the price for prompts up
 * to 100,000 tokens (see the note on usdOf).
 */
export const PRICES = Object.freeze({
  "claude-fable-5-2": p(8, 40, 0.2),
  "claude-mythos-5-2": p(8, 40, 0.2),
  "claude-fable-5-1": p(10, 50, 0.25),
  "claude-mythos-5-1": p(10, 50, 0.25),
  "claude-fable-5": p(10, 50, 1),
  "claude-mythos-5": p(10, 50, 1),
  "claude-opus-5-5": p(4, 20, 0.2),
  "claude-opus-5": p(5, 25, 0.5),
  "claude-opus-4-8": p(5, 25, 0.5),
  "claude-opus-4-7": p(5, 25, 0.5),
  "claude-opus-4-6": p(5, 25, 0.5),
  "claude-opus-4-5": p(5, 25, 0.5),
  "claude-opus-4-1": p(15, 75, 1.5),
  "claude-opus-4": p(15, 75, 1.5),
  "claude-sonnet-5-5": p(2, 10, 0.1),
  "claude-sonnet-5": p(2, 10, 0.2),
  "claude-sonnet-4-6": p(3, 15, 0.3),
  "claude-sonnet-4-5": p(3, 15, 0.3),
  "claude-sonnet-4": p(3, 15, 0.3),
  "claude-haiku-5-5": p(0.1, 0.5, 0.01),
  "claude-haiku-4-5": p(1, 5, 0.1),
});

/**
 * The newest model of each family with a confirmed id: the price for an unknown id that names the
 * family. The price page also lists Opus 5.6 and Sonnet 5.6 at the 5.5 prices, but no source seen gives
 * their ids, so they get these prices through the family fallback, flagged.
 */
export const NEWEST = Object.freeze({
  fable: "claude-fable-5-2",
  mythos: "claude-mythos-5-2",
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
});

/** The stated default for an id that names no family: the newest Opus price. */
export const DEFAULT_MODEL = NEWEST.opus;

const FAMILIES = ["fable", "mythos", "opus", "sonnet", "haiku"];

/**
 * Lower case, no trailing "[...]" (such as "[1m]") and no trailing date ("-20251001" or "@20251101").
 * Also drops a cloud prefix ("us.anthropic.", "us-gov.anthropic.", "anthropic.") and a Bedrock version ("-v1:0"), so the
 * same model always gets the same key. Not a string: "".
 */
export function normalizeModel(id) {
  if (typeof id !== "string") return "";
  let m = id.trim().toLowerCase().slice(0, 200);
  m = m.replace(/\[[^\]]*\]$/, "");
  m = m.replace(/^(?:[a-z-]{2,10}\.)?anthropic\./, "");
  m = m.replace(/-v\d+(?::\d+)?$/, "");
  m = m.replace(/[-@]\d{8}$/, "");
  return m;
}

/** The family an id names (fable, mythos, opus, sonnet or haiku), or null. */
export function familyOf(id) {
  const m = normalizeModel(id);
  return FAMILIES.find((f) => m.includes(f)) ?? null;
}

/**
 * { input, output, cache_read, defaulted } for a model id. A known id has its own price. An unknown
 * id that names a family gets that family's newest price; any other gets the newest Opus price.
 * Either fallback sets `defaulted`, so `show` and `doctor` can say "default price used".
 */
export function priceOf(model) {
  const m = normalizeModel(model);
  if (Object.hasOwn(PRICES, m)) return { ...PRICES[m], defaulted: false };
  const fam = familyOf(m);
  return { ...PRICES[fam ? NEWEST[fam] : DEFAULT_MODEL], defaulted: true };
}

const n0 = (x) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);

/**
 * API-equivalent US dollars for one usage record ({ model, input, output, cache_read, cache_5m,
 * cache_1h }, token counts). Always a number, 0 or more. Base prices only: the records may be sums
 * over many requests, so the per-request Claude Haiku 5.5 price above 100,000 prompt tokens and the
 * fast-mode price are not applied (a small undercount on those).
 */
export function usdOf(usage) {
  if (!usage || typeof usage !== "object") return 0;
  const pr = priceOf(usage.model);
  const usd =
    n0(usage.input) * pr.input +
    n0(usage.output) * pr.output +
    n0(usage.cache_read) * pr.cache_read +
    n0(usage.cache_5m) * pr.input * CACHE_5M +
    n0(usage.cache_1h) * pr.input * CACHE_1H;
  return usd / 1e6;
}
