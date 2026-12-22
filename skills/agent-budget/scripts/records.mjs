// model-budget: session records and compaction help (item 5). Opt-in: records=on.
// W0.1 stub: the contract only. W1.7 builds it.

const notBuilt = (name) => {
  throw new Error(`${name}: not built`);
};

/** { used, window } or null: the context use from a transcript tail, with the injected parser. */
export const contextUse = (transcriptTail, env, input, parse, formula) => notBuilt("contextUse");
/** True when the session record nudge is due. */
export const nudgeDue = (use, state, nowMs) => notBuilt("nudgeDue");
/** The text session-start prints after a compaction, or "". */
export const reinjectText = (root, opts) => notBuilt("reinjectText");
/** The number of progress files without DONE in a checkpoint folder. */
export const progressCount = (folder) => notBuilt("progressCount");
/** The shape-checked records.json content, or an empty one. */
export const parseRecords = (raw) => notBuilt("parseRecords");
/** Handler, under refresh.lock. */
export const onRefresh = async (ctx) => notBuilt("records.onRefresh");
/** Handler: { extra: { context }, said }. */
export const onHook = (ctx) => notBuilt("records.onHook");
/** `records init` and `records status`: { out, code }. */
export const recordsCommand = (ctx) => notBuilt("records.recordsCommand");
/** Handler for session-start: { out, code }. */
export const sessionStart = (ctx) => notBuilt("records.sessionStart");
/** Handler for pre-compact: { out, code }. */
export const preCompact = (ctx) => notBuilt("records.preCompact");
