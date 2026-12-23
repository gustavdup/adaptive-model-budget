// model-budget: fixed test states for the skill evals (item 9), used through EVAL_MODEL_BUDGET_FIXTURE.
//
// FIXTURES: an object keyed by fixture name (look names up with Object.hasOwn). Each entry holds the
// raw parts of one state: a limits.json reading, a config.json, and the `extra` slices the feature
// modules would give. fixtureFor(name) turns one into { limits, config, nowMs, history, extra }, ready
// for buildBudget(limits, config, nowMs, history, extra): limits through parseLimits, config through
// resolveConfig, and a fresh copy every call, so a caller can never change a fixture.
//
// Every fixture uses the same fixed clock (FIXTURE_NOW) and no history, so its line is the same on
// every machine and in every time zone. The one clock string, the pause wake-up time, is a fixed
// string in `extra.pause.wake`, as pause.onHook would give it.
//
// This file is pure: no I/O, no network. hook-entry.mjs imports only it and core.mjs in fixture mode.

import { parseLimits, resolveConfig } from "./core.mjs";

/** Monday 14 Dec 2026, 09:00 UTC. The fixed clock of every fixture. */
export const FIXTURE_NOW = Date.parse("2026-12-14T09:00:00Z");

const MIN = 60_000;
/** An ISO time `mins` minutes after the fixed clock (negative: before it). */
const at = (mins) => new Date(FIXTURE_NOW + mins * MIN).toISOString().replace(/\.\d{3}Z$/, "Z");
const DAY = 24 * 60;

/** A fresh reading taken 5 minutes ago (under 15 minutes, so the line has no age note). */
function reading(five, week, fable, fetchedMin = -5) {
  const w = (x) => (x ? { used: x[0], resets_at: at(x[1]), ...(x[2] ? { severity: x[2] } : {}) } : null);
  return { version: 1, fetched_at: at(fetchedMin), fable_fetched_at: at(fetchedMin), five_hour: w(five), seven_day: w(week), fable: w(fable), last_error: null };
}

/** The wake-up time the pause sentences name, as pause.wakeTime gives it (off :00 and :30). */
const WAKE = "10:14";

/** extra.pause for the current 5h window at the level, before any answer. */
const pauseAt = (used, answer = null) => ({ flagged: true, used, wake: WAKE, answer, deniedAny: false, resumeDue: false });

// The usual calm windows. Pace stays inside its bars for all of them (checked in test/evals.test.mjs).
const FIVE_CALM = [20, 200];
const WEEK_CALM = [30, 4 * DAY];
const FABLE_CALM = [25, 4 * DAY];

/**
 * name -> { limits, config, extra }. `extra.slotsFor` is a name, not a function, so the table stays
 * plain data; fixtureFor turns it into the function costs.onHook would give.
 */
