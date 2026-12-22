// model-budget: measured cost per agent kind and fan-out sizing (items 1 and 10).
// W0.1 stub: the contract only. W1.5 builds it.

const notBuilt = (name) => {
  throw new Error(`${name}: not built`);
};

/** Streams one agent transcript with the injected parser: { model, usd, min, tok }. */
export const agentCost = async (path, parse) => notBuilt("agentCost");
/** The measured cost of a kind ("<model>/<role>") with its fallback chain, or null. */
export const costOf = (costs, kind) => notBuilt("costOf");
/** Join "kind" and "cost" lines of agents.log by id, in either order. */
export const joinAgentLog = (lines, nowMs) => notBuilt("joinAgentLog");
/** Calibration samples (points per dollar) from readings and agent spans; busyIn is injected. */
export const calibrate = (state, reading, prev, agents, busyIn) => notBuilt("calibrate");
/** Parallel agent slots: ({ used, resetsInMin, cost, cap, mode, others }) => N. */
export const fanoutSlots = (args) => notBuilt("fanoutSlots");
/** The shape-checked costs.json content, or an empty one. */
export const parseCosts = (raw) => notBuilt("parseCosts");
/** Handler, under refresh.lock: join the log, update costs.json. */
export const onRefresh = async (ctx) => notBuilt("costs.onRefresh");
/** Handler: { extra: { slotsFor }, said }. */
export const onHook = (ctx) => notBuilt("costs.onHook");
/** Handler for agent-hook: append the "kind" line from the description's role tag. */
export const onAgentCall = (ctx) => notBuilt("costs.onAgentCall");
/** Handler for agent-stop (transcripts=on only): append one "cost" line. Returns { out, code }. */
export const agentStop = async (ctx) => notBuilt("costs.agentStop");
/** The `cost` command: a table per kind. Returns { out, code }. */
export const costCommand = (ctx) => notBuilt("costs.costCommand");
/** Lines for `show`. */
export const showLines = (ctx) => notBuilt("costs.showLines");
