// model-budget: pure rules. No I/O, no network.
// Turns a limits reading (limits.json) and the user's config (config.json) into a mode per window,
// a model per role and the one-line Budget summary. Everything here is a plain function so it can be
// tested without touching the disk.

import { BLOCK_MS, dayCheck, maxBlockUse, patternPace, patternShares } from "./history.mjs";

/** Matches .claude-plugin/plugin.json. The job's copy of the scripts is refreshed when this is newer. */
export const VERSION = "1.4.0";

export const MODES = ["open", "steady", "tight", "out", "exhausted"];
export const MODELS = ["fable", "opus", "sonnet", "haiku"];
/** plan, build, review and final_check follow the Fable mode (or the weekly mode once that is tight or worse); mechanical follows the weekly mode. */
export const ROLES = ["plan", "build", "review", "final_check", "mechanical"];
export const FABLE_ROLES = ["plan", "build", "review", "final_check"];
export const WEEKLY_ROLES = ["mechanical"];
const ROLE_LABEL = { plan: "plan", build: "build", review: "review", final_check: "final check", mechanical: "mechanical" };

export const DEFAULT_THRESHOLDS = Object.freeze({ steady: 50, tight: 75, out: 90 });
/** When the main agent hands planning and review to subagents. */
export const DELEGATE = ["bigger", "always", "spawn_only"];
export const DEFAULT_DELEGATE = "bigger";
export const DEFAULT_ROLES = Object.freeze({
  open: { plan: "fable", build: "opus", review: "fable", final_check: "none", mechanical: "sonnet" },
  steady: { plan: "opus", build: "opus", review: "fable", final_check: "none", mechanical: "sonnet" },
  tight: { plan: "opus", build: "opus", review: "opus", final_check: "fable", mechanical: "sonnet" },
  out: { plan: "opus", build: "opus", review: "opus", final_check: "fable", mechanical: "haiku" },
  exhausted: { plan: "opus", build: "opus", review: "opus", final_check: "none", mechanical: "haiku" },
});

/** Subagent effort levels, lowest first. */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
/** The effort for each role's subagents in each mode. effortFor picks the row for each role. */
export const DEFAULT_EFFORT = Object.freeze({
  open: { plan: "high", build: "medium", review: "high", final_check: "medium", mechanical: "low" },
  steady: { plan: "high", build: "medium", review: "high", final_check: "medium", mechanical: "low" },
  tight: { plan: "medium", build: "medium", review: "medium", final_check: "medium", mechanical: "low" },
  out: { plan: "medium", build: "low", review: "medium", final_check: "low", mechanical: "low" },
  exhausted: { plan: "low", build: "low", review: "low", final_check: "low", mechanical: "low" },
});

/** Pace: how fast a window is being used, as the % it would reach at its reset at this rate. */
export const PACE = ["on", "off"];
export const DEFAULT_PACE = "on";
/** Window lengths in minutes, to tell how much of a window has gone. */
export const WINDOW_MIN = Object.freeze({ five_hour: 300, seven_day: 7 * 24 * 60, fable: 7 * 24 * 60 });
/** Pace only counts once this share of the window has gone: early on, one busy hour looks like a flood. */
export const PACE_MIN_ELAPSED = 0.1;
/**
 * On pace for this % or more at the reset: one mode tighter. Higher for the weekly windows, because a
 * straight line through the week ignores quiet evenings and weekends.
 */
export const PACE_TIGHTER = Object.freeze({ five_hour: 110, seven_day: 130, fable: 130 });
/** With the user's own pattern, quiet times are already counted, so the weekly bar is the same as 5h. */
export const PACE_TIGHTER_PATTERN = 110;
/** The optional transcript scan, to learn the usage pattern from day one. Off unless the user turns it on. */
export const TRANSCRIPTS = ["off", "on"];
export const DEFAULT_TRANSCRIPTS = "off";
/** On pace for under this %, with at least PACE_LOOSER_ELAPSED of the window gone: one mode looser. */
export const PACE_LOOSER = 70;
export const PACE_LOOSER_ELAPSED = 0.5;
/**
 * Once pace has moved a window tighter, it stays tighter until pace drops this many points under
 * the bar, so the mode does not flip back and forth on every reading.
 */
export const PACE_HOLD = 10;
/**
 * "Enough left": when the most a window is likely to gain before its reset leaves it under 100 %, the
 * window is open, whatever its % used. Saving then would only waste what is left. Two bounds:
 * - blocks (weekly window only): the user's biggest 4-hour block on record, with BLOCK_MARGIN on top,
 *   for every block still to come. With 2 good weeks of history it is used on its own.
 * - rate: BURST times the average rate so far, once SPARE_MIN_ELAPSED of the window has gone. The
 *   average counts idle nights too and work comes in bursts, so the factor is large and the bound
 *   only fits in the last hour or two. Without 2 good weeks, the larger of the two bounds counts.
 * A window becomes spare with SPARE_MARGIN points to spare, and stays so while any are left, so one
 * point never flips the mode back and forth. It is a likely bound, not a proof: a user who works far
 * harder than ever before can still reach the limit, shortly before it resets.
 */
export const BURST = 12;
export const BLOCK_MARGIN = 1.5;
export const SPARE_MIN_ELAPSED = 0.5;
export const SPARE_MARGIN = 3;
/**
 * A 5h reset this near is worth waiting for: reaching the limit then costs minutes, not hours. Further
 * off, a tight 5h window makes the effort and the mechanical model lean (its mode is a floor for them).
 */
export const NEAR_RESET_MIN = 20;
/** What to do with a large task while the 5h or weekly limit is nearly out. */
export const WHEN_OUT = ["ask", "lean", "wait"];
export const DEFAULT_WHEN_OUT = "ask";
/** The whole model budget on or off. Off: the line says so, and nothing is checked unless forced. */
export const ENABLED = ["on", "off"];
export const DEFAULT_ENABLED = "on";
/** The line while the user has switched the model budget off. */
export const OFF_LINE = "Budget: off. The user switched the model budget off: pick models and effort as you normally would, and do not run the budget script.";
/** Parallel agents at most, on this machine: agents in other local sessions count against it (item 13). */
export const FANOUT_MIN = 1;
export const FANOUT_MAX = 12;
export const DEFAULT_FANOUT = 6;
/** Pause subagents near the 5h limit: ask the user, on (no question), or off (never). */
export const LIMIT_AUTO_PAUSE = ["ask", "on", "off"];
export const DEFAULT_LIMIT_AUTO_PAUSE = "ask";
/** The 5h % where pausing starts. The effective level is the higher of this and thresholds.out (pauseLevel). */
export const PAUSE_AT_MIN = 80;
export const PAUSE_AT_MAX = 99;
export const DEFAULT_LIMIT_AUTO_PAUSE_AT = 95;
/** Session records and compaction help. Off unless the user turns it on. */
export const RECORDS = ["off", "on"];
export const DEFAULT_RECORDS = "off";
/** A drop of more than this many points within a window is held for one reading: it may be an odd answer. */
export const DROP_POINTS = 2;
export const WINDOW_KEYS = ["five_hour", "seven_day", "fable"];
/** Two reset times within this of each other are the same window: answers can differ slightly. */
const SAME_RESET_MS = 3_600_000;
/** True when two reset times are the same window. */
export const sameReset = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= SAME_RESET_MS;

/** A reading older than this is refreshed (by the hook in the background, or by the skill). */
export const REFRESH_AFTER_MS = 15 * 60_000;
/** After a failed check, wait this long before the hook tries again. */
export const RETRY_AFTER_MS = 5 * 60_000;
/** A reading older than this is not trusted: the line says so and the fallback roles apply. */
export const STALE_AFTER_MS = 45 * 60_000;
export const MAX_FILE_BYTES = 16 * 1024;
const MAX_LINE = 600;

