// model-budget: pause near the 5h limit and resume after the reset (items 3 and 4).
// W0.1 stub: the contract only. W1.6 builds it.

const notBuilt = (name) => {
  throw new Error(`${name}: not built`);
};

/** The next pause.json content from the last one, the new reading and the config (two-reading rule). */
export const pauseWindows = (prevPause, reading, cfg) => notBuilt("pauseWindows");
/** { flagged, used, wake, answer, active } for the current 5h window. */
export const pauseState = (pause, limits, cfg, nowMs) => notBuilt("pauseState");
/** The gate's answer for one tool call: null (allow) or { reason, grace }. */
export const gateDecision = (state, grace, input, nowMs) => notBuilt("gateDecision");
/** "HH:MM", local time: the reset plus 4 minutes, never on :00 or :30. */
export const wakeTime = (resetMs, tz) => notBuilt("wakeTime");
/** The shape-checked pause.json content, or an empty one. */
export const parsePause = (raw) => notBuilt("parsePause");
/** The shape-checked grace.json content, or an empty one. */
export const parseGrace = (raw) => notBuilt("parseGrace");
/** Handler, under refresh.lock: update pause.json. */
export const onRefresh = async (ctx) => notBuilt("pause.onRefresh");
/** Handler: { extra: { pause }, said }. */
export const onHook = (ctx) => notBuilt("pause.onHook");
/** Handler for agent-start: { out, code }, out the hook JSON or "". */
export const agentStart = (ctx) => notBuilt("pause.agentStart");
/** `pause on` and `pause off`: { out, code }. */
export const pauseCommand = (ctx) => notBuilt("pause.pauseCommand");
/** Lines for `show`. */
export const showLines = (ctx) => notBuilt("pause.showLines");
