// model-budget: the API-equivalent price table (item 12). Pure: no I/O.
// W0.1 stub: the contract only. W1.4 builds it.

const notBuilt = (name) => {
  throw new Error(`${name}: not built`);
};

/** The date the prices were checked, "YYYY-MM-DD". null until built. */
export const PRICES_AS_OF = null;
/** US dollars per million tokens per normalised model id: { input, output, cache_read }. Empty until built. */
export const PRICES = Object.freeze({});

/** Lower case, no trailing "[...]" and no trailing date. */
export const normalizeModel = (id) => notBuilt("normalizeModel");
/** { input, output, cache_read, defaulted } for a model id, with the family or Opus fallback. */
export const priceOf = (model) => notBuilt("priceOf");
/** API-equivalent US dollars for one usage record ({ model, input, output, cache_read, cache_5m, cache_1h }). */
export const usdOf = (usage) => notBuilt("usdOf");