const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isIso = (v) => typeof v === "string" && v.length <= 64 && !Number.isNaN(Date.parse(v));
const SEVERITIES = ["normal", "warning", "critical"];

// ---------- config ----------

/**
 * The effective config: defaults with every valid value from `raw` on top. Anything invalid is
 * replaced by its default and listed in `problems`, so a typo never breaks the budget.
 */
export function resolveConfig(raw) {
  const problems = [];
  const src = raw == null ? {} : raw;
  if (!isObj(src)) {
    problems.push("config.json is not a JSON object");
    return { thresholds: { ...DEFAULT_THRESHOLDS }, roles: cloneRoles(DEFAULT_ROLES), effort: cloneRoles(DEFAULT_EFFORT), delegate: DEFAULT_DELEGATE, pace: DEFAULT_PACE, transcripts: DEFAULT_TRANSCRIPTS, when_out: DEFAULT_WHEN_OUT, enabled: DEFAULT_ENABLED, fanout: DEFAULT_FANOUT, limit_auto_pause: DEFAULT_LIMIT_AUTO_PAUSE, limit_auto_pause_at: DEFAULT_LIMIT_AUTO_PAUSE_AT, records: DEFAULT_RECORDS, problems };
  }

  const thresholds = { ...DEFAULT_THRESHOLDS };
  if (src.thresholds !== undefined) {
    if (!isObj(src.thresholds)) problems.push("thresholds is not an object");
    else {
      for (const [k, v] of Object.entries(src.thresholds)) {
        if (!Object.hasOwn(DEFAULT_THRESHOLDS, k)) problems.push(`thresholds.${k} is not a threshold (use steady, tight, out)`);
        else if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 99) problems.push(`thresholds.${k} must be a whole number from 1 to 99`);
        else thresholds[k] = v;
      }
      if (!(thresholds.steady < thresholds.tight && thresholds.tight < thresholds.out)) {
        problems.push("thresholds must rise: steady < tight < out (defaults used)");
        Object.assign(thresholds, DEFAULT_THRESHOLDS);
      }
    }
  }

  const roles = cloneRoles(DEFAULT_ROLES);
  if (src.roles !== undefined) {
    if (!isObj(src.roles)) problems.push("roles is not an object");
    else {
      for (const [mode, row] of Object.entries(src.roles)) {
        if (!MODES.includes(mode)) { problems.push(`roles.${mode} is not a mode (use ${MODES.join(", ")})`); continue; }
        if (!isObj(row)) { problems.push(`roles.${mode} is not an object`); continue; }
        for (const [role, model] of Object.entries(row)) {
          if (!ROLES.includes(role)) problems.push(`roles.${mode}.${role} is not a role (use ${ROLES.join(", ")})`);
          else if (!validModel(role, model)) problems.push(`roles.${mode}.${role} must be ${allowedModels(role).join(", ")}`);
          else roles[mode][role] = model;
        }
      }
    }
  }
  const effort = cloneRoles(DEFAULT_EFFORT);
  if (src.effort !== undefined) {
    if (!isObj(src.effort)) problems.push("effort is not an object");
    else {
      for (const [mode, row] of Object.entries(src.effort)) {
        if (!MODES.includes(mode)) { problems.push(`effort.${mode} is not a mode (use ${MODES.join(", ")})`); continue; }
        if (!isObj(row)) { problems.push(`effort.${mode} is not an object`); continue; }
        for (const [role, level] of Object.entries(row)) {
          if (!ROLES.includes(role)) problems.push(`effort.${mode}.${role} is not a role (use ${ROLES.join(", ")})`);
          else if (!EFFORTS.includes(level)) problems.push(`effort.${mode}.${role} must be ${EFFORTS.join(", ")}`);
          else effort[mode][role] = level;
        }
      }
    }
  }
  let delegate = DEFAULT_DELEGATE;
  if (src.delegate !== undefined) {
    if (DELEGATE.includes(src.delegate)) delegate = src.delegate;
    else problems.push(`delegate must be ${DELEGATE.join(", ")}`);
  }
  let pace = DEFAULT_PACE;
  if (src.pace !== undefined) {
    if (PACE.includes(src.pace)) pace = src.pace;
    else problems.push(`pace must be ${PACE.join(" or ")}`);
  }
  let transcripts = DEFAULT_TRANSCRIPTS;
  if (src.transcripts !== undefined) {
    if (TRANSCRIPTS.includes(src.transcripts)) transcripts = src.transcripts;
    else problems.push(`transcripts must be ${TRANSCRIPTS.join(" or ")}`);
  }
  let when_out = DEFAULT_WHEN_OUT;
  if (src.when_out !== undefined) {
    if (WHEN_OUT.includes(src.when_out)) when_out = src.when_out;
    else problems.push(`when_out must be ${WHEN_OUT.join(", ")}`);
  }
  let enabled = DEFAULT_ENABLED;
  if (src.enabled !== undefined) {
    if (ENABLED.includes(src.enabled)) enabled = src.enabled;
    else problems.push(`enabled must be ${ENABLED.join(" or ")}`);
  }
  let fanout = DEFAULT_FANOUT;
  if (src.fanout !== undefined) {
    if (wholeIn(src.fanout, FANOUT_MIN, FANOUT_MAX)) fanout = src.fanout;
    else problems.push(`fanout must be a whole number from ${FANOUT_MIN} to ${FANOUT_MAX}`);
  }
  let limit_auto_pause = DEFAULT_LIMIT_AUTO_PAUSE;
  if (src.limit_auto_pause !== undefined) {
    if (LIMIT_AUTO_PAUSE.includes(src.limit_auto_pause)) limit_auto_pause = src.limit_auto_pause;
    else problems.push(`limit_auto_pause must be ${LIMIT_AUTO_PAUSE.join(", ")}`);
  }
  let limit_auto_pause_at = DEFAULT_LIMIT_AUTO_PAUSE_AT;
  if (src.limit_auto_pause_at !== undefined) {
    if (wholeIn(src.limit_auto_pause_at, PAUSE_AT_MIN, PAUSE_AT_MAX)) limit_auto_pause_at = src.limit_auto_pause_at;
    else problems.push(`limit_auto_pause_at must be a whole number from ${PAUSE_AT_MIN} to ${PAUSE_AT_MAX}`);
  }
  let records = DEFAULT_RECORDS;
  if (src.records !== undefined) {
    if (RECORDS.includes(src.records)) records = src.records;
    else problems.push(`records must be ${RECORDS.join(" or ")}`);
  }
  // Keys starting with "_" are notes (like "_help") and are ignored.
  for (const k of Object.keys(src)) if (!k.startsWith("_") && !SETTINGS.includes(k)) problems.push(`${k} is not a setting (use ${SETTINGS.join(", ")})`);
  return { thresholds, roles, effort, delegate, pace, transcripts, when_out, enabled, fanout, limit_auto_pause, limit_auto_pause_at, records, problems };
}

const wholeIn = (v, lo, hi) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

/** Every top-level setting. A new one goes here, in resolveConfig, fullConfig and applySettings (budget.mjs). */
export const SETTINGS = ["enabled", "thresholds", "roles", "effort", "delegate", "pace", "transcripts", "when_out", "fanout", "limit_auto_pause", "limit_auto_pause_at", "records"];

/** The 5h % where pausing starts: the higher of limit_auto_pause_at and thresholds.out. */
export const pauseLevel = (cfg) => Math.max(cfg?.limit_auto_pause_at ?? DEFAULT_LIMIT_AUTO_PAUSE_AT, cfg?.thresholds?.out ?? DEFAULT_THRESHOLDS.out);

