// model-budget: other local sessions and their running agents (item 13).
// A heartbeat in sessions.json, under sessions.lock. Only hashes and times, never a path or raw id.
// W0.1 stub: the contract only. W1.16 builds it.

const notBuilt = (name) => {
  throw new Error(`${name}: not built`);
};

/** The shape-checked sessions.json content ({ v: 1, s: {...} }), or an empty one. */
export const parseSessions = (raw) => notBuilt("parseSessions");
/** Stamp this session. event: "prompt", "agent-call", "start", "stop" or "session". Never throws once built. */
export const stampSession = (dir, event, input, nowMs, opts) => notBuilt("stampSession");
/** { sessions, agents, usdPerHour, busyIn } for every active session but `selfHash` (all of them when null). */
export const othersView = (sessions, selfHash, nowMs) => notBuilt("othersView");
/** How many sessions were active between fromMs and toMs. */
export const busyIn = (sessions, fromMs, toMs) => notBuilt("busyIn");
/** US dollars per hour per session hash, from the tails of recent transcripts (transcripts=on only). */
export const spendRates = async (projectsDir, nowMs, parse, usdOf) => notBuilt("spendRates");
/** Rows for doctor: active sessions with their agents and ages. Never a path. */
export const doctorRows = (sessions, nowMs) => notBuilt("doctorRows");
/** Handler, under refresh.lock: merge spend rates into sessions.json. */
export const onRefresh = async (ctx) => notBuilt("sessions.onRefresh");
/** Handler: { extra: { others }, said }. */
export const onHook = (ctx) => notBuilt("sessions.onHook");