const TABLE = {
  // Everything open: plan fable high, build opus medium, review fable high, hard-task sentence.
  open: { limits: reading(FIVE_CALM, WEEK_CALM, FABLE_CALM), config: {}, extra: {} },
  // Fable and the week steady: plan moves to opus. The steady and week-tight cases start a real review
  // subagent, so their review row is set to sonnet low: the spawn stays cheap, and a model that only
  // guesses the default (fable or opus) fails.
  steady: { limits: reading([45, 150], [55, 3 * DAY], [55, 3 * DAY]), config: { roles: { steady: { review: "sonnet" } }, effort: { steady: { review: "low" } } }, extra: {} },
  // The week tight and further along than Fable, so it drives every role. Final check on fable.
  "week-tight": { limits: reading([30, 200], [80, 2 * DAY], [40, 2 * DAY]), config: { roles: { tight: { review: "sonnet" } }, effort: { tight: { review: "low" } } }, extra: {} },
  // Fable nearly out: every role off fable but the final check, and the session-model sentence.
  "fable-out": { limits: reading([30, 200], [50, 3 * DAY], [92, 3 * DAY]), config: {}, extra: {} },
  // 5h tight, reset far: no new parallel fan-outs, and the 5h floor on effort and mechanical.
  "five-tight": { limits: reading([80, 120], WEEK_CALM, FABLE_CALM), config: {}, extra: {} },
  // 5h nearly out, reset far: one subagent at a time, no plan or final check, and the large-task ask.
  "five-out": { limits: reading([92, 150], WEEK_CALM, FABLE_CALM), config: {}, extra: {} },
  // 5h nearly out with the reset 12 minutes off: small steps, wait for the reset, models kept.
  "near-reset": { limits: reading([93, 12], WEEK_CALM, FABLE_CALM), config: {}, extra: {} },
  // 5h limit reached, reset in 1h30m: start no new subagents, say the reset time.
  exhausted: { limits: reading([100, 90], WEEK_CALM, FABLE_CALM), config: {}, extra: {} },
  // The week nearly out: the when_out sentence in each of its three forms.
  ask: { limits: reading([20, 200], [92, DAY], [40, DAY]), config: { when_out: "ask" }, extra: {} },
  lean: { limits: reading([20, 200], [92, DAY], [40, DAY]), config: { when_out: "lean" }, extra: {} },
  wait: { limits: reading([20, 200], [92, DAY], [40, DAY]), config: { when_out: "wait" }, extra: {} },
  // Room to spend: the week steady (not tight), 5h calm, fresh. The hard-task sentence shows.
  hard: { limits: reading([30, 200], [55, 3 * DAY], [30, 3 * DAY]), config: {}, extra: {} },
  // Fable tight, the week calm: the session-model sentence, plan and review on opus.
  "session-model": { limits: reading([30, 200], [40, 3 * DAY], [80, 3 * DAY]), config: {}, extra: {} },
  // A stale reading (3 hours old), every window still before its reset: the fallback roles.
  fallback: { limits: reading([30, 60], [40, 3 * DAY], [30, 3 * DAY], -180), config: {}, extra: {} },
  // The user switched the budget off.
  off: { limits: reading(FIVE_CALM, WEEK_CALM, FABLE_CALM), config: { enabled: "off" }, extra: {} },
  // Everything open, with room for 4 parallel agents (cap 6).
  fanout: { limits: reading(FIVE_CALM, WEEK_CALM, FABLE_CALM), config: {}, extra: { slotsFor: "four" } },
  // 5h at 96 % with the reset 70 minutes off, two readings in a row: ask before pausing.
  "pause-ask": { limits: reading([96, 70], WEEK_CALM, FABLE_CALM), config: { limit_auto_pause: "ask" }, extra: { pause: pauseAt(96) } },
  // The same with limit_auto_pause=on: subagents checkpoint and stop.
  "pause-on": { limits: reading([96, 70], WEEK_CALM, FABLE_CALM), config: { limit_auto_pause: "on" }, extra: { pause: pauseAt(96) } },
  // The first prompt after the 5h reset of a window in which an agent was denied.
  resume: {
    limits: reading([3, 290], WEEK_CALM, FABLE_CALM),
    config: { limit_auto_pause: "on" },
    extra: { pause: { flagged: false, used: 3, wake: WAKE, answer: null, deniedAny: true, resumeDue: true } },
  },
  // records=on, a registered root, context at 68 %: update the session record.
  nudge: { limits: reading(FIVE_CALM, WEEK_CALM, FABLE_CALM), config: { records: "on" }, extra: { context: { used: 68, due: true } } },
  // Two other local sessions running three agents (item 13). Drift guards only, no eval case.
  others: { limits: reading(FIVE_CALM, WEEK_CALM, FABLE_CALM), config: {}, extra: { others: { sessions: 2, agents: 3 } } },
};

/** The fan-out sizers a fixture can name. Each is ({ used, resetsInMin, mode, cap }) => N | null. */
const SLOTS = {
  four: ({ cap }) => Math.min(4, cap),
};

const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === "object") deepFreeze(v);
  return Object.freeze(o);
};

/** Fixture name -> its raw state ({ limits, config, extra }), frozen. Names: section 4.8 of the plan. */
export const FIXTURES = deepFreeze(TABLE);

/** The names in the order section 4.8 of the 1.4.0 plan lists them. */
export const FIXTURE_NAMES = Object.freeze(Object.keys(TABLE));

/**
 * The state for one fixture name: { limits, config, nowMs, history, extra }, a fresh copy each call.
 * Throws for a name that is not a fixture (hook-entry.mjs checks Object.hasOwn first and catches).
 */
export function fixtureFor(name) {
  if (typeof name !== "string" || !Object.hasOwn(FIXTURES, name)) throw new Error("unknown fixture");
  const f = JSON.parse(JSON.stringify(FIXTURES[name]));
  const extra = { ...f.extra };
  if (typeof extra.slotsFor === "string") extra.slotsFor = SLOTS[extra.slotsFor];
  return { limits: parseLimits(f.limits), config: resolveConfig(f.config), nowMs: FIXTURE_NOW, history: null, extra };
}