export const CONFIG_HELP = [
  "Your own model-budget settings. Edit this file by hand, run /model-budget:budget-setup, or ask Claude to change them.",
  "enabled: on or off. Off switches the whole model budget off: the line says so, Claude picks models as it normally would, and no usage checks run unless you force one (refresh --force).",
  "thresholds: percent used where each mode starts. Whole numbers from 1 to 99, steady < tight < out. Exhausted is always 100.",
  "roles: the model for each role in each mode. The Fable limit's mode picks plan, build, review and final_check, unless the weekly limit is tight or worse and further along: then the weekly mode picks them. The weekly mode always picks mechanical.",
  "Models: fable, opus, sonnet, haiku. final_check can also be none.",
  "effort: the effort for each role's subagents in each mode. A role on Fable uses the mode that picked its model; a role on any other model uses the weekly mode, because that is the limit it counts against. Levels: low, medium, high, xhigh, max.",
  "delegate: when plan and review go to subagents. bigger (a review subagent for medium tasks; for large ones, planning on the plan model too), always (both for every task that changes code), or spawn_only.",
  "pace: on or off. On: a window used fast for the time gone moves one mode tighter (at most to tight), and one used slowly near its reset moves one mode looser. A weekly or Fable window with more left than you are likely to use before its reset counts as open. Off: the % used alone picks the mode.",
  "The 5h limit: tight or worse with its reset more than 20 minutes off, its mode is a floor for the effort rows and the mechanical model. It never changes the plan, build or review models.",
  "when_out: what to do with a large task while the 5h or weekly limit is nearly out. ask (ask you once: go on lean, or wait for the reset), lean (go on lean without asking), or wait (do not start it, and say when the limit resets).",
  "transcripts: off or on. On: once a day, learn your usual weekly rhythm from Claude Code's local transcripts, so pace follows it from day one; also measure what each finished agent cost and how fast other sessions spend. Only times, model ids and token counts are read, never text. Off: the rhythm is learnt from the readings over 2 to 3 weeks, and the agent cost files are deleted.",
  "fanout: the most subagents to run at once on this machine, a whole number from 1 to 12. Agents running in your other Claude Code sessions here count against it.",
  "limit_auto_pause: ask, on or off. Near the 5h limit, ask (ask you once whether to pause the subagents until the reset), on (pause them without asking), or off (never pause).",
  "limit_auto_pause_at: the 5h % where pausing starts, a whole number from 80 to 99. The out threshold counts if it is higher.",
  "records: off or on. On: session records and compaction help for projects you register with records init.",
  "A bad value falls back to its default and the Budget line says so. Delete this file to go back to all the defaults.",
];

/** The whole effective config, every value written out, for config.json. */
export function fullConfig(cfg) {
  const table = (src) => {
    const out = {};
    for (const m of MODES) {
      out[m] = {};
      for (const r of ROLES) out[m][r] = src[m][r];
    }
    return out;
  };
  return {
    _help: CONFIG_HELP,
    enabled: cfg.enabled ?? DEFAULT_ENABLED,
    thresholds: { ...cfg.thresholds },
    delegate: cfg.delegate,
    pace: cfg.pace,
    transcripts: cfg.transcripts ?? DEFAULT_TRANSCRIPTS,
    when_out: cfg.when_out ?? DEFAULT_WHEN_OUT,
    fanout: cfg.fanout ?? DEFAULT_FANOUT,
    limit_auto_pause: cfg.limit_auto_pause ?? DEFAULT_LIMIT_AUTO_PAUSE,
    limit_auto_pause_at: cfg.limit_auto_pause_at ?? DEFAULT_LIMIT_AUTO_PAUSE_AT,
    records: cfg.records ?? DEFAULT_RECORDS,
    roles: table(cfg.roles),
    effort: table(cfg.effort),
  };
}

export const allowedModels = (role) => (role === "final_check" ? [...MODELS, "none"] : MODELS);
export const validModel = (role, v) => typeof v === "string" && allowedModels(role).includes(v);

function cloneRoles(r) {
  const out = {};
  for (const m of MODES) out[m] = { ...r[m] };
  return out;
}

// ---------- limits.json ----------

function windowOf(used, resetsAt, severity) {
  if (typeof used !== "number" || !Number.isFinite(used) || used < 0 || used > 1000 || !isIso(resetsAt)) return null;
  const w = { used, resets_at: resetsAt };
  if (typeof severity === "string" && SEVERITIES.includes(severity)) w.severity = severity;
  return w;
}

const validWindow = (v) => (isObj(v) ? windowOf(v.used, v.resets_at, v.severity) : null);

/** Shape check for limits.json read from disk. null when it is not one. */
export function parseLimits(raw) {
  if (!isObj(raw) || raw.version !== 1) return null;
  if (raw.fetched_at !== null && !isIso(raw.fetched_at)) return null;
  let last_error = null;
  if (isObj(raw.last_error) && isIso(raw.last_error.at) && typeof raw.last_error.message === "string") {
    // `count`: failed checks in a row. Files from before 1.2.3 have none: one.
    const count = Number.isInteger(raw.last_error.count) && raw.last_error.count >= 1 ? Math.min(raw.last_error.count, 1_000_000) : 1;
    last_error = { at: raw.last_error.at, message: raw.last_error.message.slice(0, 300), count };
  }
  const fable_fetched_at = isIso(raw.fable_fetched_at) ? raw.fable_fetched_at : raw.fetched_at;
  const out = { version: 1, fetched_at: raw.fetched_at, fable_fetched_at, five_hour: validWindow(raw.five_hour), seven_day: validWindow(raw.seven_day), fable: validWindow(raw.fable), last_error };
  // held: a dropped % waiting for the next reading to confirm it. paced: windows pace moved tighter.
  // spare: windows with enough left until their reset.
  const held = {};
  const paced = {};
  const spare = {};
  for (const k of WINDOW_KEYS) {
    const h = isObj(raw.held) ? raw.held[k] : undefined;
    if (typeof h === "number" && Number.isFinite(h) && h >= 0 && h <= 1000) held[k] = h;
    const p = isObj(raw.paced) ? raw.paced[k] : undefined;
    if (isIso(p)) paced[k] = p;
    const s = isObj(raw.spare) ? raw.spare[k] : undefined;
    if (isIso(s)) spare[k] = s;
  }
  if (Object.keys(held).length) out.held = held;
  if (Object.keys(paced).length) out.paced = paced;
  if (Object.keys(spare).length) out.spare = spare;
  return out;
}

/**
 * Hold a drop of more than DROP_POINTS within a window that has not reset: one odd answer must not
 * loosen the models. The window keeps its last % and the new one waits in `held`. The next reading
 * settles it: nearer the held % means the drop was real (a plan change, or a limit reset early).
 */
export function holdDrops(prev, next, nowMs) {
  const out = { ...next };
  delete out.held;
  const held = {};
  for (const k of WINDOW_KEYS) {
    const p = prev?.[k];
    const n = next[k];
    // A window carried over from the last answer (Fable, at times) is not a new reading: keep its hold.
    if (n && n === p && typeof prev.held?.[k] === "number") {
      held[k] = prev.held[k];
      continue;
    }
    if (!p || !n || Date.parse(p.resets_at) <= nowMs) continue;
    // A reset time that moved is a new window, not an odd answer.
    if (!sameReset(n.resets_at, p.resets_at)) continue;
    if (p.used - n.used <= DROP_POINTS) continue;
    const h = prev.held?.[k];
    if (typeof h === "number" && Math.abs(n.used - h) < Math.abs(n.used - p.used)) continue;
    out[k] = { ...n, used: p.used };
    held[k] = n.used;
  }
  if (Object.keys(held).length) out.held = held;
  return out;
}

/** The windows that pace moved tighter in this budget, by their reset time, for limits.json. */
export function pacedWindows(budget) {
  const out = {};
  for (const k of WINDOW_KEYS) {
    const w = budget?.[k];
    if (w && MODES.indexOf(w.mode) > MODES.indexOf(w.used_mode)) out[k] = w.resets_at;
  }
  return out;
}

/** The windows that have enough left until their reset in this budget, by their reset time, for limits.json. */
export function spareWindows(budget) {
  const out = {};
  for (const k of WINDOW_KEYS) if (budget?.[k]?.spare) out[k] = budget[k].resets_at;
  return out;
}

/**
 * The three windows from Claude Code's answer to a `get_usage` control request (`response.rate_limits`).
 * `prev` supplies the Fable window when the answer lists none: Claude Code leaves `model_scoped` out
 * of cached answers. null when the answer carries no plan limits at all (API key login, no plan).
 */
export function windowsFromUsage(rateLimits, prev) {
  if (!isObj(rateLimits)) return null;
  const limits = Array.isArray(rateLimits.limits) ? rateLimits.limits.filter(isObj) : [];
  const severityOf = (pred) => limits.find(pred)?.severity;
  const plain = (key, kind) => {
    const w = rateLimits[key];
    return isObj(w) ? windowOf(w.utilization, w.resets_at, severityOf((l) => l.kind === kind)) : null;
  };
  // "Fable", or a longer name with that word in it ("Fable 5.2", "Claude Fable").
  const named = (n) => typeof n === "string" && /\bfable\b/i.test(n);
  const isFable = (l) => l.kind === "weekly_scoped" && isObj(l.scope) && isObj(l.scope.model) && named(l.scope.model.display_name);

  let fable = null;
  const scoped = Array.isArray(rateLimits.model_scoped) ? rateLimits.model_scoped.filter(isObj) : null;
  const fromScoped = scoped?.find((m) => named(m.display_name));
  if (fromScoped) fable = windowOf(fromScoped.utilization, fromScoped.resets_at, severityOf(isFable));
  if (!fable) {
    const l = limits.find(isFable);
    if (l) fable = windowOf(l.percent, l.resets_at, l.severity);
  }
  // No model_scoped at all means "not known this time", not "no Fable window": keep the last one.
  if (!fable && scoped === null) fable = prev?.fable ?? null;

  const out = { five_hour: plain("five_hour", "session"), seven_day: plain("seven_day", "weekly_all"), fable };
  return out.five_hour || out.seven_day || out.fable ? out : null;
}

const ageMs = (iso, nowMs) => (iso ? nowMs - Date.parse(iso) : Infinity);

/** "fresh" (under 45 min), "stale" (older), or "none" (never read). */
export function readingStatus(limits, nowMs) {
  if (!limits || limits.fetched_at === null) return "none";
  return ageMs(limits.fetched_at, nowMs) > STALE_AFTER_MS ? "stale" : "fresh";
}

/** True when the reading is over 15 min old and no check was tried in the last 5 min. */
export function needsRefresh(limits, nowMs) {
  if (ageMs(limits?.fetched_at, nowMs) <= REFRESH_AFTER_MS) return false;
  return ageMs(limits?.last_error?.at, nowMs) > RETRY_AFTER_MS;
}

// ---------- modes and roles ----------

/** `used` is the rounded percent shown in the line, so the line never says "90% tight". */
export function modeFor(used, severity, thresholds = DEFAULT_THRESHOLDS) {
  if (used >= 100) return "exhausted";
  if (used >= thresholds.out || severity === "critical") return "out";
  if (used >= thresholds.tight) return "tight";
  if (used >= thresholds.steady) return "steady";
  return "open";
}

/**
 * The % a window would reach at its reset at the rate used so far, or null when too little of the
 * window has gone to tell (or the reset time does not fit the window's length).
 */
export function paceFor(used, resetsInMin, windowMin) {
  if (!windowMin || resetsInMin <= 0 || resetsInMin > windowMin) return null;
  const gone = windowMin - resetsInMin; // minutes, so 10 % of 300 is exactly 30
  if (gone < PACE_MIN_ELAPSED * windowMin) return null;
  return Math.round((used * windowMin) / gone);
}

/**
 * The mode after pace, at most one step from the mode the % used gives:
 * - on pace for PACE_TIGHTER % or more: one step tighter, but never past tight;
 * - on pace for under PACE_LOOSER % with half the window gone: one step looser, but never from out or
 *   exhausted (at the out threshold, or Claude's own warning, the mode stays).
 */
export function pacedMode(mode, pace, resetsInMin, windowMin, tighterAt = PACE_TIGHTER.five_hour) {
  if (pace === null || pace === undefined) return mode;
  const i = MODES.indexOf(mode);
  // Pace never makes a window out: out comes from % used or Claude's own warning only.
  if (pace >= tighterAt && i < MODES.indexOf("tight")) return MODES[i + 1];
  // Pace is never below % used, so with the default thresholds only steady can become open.
  const gone = windowMin - resetsInMin;
  if (pace < PACE_LOOSER && gone >= PACE_LOOSER_ELAPSED * windowMin && i > 0 && i < MODES.indexOf("out")) return MODES[i - 1];
  return mode;
}

/**
 * The most points a window is likely to gain before its reset, or null when there is no telling.
 * `blocks` is the user's biggest 4-hour block on record, { points, sure } in weekly %, when the
 * history has one (see maxBlockUse). A sure record is used on its own; otherwise the larger of the
 * block bound and the rate bound counts, and the rate bound must exist.
 */
export function burnBound(used, resetsInMin, windowMin, blocks = null) {
  if (!windowMin || resetsInMin <= 0 || resetsInMin > windowMin) return null;
  const block = blocks ? blocks.points * BLOCK_MARGIN * Math.ceil(resetsInMin / (BLOCK_MS / 60_000)) : null;
  if (blocks?.sure) return block;
  const gone = windowMin - resetsInMin;
  if (gone < SPARE_MIN_ELAPSED * windowMin) return null;
  return Math.max((used / gone) * BURST * resetsInMin, block ?? 0);
}

/**
 * A window whose reset time has passed counts as 0 % until the next reading.
 * `windowMin` (the window's length) turns on pace; without it the mode comes from the % used alone.
 * Pace is worked out at `readMs`, the time of the reading, so an ageing reading keeps its pace.
 * `burnOf(used, readMins)` gives the most the window is likely to gain (see burnBound). With it, a
 * window that would stay under 100 % is open ("spare"), unless it is exhausted, Claude marks it
 * critical, or it is on pace for 100 % or more. `wasSpare`: it was spare at the last reading, so it
 * stays spare without the margin.
 */
export function budgetWindow(w, nowMs, thresholds = DEFAULT_THRESHOLDS, windowMin = null, readMs = nowMs, tighterAt = undefined, paceOf = null, wasTighter = false, burnOf = null, wasSpare = false) {
  if (!w) return null;
  if (Date.parse(w.resets_at) <= nowMs) return { used: 0, mode: "open", used_mode: "open", pace: null, resets_at: w.resets_at, resets_in_min: 0 };
  const used = Math.round(w.used);
  const mins = Math.max(0, Math.round((Date.parse(w.resets_at) - nowMs) / 60_000));
  const usedMode = modeFor(used, w.severity, thresholds);
  const readMins = Math.round((Date.parse(w.resets_at) - readMs) / 60_000);
  // paceOf (the user's own pattern) replaces the straight line when it has an answer. The bar to
  // tighten follows whichever one answered.
  const fromPattern = windowMin && paceOf ? paceOf(used) : null;
  const pace = !windowMin ? null : fromPattern ?? paceFor(used, readMins, windowMin);
  const fullBar = fromPattern !== null && fromPattern !== undefined ? PACE_TIGHTER_PATTERN : tighterAt ?? PACE_TIGHTER.five_hour;
  // Already moved tighter at the last reading: it stays so until pace is well under the bar.
  const bar = wasTighter ? fullBar - PACE_HOLD : fullBar;
  const burn = windowMin && burnOf && usedMode !== "exhausted" && w.severity !== "critical" ? burnOf(used, readMins) : null;
  const room = burn === null || burn === undefined ? null : 100 - used - burn;
  const spare = room !== null && (pace === null || pace < 100) && (wasSpare ? room > 0 : room >= SPARE_MARGIN);
  const mode = spare ? "open" : pacedMode(usedMode, pace, readMins, windowMin, bar);
  const pace_from = pace === null ? null : fromPattern !== null && fromPattern !== undefined ? "pattern" : "line";
  return { used, mode, used_mode: usedMode, pace, pace_from, spare, resets_at: w.resets_at, resets_in_min: mins };
}

/**
 * The mode that picks plan/build/review/final check: the Fable mode, or the weekly mode when that is
 * tight or worse and further along. Fable use counts against the weekly limit too, so a tight week
 * should move planning and review off Fable even when the Fable limit itself is fine.
 */
export function fableRoleMode(fableMode, weeklyMode) {
  const f = fableMode ?? "steady";
  const w = weeklyMode ?? "open";
  if (MODES.indexOf(w) < MODES.indexOf("tight")) return f;
  return MODES.indexOf(w) > MODES.indexOf(f) ? w : f;
}

/** The tighter of two modes (null counts as no mode). */
const tighterMode = (a, b) => (b && MODES.indexOf(b) > MODES.indexOf(a) ? b : a);

/**
 * The floor the 5h window puts under the effort rows and the mechanical model: its own mode (at most
 * out) while it is tight or worse and its reset is not near. null otherwise.
 */
export function leanFloor(fiveMode, resetsInMin) {
  if (!fiveMode || MODES.indexOf(fiveMode) < MODES.indexOf("tight") || resetsInMin <= NEAR_RESET_MIN) return null;
  return fiveMode === "exhausted" ? "out" : fiveMode;
}

/** fableRoleMode picks plan/build/review/final check; weekly mode picks mechanical, never looser than
 * `floor` (see leanFloor). No reading means Fable `steady` and weekly `open`: that is also the fallback. */
export function rolesFor(fableMode, weeklyMode, roles = DEFAULT_ROLES, floor = null) {
  const f = roles[fableRoleMode(fableMode, weeklyMode)];
  const w = roles[tighterMode(weeklyMode ?? "open", floor)];
  const out = {};
  for (const r of FABLE_ROLES) out[r] = f[r];
  for (const r of WEEKLY_ROLES) out[r] = w[r];
  return out;
}

/**
 * The effort per role. A role whose model is Fable uses the mode that picked that model. A role on any
 * other model uses the weekly mode: that is the limit it counts against, so a Fable limit that is
 * nearly out never lowers the effort of the Opus that stands in for it. `picked` is the models from
 * rolesFor (the default ones when left out). `floor` is the 5h floor (see leanFloor).
 */
export function effortFor(fableMode, weeklyMode, effort = DEFAULT_EFFORT, picked = null, floor = null) {
  const models = picked ?? rolesFor(fableMode, weeklyMode);
  const f = fableRoleMode(fableMode, weeklyMode);
  const w = weeklyMode ?? "open";
  const out = {};
  for (const r of ROLES) out[r] = effort[tighterMode(FABLE_ROLES.includes(r) && models[r] === "fable" ? f : w, floor)][r];
  return out;
}

// ---------- the line ----------

/** "16m", "2h05m", "3d4h". */
export function shortUntil(mins) {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  if (h < 24) return mins % 60 ? `${h}h${String(mins % 60).padStart(2, "0")}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d${h % 24}h` : `${d}d`;
}

/** "3 h 12 min", "45 min", "2 d 4 h". */
export function longUntil(mins) {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  if (h < 24) return mins % 60 ? `${h} h ${mins % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

/** `withPace` false leaves out the "on pace for N%" note: the last thing fitLine gives up. */
function windowText(label, w, withReset, withPace = true) {
  if (!w) return `${label} n/a`;
  const notes = [];
  // Say why only when the mode is not the one the % used gives, so the line stays short.
  if (w.spare && w.mode !== w.used_mode) notes.push("enough left");
  else if (withPace && w.pace !== null && w.pace !== undefined && w.mode !== w.used_mode) notes.push(`on pace for ${w.pace}%`);
  if (withReset && w.resets_in_min > 0) notes.push(`resets in ${shortUntil(w.resets_in_min)}`);
  return `${label} ${w.used}% ${w.mode}${notes.length ? ` (${notes.join(", ")})` : ""}`;
}

/**
 * "Plan fable high, build opus medium, review fable high, mechanical sonnet low." with final check
 * only when set. Without `effort` it names the models only.
 */
export function rolesText(roles, effort = null) {
  const parts = ROLES.filter((r) => roles[r] !== "none").map((r) => `${ROLE_LABEL[r]} ${roles[r]}${effort?.[r] ? ` ${effort[r]}` : ""}`);
  const s = parts.join(", ");
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;
}

/**
 * The fixed words of every sentence the line can carry. The agent-budget skill matches on them, so
 * SKILL.md quotes each fragment word for word (test/quotes.test.mjs). Change a sentence here and in
 * SKILL.md together. Each value is a list of the fragments between the variable parts.
 */
export const QUOTES = Object.freeze({
  delegateBigger: ["Medium and large tasks: review in a subagent; for large ones, plan on the plan model first"],
  delegateAlways: ["Every task: plan on the plan model, then review in a subagent"],
  hard: ["Hard tasks: plan and review one effort level up"],
  down: ["Session model: if yours is dearer than the build model"],
  fiveTight: ["No new parallel fan-outs"],
  fiveOut: ["5h nearly out: finish what is running; one subagent at a time, no plan or final check"],
  fiveOutNear: ["5h nearly out, but it resets in"],
  fiveReached: ["5h limit reached"],
  whenOutAsk: ["Before a large task, ask the user once: go on lean, or wait for the reset"],
  whenOutLean: ["For a large task, go on lean and say so in one line"],
  whenOutWait: ["Do not start a large task: tell the user when the limit resets"],
  // 1.4.0 sentences. W1.1 puts them on the line.
  fanout: ["Parallel agents: up to"],
  pauseAsk: ["5h at", "ask the user once: pause the subagents until", "or let them run?"],
  pauseOn: ["5h at", "subagents must checkpoint and stop; start none. Resume after"],
  resume: ["5h limit has reset: resume the paused agents from their progress files."],
  nudge: ["Context", "update the session record now."],
  others: ["other session", "running."],
});

/** Counts on the line stop at 99. */
const upTo99 = (n) => Math.min(99, Math.max(0, Math.round(n)));

/**
 * The 1.4.0 sentences, each with its leading space, exactly as section 4.7 of the 1.4.0 plan gives
 * them. Pure templates: W1.1 decides when each one shows.
 * - fanout(6): " Parallel agents: up to 6." (26 or 27 characters)
 * - pauseAsk(96, "14:07"): 80 characters. pauseOn(96, "14:07"): 79.
 * - resume(): 72. nudge(68): 44.
 * - others(2, 3): " 2 other sessions, 3 agents running." (34 to 38; singular forms for 1).
 */
export const SENTENCES = Object.freeze({
  fanout: (n) => ` ${QUOTES.fanout[0]} ${n}.`,
  pauseAsk: (used, wake) => ` ${QUOTES.pauseAsk[0]} ${used}%: ${QUOTES.pauseAsk[1]} ${wake}, ${QUOTES.pauseAsk[2]}`,
  pauseOn: (used, wake) => ` ${QUOTES.pauseOn[0]} ${used}%: ${QUOTES.pauseOn[1]} ${wake}.`,
  resume: () => ` ${QUOTES.resume[0]}`,
  nudge: (used) => ` ${QUOTES.nudge[0]} ${used}%: ${QUOTES.nudge[1]}`,
  others: (sessions, agents) => {
    const s = upTo99(sessions);
    const a = upTo99(agents);
    return ` ${s} other session${s === 1 ? "" : "s"}, ${a} agent${a === 1 ? "" : "s"} running.`;
  },
});

/** The 5h advice. With the reset near, waiting for it beats going lean for hours. */
function adviceText(fiveHourMode, resetsInMin) {
  const near = resetsInMin <= NEAR_RESET_MIN;
  const soon = `resets in ${shortUntil(Math.max(1, resetsInMin))}`;
  if (fiveHourMode === "tight") return near ? "" : ` ${QUOTES.fiveTight[0]}.`;
  if (fiveHourMode === "out") return near ? ` 5h nearly out, but it ${soon}: small steps and no new subagents until then.` : ` ${QUOTES.fiveOut[0]}.`;
  if (fiveHourMode === "exhausted") return near ? ` ${QUOTES.fiveReached[0]}, ${soon}: start no new subagents until then.` : ` ${QUOTES.fiveReached[0]}: start no new subagents.`;
  return "";
}

const HARD_TEXT = ` ${QUOTES.hard[0]}.`;
const DOWN_TEXT = ` ${QUOTES.down[0]}, build in a subagent too, and tell the user once to switch model.`;

function whenOutText(whenOut) {
  if (whenOut === "lean") return ` ${QUOTES.whenOutLean[0]}.`;
  if (whenOut === "wait") return ` ${QUOTES.whenOutWait[0]}.`;
  return ` ${QUOTES.whenOutAsk[0]}.`;
}

/**
 * The pause sentence for the 5h window, or null. `pause` is extra.pause from pause.onHook; `used` and
 * `mins` are the line's own 5h % and minutes to its reset, so the sentence matches the head.
 * - limit_auto_pause off, or a stored no: none (the 5h advice stays).
 * - Not flagged by the two-reading rule, under the level (pauseLevel), the reset within
 *   NEAR_RESET_MIN, or 100 % reached: none.
 * - on, or a stored yes: "on". ask with no answer yet: "ask".
 * A bad slice shows nothing: it must never break the line.
 */
function pauseFor(cfg, pause, used, mins) {
  if (cfg.limit_auto_pause === "off" || !isObj(pause) || pause.flagged !== true) return null;
  // The level counts on the line's own reading too, so the sentence never says "5h at 20%".
  if (!Number.isInteger(used) || used < pauseLevel(cfg) || used >= 100 || !(mins > NEAR_RESET_MIN)) return null;
  if (typeof pause.wake !== "string" || !/^\d{1,2}:\d{2}$/.test(pause.wake)) return null;
  if (pause.answer === "no") return null;
  if (cfg.limit_auto_pause === "on" || pause.answer === "yes") return { kind: "on", text: SENTENCES.pauseOn(used, pause.wake) };
  if (cfg.limit_auto_pause === "ask" && (pause.answer === null || pause.answer === undefined)) return { kind: "ask", text: SENTENCES.pauseAsk(used, pause.wake) };
  return null;
}

/**
 * The roles, the effort and the sentences after them, from the three modes. `five` is the 5h window's
 * { mode, mins, pausing } (mins to its reset; pausing from pauseFor), or null. Shared by the fresh
 * line and the fallback.
 * - floor: the 5h floor for the effort rows and the mechanical model.
 * - blocked: the 5h limit (reset not near) or the weekly limit is nearly out or reached. Then the
 *   when_out sentence says what to do with a large task.
 * - hard: room to spend more on a hard task (a fresh reading, week open or steady, 5h not out, no floor).
 * - down: the top model is being saved, so a session that runs on it is the big spender.
 * - care: what needs care now (the 5h advice and the when_out sentence, without the times). The agent
 *   hook gives the line again when it changes. "" when nothing does. A pause adds its state
 *   ("pause-ask" or "pause-on", never the % or the time), so a yes brings a fresh update.
 * - The pause sentence takes the place of the 5h advice, and the when_out sentence is left out while
 *   it shows: one question at a time.
 */
function rolePlan(cfg, fableMode, weeklyMode, five, blind = false) {
  const at = (m) => MODES.indexOf(m ?? "open");
  const fiveMode = five?.mode ?? null;
  const mins = five?.mins ?? 0;
  const near = mins <= NEAR_RESET_MIN;
  const floor = leanFloor(fiveMode, mins);
  const roles = rolesFor(fableMode, weeklyMode, cfg.roles, floor);
  const effort = effortFor(fableMode, weeklyMode, cfg.effort ?? DEFAULT_EFFORT, roles, floor);
  const stop = fiveMode === "exhausted";
  const fiveOut = at(fiveMode) >= at("out");
  const blocked = (fiveOut && !near) || at(weeklyMode) >= at("out");
  const pausing = five?.pausing ?? null;
  const advice = pausing ? pausing.text : adviceText(fiveMode, mins);
  // A limit that is reached leaves nothing to choose: the question is only for one that is nearly out.
  const ask = blocked && !stop && !pausing && weeklyMode !== "exhausted" ? whenOutText(cfg.when_out) : "";
  return {
    roles,
    effort,
    // With the 5-hour limit reached, no subagents at all: drop the delegate sentence.
    delegate: stop ? "" : delegateText(cfg.delegate),
    delegateShort: stop ? "" : delegateText(cfg.delegate, true),
    hard: !blind && !fiveOut && !blocked && floor === null && at(weeklyMode) < at("tight") ? HARD_TEXT : "",
    down: !stop && !(fiveOut && near) && at(fableRoleMode(fableMode, weeklyMode)) >= at("tight") ? DOWN_TEXT : "",
    advice,
    ask,
    care: advice || ask ? `${fiveMode ?? ""}/${near ? "near" : "far"}/${ask}${pausing ? `/pause-${pausing.kind}` : ""}` : "",
  };
}

/**
 * The line, from its parts. When it would pass the cap, the least needed parts go first, in
 * FIT_DROP order: the others note, the hard task note, the fan-out sentence, the session model note,
 * the day note, the text of a failed check (`note`, which sits inside `head` or `age`), the context
 * nudge. Then the delegate sentence takes its short form: it is never left out, because a line
 * without it means "no delegation" to the skill. Last, the head without its "on pace for N%" notes
 * (`bareHead`) takes the place of the head.
 * Never dropped: the roles, the 5h advice or pause sentence (it sits in p.advice), the resume
 * sentence, the when_out sentence and the tell sentence. The target leaves room for the agent hook's
 * longer first words.
 *
 * `slots` holds the 1.4.0 sentences ({ others, fanout, resume, nudge }), each "" when it does not
 * show. Returns { line, said }: said.nudge and said.resume are true only when that sentence is on
 * the final line.
 */
export const FIT_LINE = MAX_LINE - 8;
export const FIT_DROP = Object.freeze(["others", "hard", "fanout", "down", "day", "note", "nudge", "delegate", "pace"]);
function fitLine(head, day, age, p, tell, note = "", slots = {}, bareHead = head) {
  const s = { others: "", fanout: "", resume: "", nudge: "", ...slots };
  const drop = { others: s.others, hard: p.hard, fanout: s.fanout, down: p.down, day, note, nudge: s.nudge, delegate: p.delegate, pace: head };
  const cut = (t) => (note && !drop.note ? t.replace(note, "") : t);
  const build = () => `${cut(drop.pace)}${drop.day}${cut(age)} ${rolesText(p.roles, p.effort)}${drop.delegate}${drop.fanout}${drop.others}${drop.hard}${drop.down}${p.advice}${s.resume}${p.ask}${drop.nudge}${tell}`;
  for (const k of FIT_DROP) {
    if (build().length <= FIT_LINE) break;
    drop[k] = k === "delegate" ? p.delegateShort : k === "pace" ? bareHead : "";
  }
  return { line: clean(build()), said: { nudge: Boolean(drop.nudge), resume: Boolean(s.resume) } };
}

/** The delegate sentence. The short form is for a line that is full: it starts with the same words. */
function delegateText(delegate, short = false) {
  if (delegate === "always") return short ? " Every task: plan first, then review in a subagent." : ` ${QUOTES.delegateAlways[0]}.`;
  if (delegate === "spawn_only") return "";
  return short ? " Medium and large tasks: review in a subagent; large: plan first." : ` ${QUOTES.delegateBigger[0]}.`;
}

/**
 * Only the model sees the line, so news for the user is worded as one instruction to the model: settings
 * problems, checks that keep failing, or both. It is one sentence, so the 600-character cap rarely
 * reaches it, and the error itself is kept short.
 */
function tellText(problems, failing) {
  const parts = [];
  if (problems.length) parts.push(`settings have ${problems.length} problem${problems.length === 1 ? "" : "s"}, defaults used for them`);
  if (failing) parts.push("checks keep failing");
  if (!parts.length) return "";
  const s = parts.join(", and ");
  return ` ${s.charAt(0).toUpperCase()}${s.slice(1)}: tell the user once, and offer to show the model budget.`;
}
/** One failed check is only news while it is recent: after a break, an old one-off error is not repeated. */
const FAIL_NEWS_MS = 2 * RETRY_AFTER_MS;
/**
 * Failures in a row stay news this long after the last one. Each prompt retries after 5 minutes, so
 * while the user works the last failure is never older than the gap between prompts. After a long
 * break, last night's failures wait for the first retry instead.
 */
const FAIL_STREAK_NEWS_MS = 60 * 60_000;
/** The error text in the line is cut to this, so the instruction after it is never cut off. */
const FAIL_TEXT_MAX = 80;

/** Three or more failures in a row are news at any age: a user who prompts rarely must still hear of a broken check. */
const FAIL_ANY_AGE = 3;

/**
 * The failed-check note for the line, until a check works again. One failure shows while it is under
 * 10 minutes old, two in a row while the last is under an hour old, three or more at any age. Two or
 * more carry the instruction to tell the user. Over an hour old, the note says how old.
 */
function failureText(limits, nowMs) {
  const err = limits?.last_error;
  if (!err || Date.parse(err.at) < Date.parse(limits.fetched_at ?? 0)) return { note: "", failing: false };
  const count = err.count ?? 1;
  const age = Math.max(0, ageMs(err.at, nowMs));
  if (count < FAIL_ANY_AGE && age > (count >= 2 ? FAIL_STREAK_NEWS_MS : FAIL_NEWS_MS)) return { note: "", failing: false };
  const ago = age > FAIL_STREAK_NEWS_MS ? ` (newest ${longUntil(Math.round(age / 60_000))} ago)` : "";
  const what = count >= 2 ? `the last ${count} checks failed${ago}` : "last check failed";
  const msg = err.message.length > FAIL_TEXT_MAX ? `${err.message.slice(0, FAIL_TEXT_MAX - 1)}…` : err.message;
  return { note: `; ${what}: ${msg}`, failing: count >= 2 };
}

/** Strip control characters and cap the length: the line goes straight into the prompt. */
export function clean(s) {
  const t = String(s).replace(/[\u0000-\u001f\u007f]/g, " ");
  return t.length > MAX_LINE ? `${t.slice(0, MAX_LINE - 1)}…` : t;
}

export const isoSeconds = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** No sentence said: what `said` holds when the line carries neither the nudge nor the resume sentence. */
const SAID_NONE = Object.freeze({ nudge: false, resume: false });

const isCount = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * The 1.4.0 sentences for the line that do not depend on the windows, from `extra` (section 4.7 of
 * the 1.4.0 plan). Every module adds its own slice; callers pass what they have, and an absent or bad
 * slot shows nothing. The fan-out sentence (fanoutText) and the pause sentence (pauseFor) need the
 * windows, so buildBudget adds them.
 * - extra.others: { sessions, agents } | null, from sessions.onHook. Never part of `care`.
 * - extra.pause.resumeDue: true for the first prompt after a reset in which agents were denied.
 * - extra.context: { used, due } | null, from records.onHook. Only with records on.
 */
function extraSlots(cfg, extra) {
  const out = { others: "", fanout: "", resume: "", nudge: "" };
  const o = extra.others;
  if (isObj(o) && isCount(o.sessions) && o.sessions >= 1) out.others = SENTENCES.others(o.sessions, isCount(o.agents) ? o.agents : 0);
  if (isObj(extra.pause) && extra.pause.resumeDue === true) out.resume = SENTENCES.resume();
  const c = extra.context;
  // Capped at 99, so the sentence keeps its 44 characters.
  if (cfg.records === "on" && isObj(c) && c.due === true && isCount(c.used)) out.nudge = SENTENCES.nudge(Math.min(99, Math.max(0, Math.round(c.used))));
  return out;
}

/**
 * The resume sentence is left out while the 5h limit is tight or worse: the 5h advice then says no
 * new fan-outs or nothing new, and both together could pass the cap. said.resume stays false, so the
 * pause module keeps it for a later prompt.
 */
const resumeFits = (fiveMode) => MODES.indexOf(fiveMode ?? "open") < MODES.indexOf("tight");

/**
 * The fan-out sentence: only with a fresh reading, the 5h and weekly windows open or steady, no 5h
 * advice or pause sentence, and N of 2 or more. `slotsFor` comes from costs.onHook; anything but a
 * whole number from 2 (cut to the fanout setting) shows nothing, and a throw is caught.
 */
function fanoutText(cfg, slotsFor, five, week, p, fanMode = five?.mode) {
  if (typeof slotsFor !== "function" || !five || p.advice) return "";
  const calm = (w) => !w || ["open", "steady"].includes(w.mode);
  if (!["open", "steady"].includes(five.mode) || !calm(week)) return "";
  const cap = Math.min(cfg.fanout ?? DEFAULT_FANOUT, FANOUT_MAX);
  let n;
  try {
    // A window past its reset is a new, full one: size it for the whole window, not for 0 minutes.
    const resetsInMin = five.resets_in_min > 0 ? five.resets_in_min : WINDOW_MIN.five_hour;
    n = slotsFor({ used: five.used, resetsInMin, mode: fanMode, cap });
  } catch {
    return "";
  }
  if (!Number.isInteger(n) || n < 2) return "";
  const slots = Math.min(n, cap);
  return slots >= 2 ? SENTENCES.fanout(slots) : "";
}

/**
 * The whole budget: what budget.json holds and what the hook prints. `extra` carries the slices the
 * feature modules give (see extraSlots). `said` tells the hook which of the nudge and resume sentences
 * survived fitLine, so each module can record what was said.
 */
export function buildBudget(limits, config, nowMs, history = null, extra = {}) {
  const cfg = config ?? resolveConfig(null);
  // Switched off by the user: no roles, no advice, nothing to tell. The reading is not looked at.
  if (cfg.enabled === "off") {
    return { schema_version: 1, at: isoSeconds(nowMs), limits_fetched_at: limits?.fetched_at ?? null, status: "off", five_hour: null, seven_day: null, fable: null, pace_source: "off", day: null, roles: null, effort: null, alert: false, care: "", line: OFF_LINE, said: { ...SAID_NONE } };
  }
  const slots = extraSlots(cfg, extra ?? {});
  const status = readingStatus(limits, nowMs);
  const base = { schema_version: 1, at: isoSeconds(nowMs), limits_fetched_at: limits?.fetched_at ?? null, status };

  const fail = failureText(limits, nowMs);

  if (status !== "fresh") {
    // Use only grows inside a window, so a window that has not reset yet is at least as used as
    // the last reading said: the fallback is never looser than that.
    const still = (k) => {
      const w = limits?.[k];
      return w && Date.parse(w.resets_at) > nowMs ? w : null;
    };
    // Pace counts too: a window that pace had moved tighter keeps that step (pacedMode never goes past tight).
    const modeOf = (k) => {
      const w = still(k);
      if (!w) return null;
      const m = modeFor(Math.round(w.used), w.severity, cfg.thresholds);
      const paced = cfg.pace !== "off" && limits.paced?.[k] && sameReset(limits.paced[k], w.resets_at);
      return paced && MODES.indexOf(m) < MODES.indexOf("tight") ? MODES[MODES.indexOf(m) + 1] : m;
    };
    const fableMode = tighterMode("steady", modeOf("fable"));
    const weeklyMode = tighterMode("open", modeOf("seven_day"));
    const fiveMode = modeOf("five_hour");
    const fiveMins = fiveMode ? Math.round((Date.parse(still("five_hour").resets_at) - nowMs) / 60_000) : 0;
    // An approved pause holds in the gate whatever the reading's age, so the line says so too.
    const five = fiveMode ? { mode: fiveMode, mins: fiveMins, pausing: pauseFor(cfg, extra?.pause, Math.round(still("five_hour").used), fiveMins) } : null;
    // No fresh reading: never the hard-task note, which spends more.
    const p = rolePlan(cfg, fableMode, weeklyMode, five, true);
    if (!resumeFits(fiveMode)) slots.resume = "";
    const seen = [["five_hour", "5h"], ["seven_day", "week"], ["fable", "Fable"]].filter(([k]) => still(k)).map(([k, label]) => `${label} ${Math.round(still(k).used)}%`);
    const lastSeen = seen.length ? `: ${seen.join(", ")}` : "";
    const what =
      status === "stale"
        ? `reading is stale (last good reading ${longUntil(Math.max(0, Math.round(ageMs(limits.fetched_at, nowMs) / 60_000)))} ago${lastSeen}${fail.note})`
        : `no usage reading yet${fail.note}`;
    const { line, said } = fitLine(`Budget: ${what}. Fallback:`, "", "", p, tellText(cfg.problems, fail.failing), fail.note, slots);
    return { ...base, five_hour: null, seven_day: null, fable: null, pace_source: paceSource(cfg, history), day: null, roles: p.roles, effort: p.effort, alert: Boolean(p.care), care: p.care, line, said };
  }

  const paceOn = cfg.pace !== "off";
  const len = (key) => (paceOn ? WINDOW_MIN[key] : null);
  const readAt = Date.parse(limits.fetched_at);
  const fableReadAt = Date.parse(limits.fable_fetched_at ?? limits.fetched_at);
  // The user's own weekly rhythm, when there is enough history. The 5h window keeps the straight line:
  // the history is in weekly %, which says nothing about a 5-hour window.
  const pattern = paceOn && history ? patternShares(history, { transcripts: cfg.transcripts === "on" }) : null;
  const day = pattern?.source === "readings" ? dayCheck(history, readAt) : null;
  const weekly = (w, at) => {
    if (!pattern || !w) return [PACE_TIGHTER.seven_day, null];
    const resetMs = Date.parse(w.resets_at);
    return [PACE_TIGHTER.seven_day, (used) => patternPace(used, resetMs, at, WINDOW_MIN.seven_day, pattern.shares, day)];
  };
  // Enough left: the weekly window is bounded by the user's biggest block on record when there is
  // one; without it, and for Fable (the history is in weekly %), by a multiple of the rate so far.
  const blocks = paceOn && history ? maxBlockUse(history) : null;
  const burn = (key, record) => (used, readMins) => burnBound(used, readMins, WINDOW_MIN[key], record);
  const wasSpare = (k) => Boolean(limits[k] && limits.spare?.[k]) && sameReset(limits.spare[k], limits[k].resets_at);
  const was = (k) => Boolean(limits[k] && limits.paced?.[k]) && sameReset(limits.paced[k], limits[k].resets_at);
  const five_hour = budgetWindow(limits.five_hour, nowMs, cfg.thresholds, len("five_hour"), readAt, PACE_TIGHTER.five_hour, null, was("five_hour"));
  const seven_day = budgetWindow(limits.seven_day, nowMs, cfg.thresholds, len("seven_day"), readAt, ...weekly(limits.seven_day, readAt), was("seven_day"), burn("seven_day", blocks), wasSpare("seven_day"));
  // A Fable window carried over from an older answer is dropped once it is stale itself.
  const fableFresh = ageMs(limits.fable_fetched_at ?? limits.fetched_at, nowMs) <= STALE_AFTER_MS;
  const fable = fableFresh ? budgetWindow(limits.fable, nowMs, cfg.thresholds, len("fable"), fableReadAt, ...weekly(limits.fable, fableReadAt), was("fable"), burn("fable", null), wasSpare("fable")) : null;
  // A pace step between open and steady (either way) that changes nothing only adds noise: undo it.
  // 5h steady has no advice, and weekly steady only matters when its mechanical model or an effort differs from open.
  const openSteady = (w) => w && w.mode !== w.used_mode && ["open", "steady"].includes(w.mode) && ["open", "steady"].includes(w.used_mode);
  const undo = (w) => Object.assign(w, { mode: w.used_mode });
  // The fan-out size keeps a pace step to steady: the fixed slots differ between open and steady.
  const fanMode = five_hour?.mode;
  if (openSteady(five_hour)) undo(five_hour);
  // The weekly effort rows count for every role: any role on a model other than Fable uses them.
  const sameRow = (t, roles) => roles.every((r) => t.open[r] === t.steady[r]);
  if (openSteady(seven_day) && sameRow(cfg.roles, WEEKLY_ROLES) && sameRow(cfg.effort ?? DEFAULT_EFFORT, ROLES)) undo(seven_day);
  // Fable open and steady only differ when their plan, build, review or final check rows differ
  // (they are the same with "all Opus", for example).
  const sameFableRow = (t) => FABLE_ROLES.every((r) => t.open[r] === t.steady[r]);
  if (openSteady(fable) && sameFableRow(cfg.roles) && sameFableRow(cfg.effort ?? DEFAULT_EFFORT)) undo(fable);
  const pausing = five_hour ? pauseFor(cfg, extra?.pause, five_hour.used, five_hour.resets_in_min) : null;
  const p = rolePlan(cfg, fable?.mode ?? null, seven_day?.mode ?? null, five_hour ? { mode: five_hour.mode, mins: five_hour.resets_in_min, pausing } : null);
  slots.fanout = fanoutText(cfg, extra?.slotsFor, five_hour, seven_day, p, fanMode);
  if (!resumeFits(five_hour?.mode)) slots.resume = "";
  const ageMin = Math.round(ageMs(limits.fetched_at, nowMs) / 60_000);
  const age = ageMs(limits.fetched_at, nowMs) > REFRESH_AFTER_MS ? ` Reading ${ageMin} min old${fail.note}.` : "";
  const headOf = (withPace) => `Budget: ${windowText("5h", five_hour, true, withPace)} · ${windowText("week", seven_day, true, withPace)} · ${windowText("Fable", fable, false, withPace)}.`;
  const { line, said } = fitLine(headOf(true), dayText(day), age, p, tellText(cfg.problems, Boolean(age) && fail.failing), fail.note, slots, headOf(false));
  return { ...base, five_hour, seven_day, fable, pace_source: pattern ? pattern.source : paceOn ? "straight line" : "off", day, roles: p.roles, effort: p.effort, alert: Boolean(p.care), care: p.care, line, said };
}

/** Where weekly pace comes from: "readings", "transcripts", "straight line" or "off". */
export function paceSource(cfg, history) {
  if (cfg.pace === "off") return "off";
  const p = history ? patternShares(history, { transcripts: cfg.transcripts === "on" }) : null;
  return p ? p.source : "straight line";
}

/** " Heavy day: 12 points of the week used today, usually 4 by now." */
function dayText(day) {
  if (!day || day.kind === "usual") return "";
  const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  const points = (n) => `${fmt(n)} point${fmt(n) === "1" ? "" : "s"}`;
  return ` ${day.kind === "heavy" ? "Heavy" : "Quiet"} day: ${points(day.actual)} of the week used today, usually ${fmt(day.typical)} by now.`;
}
