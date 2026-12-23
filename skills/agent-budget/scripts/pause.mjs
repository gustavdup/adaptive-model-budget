// model-budget: pause near the 5h limit and resume after the reset (items 3 and 4).
//
// pause.json holds the pause flag and the user's answer for one 5h window. Only `refresh` (onRefresh)
// and `pause on` / `pause off` write it, all under refresh.lock. The gate never writes it.
// grace.json holds what the gate did: the agents it denied (with their grace calls), the PAUSE files it
// wrote and the project roots they are in. The gate, the hook and `pause off` write it. The gate's
// read-merge-write and its refresh stamp run under grace.lock (wait 1 s, stale at 2 s, the sessions.lock
// code; on Windows a busy code waits to the deadline). When the lock cannot be had it writes anyway: a
// lost entry then gives that agent its grace calls again.
//
// The gate's slow path lives here (gateRun), so tests can drive it. gate.mjs is a thin entry.
import { closeSync, mkdirSync, openSync, readSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { NEAR_RESET_MIN, VERSION, pauseLevel, parseLimits, resolveConfig, sameReset } from "./core.mjs";
import { releaseLock as releaseWaitLock, takeLock as takeWaitLock } from "./sessions.mjs";
/** How long the gate waits for grace.lock before it writes without it. */
const GRACE_LOCK_WAIT_MS = 1_000;
import { lockHeld, projectRoot, projectSlug, progressDir, readJson, releaseLock, renameRetry, shortHash, stampSeen, takeLock, writeAtomic } from "./files.mjs";

/**
 * How a paused subagent hears of the pause. Live test T1 passed: the deny reason reaches the agent,
 * so the SubagentStart note shows only while a pause is active ("deny"). Had T1 failed and T1c passed,
 * "file" sends the note to every subagent while the 5h limit is at the level, and PAUSE is the main channel.
 */
export const PAUSE_CHANNEL = "deny";
/** Allowed calls after the first deny, and the time they must fall in, whichever ends first. */
export const GRACE_CALLS = 6;
export const GRACE_MS = 3 * 60_000;
/** A reading at the level flags the window at once when the last one was within this many points of it. */
export const NEAR_LEVEL = 10;
/**
 * The resume sentence stays due this long after the pause ended, so an overnight pause still resumes.
 * `resumed` stops repeats; the next window's first deny or `pause off` replaces the roots.
 */
export const RESUME_FOR_MS = 7 * 24 * 3_600_000;
/** A 5h reset can never be further off than this: a pause with a reset further away is not trusted. */
export const MAX_RESET_AHEAD_MS = 6 * 3_600_000;
/** The gate starts a background refresh when the reading is older than this and 5h is tight or worse. */
export const GATE_REFRESH_MS = 5 * 60_000;
/** refresh.lock: the rules are in files.mjs (stale after 60 s). `pause on|off` waits up to 10 s for it. */
const LOCK_WAIT_MS = 10_000;
/** Caps that keep grace.json (written compact) well under the 16 KB read cap. */
export const MAX_AGENTS = 60;
export const MAX_LIST = 10;
export const MAX_PATH = 1024;

export const START_NOTE = "Budget pause is on: if a tool call is denied for the budget, or a PAUSE file is in your checkpoint folder, write your checkpoint and stop.";
export const R1 = (used) => `Budget pause: the 5h limit is at ${used}%. Write "PAUSED next: <step>" to your progress file now, if your brief gave you one. If you work in your own worktree or branch, commit your work. Then stop and report. You have at most ${GRACE_CALLS} more tool calls.`;
export const R2 = (used) => `Budget pause: the 5h limit is at ${used}%. Stop now and give your short report.`;
const PAUSE_TEXT = (wake) => `${PAUSE_HEAD}${wake ?? "the 5h reset"}. Write "PAUSED next: <step>" to your progress file, commit if you work in your own worktree or branch, then stop and report.\n`;

const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isIso = (v) => typeof v === "string" && v.length <= 64 && !Number.isNaN(Date.parse(v));
const isMs = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e14;
const files = (dir) => ({ pause: join(dir, "pause.json"), grace: join(dir, "grace.json"), config: join(dir, "config.json"), limits: join(dir, "limits.json"), lock: join(dir, "refresh.lock") });

// ---------- pause.json ----------

const emptyPause = (window = null) => ({ v: 1, window, highReads: 0, flagged: false, answer: null });

/** The shape-checked pause.json content, or an empty one. */
export function parsePause(raw) {
  if (!isObj(raw) || raw.v !== 1) return emptyPause();
  return {
    v: 1,
    window: isIso(raw.window) ? raw.window : null,
    highReads: Number.isInteger(raw.highReads) && raw.highReads >= 0 ? Math.min(raw.highReads, 1000) : 0,
    flagged: raw.flagged === true,
    answer: raw.answer === "yes" || raw.answer === "no" ? raw.answer : null,
  };
}

/**
 * The next pause.json content from the last one, the new reading and the config. The two-reading rule:
 * the window is flagged when the 5h reading is at or over the level and either the last reading (the
 * same window) was within NEAR_LEVEL points of it, or this is the second such reading in a row. One odd
 * high answer never pauses anything. A new window starts empty: no flag, no answer.
 * `prevReading` (the last limits) is optional; pause.json has no field for it.
 */
export function pauseWindows(prevPause, reading, cfg, prevReading = null) {
  const prev = parsePause(prevPause);
  const five = reading?.five_hour;
  if (!five) return prev; // nothing known about the 5h window: keep what we had
  const same = prev.window !== null && sameReset(prev.window, five.resets_at);
  const base = same ? { ...prev, window: five.resets_at } : emptyPause(five.resets_at);
  // A reading whose 5h drop is on hold (holdDrops) still shows the last, higher %: it is not a new
  // high reading. Nothing counts, nothing is flagged; a flag set before stays (the safe side).
  if (typeof reading.held?.five_hour === "number") return base;
  const level = pauseLevel(cfg);
  // Under the level: the count and the flag start again, so one odd high reading later cannot pause.
  if (five.used < level) return { ...base, highReads: 0, flagged: false };
  const highReads = base.highReads + 1;
  const last = prevReading?.five_hour;
  const nearBefore = Boolean(last) && sameReset(last.resets_at, five.resets_at) && last.used >= level - NEAR_LEVEL;
  return { ...base, highReads, flagged: base.flagged || highReads >= 2 || nearBefore };
}

/** "HH:MM", local time (or `tz`): the reset plus 4 minutes, rounded up to the minute, never on :00 or :30. */
export function wakeTime(resetMs, tz) {
  const parts = (t) => {
    let f;
    try {
      f = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", ...(typeof tz === "string" && tz ? { timeZone: tz } : {}) });
    } catch {
      f = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    }
    const p = f.formatToParts(new Date(t));
    const get = (type) => p.find((x) => x.type === type)?.value ?? "00";
    return { h: get("hour").padStart(2, "0"), m: get("minute").padStart(2, "0") };
  };
  let t = Math.ceil((resetMs + 4 * 60_000) / 60_000) * 60_000;
  let w = parts(t);
  if (Number(w.m) % 30 === 0) {
    t += 60_000;
    w = parts(t);
  }
  return `${w.h}:${w.m}`;
}

/**
 * The pause for the current 5h window: { flagged, used, wake, answer, active, approved, near, level,
 * window, resetMs, mode }.
 * - flagged: the two-reading rule flagged this window and the reading is still at or over the level.
 * - approved: `on` (unless the user said no for this window) or a stored yes. Never with `off`.
 * - active: flagged, approved, the reset more than NEAR_RESET_MIN away (and at most 6 hours), the budget on.
 * A window past its reset counts as 0 % and is never active.
 */
export function pauseState(pause, limits, cfg, nowMs) {
  const p = parsePause(pause);
  const mode = cfg?.limit_auto_pause ?? "ask";
  const level = pauseLevel(cfg);
  const out = { flagged: false, used: 0, wake: null, answer: null, active: false, approved: false, near: false, level, window: null, resetMs: null, mode };
  const five = limits?.five_hour;
  if (!five) return out;
  const resetMs = Date.parse(five.resets_at);
  if (!(resetMs > nowMs)) return { ...out, window: five.resets_at, resetMs };
  const same = p.window !== null && sameReset(p.window, five.resets_at);
  const answer = same ? p.answer : null;
  const flagged = same && p.flagged && five.used >= level;
  const approved = mode !== "off" && (answer === "yes" || (mode === "on" && answer !== "no"));
  const near = resetMs - nowMs <= NEAR_RESET_MIN * 60_000;
  const far = resetMs - nowMs > MAX_RESET_AHEAD_MS;
  const active = cfg?.enabled !== "off" && flagged && approved && !near && !far;
  return { ...out, flagged, used: five.used, wake: wakeTime(resetMs), answer, active, approved, near, window: five.resets_at, resetMs };
}

// ---------- grace.json ----------

const emptyGrace = (window = null, refreshAt = null) => ({ v: 1, window, agents: {}, pauseFiles: [], roots: [], resumed: [], refreshAt });

/** Only a file named PAUSE in a checkpoint folder (`.session/agents/` or `progress/<slug>/`) is ours to remove. */
const isPauseFile = (p) => typeof p === "string" && p.length <= MAX_PATH && isAbsolute(p) && basename(p) === "PAUSE" && ((basename(dirname(p)) === "agents" && basename(dirname(dirname(p))) === ".session") || basename(dirname(dirname(p))) === "progress");
/** `roots` and `resumed` hold short hashes of project roots, never paths (W3.3 m14): they are only compared. */
const isRoot = (p) => typeof p === "string" && /^[0-9a-f]{8}$/.test(p);
const uniq = (list, ok) => [...new Set(Array.isArray(list) ? list.filter(ok) : [])].slice(-MAX_LIST);

/** The key for an agent in grace.json: always a short hash of its id, never the raw id (W3.3 m14). */
const agentKey = (id) => shortHash(id);

/**
 * The shape-checked grace.json content, or an empty one:
 * { v:1, window, agents: { <short hash of agent_id>: { first, n } }, pauseFiles (paths, the one stated
 * exception: they are removed by path), roots and resumed (short hashes of project roots), refreshAt }.
 * `refreshAt` is the gate's last background refresh, so it starts at most one in 5 minutes.
 */
export function parseGrace(raw) {
  if (!isObj(raw) || raw.v !== 1) return emptyGrace();
  const agents = {};
  if (isObj(raw.agents)) {
    const ok = Object.entries(raw.agents).filter(([k, a]) => /^[0-9a-f]{8}$/.test(k) && isObj(a) && isMs(a.first) && Number.isInteger(a.n) && a.n >= 0);
    ok.sort((x, y) => y[1].first - x[1].first);
    for (const [k, a] of ok.slice(0, MAX_AGENTS)) agents[k] = { first: a.first, n: Math.min(a.n, 1000) };
  }
  return {
    v: 1,
    window: isIso(raw.window) ? raw.window : null,
    agents,
    pauseFiles: uniq(raw.pauseFiles, isPauseFile),
    roots: uniq(raw.roots, isRoot),
    resumed: uniq(raw.resumed, isRoot),
    refreshAt: isMs(raw.refreshAt) ? raw.refreshAt : null,
  };
}

const PAUSE_HEAD = "Budget pause until ";

/** True when the file starts with our own PAUSE text (read at most 256 bytes). A hand-made PAUSE is not ours. */
function ourPauseText(path) {
  let fd;
  try {
    fd = openSync(path, "r");
    const buf = Buffer.alloc(256);
    const n = readSync(fd, buf, 0, 256, 0);
    return buf.subarray(0, n).toString("utf8").startsWith(PAUSE_HEAD);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
}

/** Remove PAUSE files: only ours (our text), in a checkpoint folder. Never throws. */
function removePauseFiles(list) {
  for (const f of list) {
    try {
      if (isPauseFile(f) && ourPauseText(f)) rmSync(f, { force: true });
    } catch {}
  }
}

/** grace.json is kept under this size, well inside the 16 KB read cap. */
export const GRACE_MAX_BYTES = 12 * 1024;

/**
 * Shrink a grace until its compact JSON fits GRACE_MAX_BYTES: drop the oldest entry of `resumed`, then
 * `roots`, then the agents, then `pauseFiles` (the hook and agent-start still remove a session's own file).
 */
export function fitGrace(g) {
  const out = { ...g, agents: { ...g.agents }, pauseFiles: [...g.pauseFiles], roots: [...g.roots], resumed: [...g.resumed] };
  const size = () => Buffer.byteLength(JSON.stringify(out));
  while (size() > GRACE_MAX_BYTES) {
    if (out.resumed.length) out.resumed.shift();
    else if (out.roots.length) out.roots.shift();
    else if (Object.keys(out.agents).length) {
      const [oldest] = Object.entries(out.agents).sort((x, y) => x[1].first - y[1].first)[0];
      delete out.agents[oldest];
    } else if (out.pauseFiles.length) out.pauseFiles.shift();
    else break;
  }
  return out;
}

/** grace.json is written compact and fitted, so it stays under the read cap. */
const writeGrace = (dir, g) => writeAtomic(files(dir).grace, fitGrace(g), { compact: true });

const readPause = (dir) => parsePause(readJson(files(dir).pause).value);
const readGrace = (dir) => parseGrace(readJson(files(dir).grace).value);
const loadCfg = (dir) => {
  const r = readJson(files(dir).config);
  return resolveConfig(r.value === undefined ? null : r.value);
};

// ---------- the gate ----------

/**
 * The gate's answer for one tool call:
 * - null: no pause applies, allow and write nothing;
 * - { reason: null, grace }: allow, a grace call (write the new grace);
 * - { reason, grace, first }: deny with `reason`. `first` is the agent's first deny (R1): write PAUSE.
 * Denies only when the pause is active (flagged for a window that has not reset, the reset more than
 * NEAR_RESET_MIN away, approved) and agent_id is not empty. Pure: `grace` is a new object.
 */
export function gateDecision(state, grace, input, nowMs) {
  const id = input?.agent_id;
  if (typeof id !== "string" || id === "") return null;
  if (!state?.active) return null;
  const g0 = parseGrace(grace);
  const g = g0.window !== null && sameReset(g0.window, state.window) ? { ...g0, window: state.window, agents: { ...g0.agents } } : emptyGrace(state.window, g0.refreshAt);
  const used = Math.round(state.used);
  const key = agentKey(id);
  const e = g.agents[key];
  if (!e) {
    g.agents[key] = { first: nowMs, n: 0 };
    return { reason: R1(used), grace: g, first: true };
  }
  if (e.n < GRACE_CALLS && nowMs - e.first < GRACE_MS) {
    g.agents[key] = { first: e.first, n: e.n + 1 };
    return { reason: null, grace: g, first: false };
  }
  return { reason: R2(used), grace: g, first: false };
}

/** Write a text file with a temp file and a rename, 0600. */
function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameRetry(tmp, path);
}

const lockFresh = (path, nowMs) => lockHeld(path, nowMs);

/**
 * Start the background refresh when the reading is over GATE_REFRESH_MS old and 5h is tight or worse.
 * Not while a check runs (refresh.lock), not within 5 minutes of a failed check or of the gate's own last
 * start. It runs `refresh --quiet --force`: a plain refresh does nothing under 15 minutes, so the gate
 * throttles instead. Returns true when it started one.
 */
function maybeRefresh(dir, limits, cfg, nowMs, spawnRefresh) {
  const five = limits?.five_hour;
  if (!five || !limits.fetched_at) return false;
  if (nowMs - Date.parse(limits.fetched_at) <= GATE_REFRESH_MS) return false;
  if (!(Date.parse(five.resets_at) > nowMs) || five.used < cfg.thresholds.tight) return false;
  if (limits.last_error && nowMs - Date.parse(limits.last_error.at) <= GATE_REFRESH_MS) return false;
  if (lockFresh(files(dir).lock, nowMs)) return false;
  const recent = (g) => g.refreshAt !== null && Math.abs(nowMs - g.refreshAt) <= GATE_REFRESH_MS;
  if (recent(readGrace(dir))) return false;
  // Read, check and write again under grace.lock, so no merge is lost and gates at the same instant
  // start one refresh. Without the lock it writes anyway (fail-open), as before.
  const lock = join(dir, "grace.lock");
  const held = takeWaitLock(lock, GRACE_LOCK_WAIT_MS, { busyWait: true });
  try {
    const g = readGrace(dir);
    if (recent(g)) return false;
    writeGrace(dir, { ...g, refreshAt: nowMs });
  } finally {
    if (held) releaseWaitLock(lock, held);
  }
  spawnRefresh();
  return true;
}

/** The deny JSON for PreToolUse (exit 0). */
export const denyJson = (reason) => JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });

/**
 * The gate's slow path for one tool call in a subagent. Returns the text to print (the deny JSON) or "".
 * Reads config.json, limits.json, pause.json and grace.json; writes only grace.json and the PAUSE file.
 * After its writes it reads pause.json again: when `pause off` (or a config change) came in meanwhile,
 * it removes the PAUSE files and allows, so a racing gate never brings the pause back.
 * Options: nowMs, cwd (the session folder when the input has none), spawnRefresh, scriptsDir (for seen.json),
 * afterRead (tests: runs between the first read and the writes).
 */
export function gateRun(dir, input, { nowMs = Date.now(), cwd = null, spawnRefresh = () => {}, scriptsDir = "", afterRead } = {}) {
  if (!isObj(input) || typeof input.agent_id !== "string" || input.agent_id === "") return "";
  const cfg = loadCfg(dir);
  if (cfg.enabled === "off" || cfg.limit_auto_pause === "off") return "";
  const limits = parseLimits(readJson(files(dir).limits).value);
  stampSeen(dir, "gate", { nowMs, v: VERSION, from: scriptsDir });
  try {
    maybeRefresh(dir, limits, cfg, nowMs, spawnRefresh);
  } catch {}
  const state = pauseState(readPause(dir), limits, cfg, nowMs);
  const grace = readGrace(dir);
  const d = gateDecision(state, grace, input, nowMs);
  if (!d) {
    // No pause: a PAUSE file left from an ended pause must not stop this agent. Cheap: only when a
    // pause was ever recorded.
    if (!state.active && (grace.window !== null || grace.pauseFiles.length)) {
      try {
        tidyPause(dir, grace, typeof input.cwd === "string" && input.cwd ? input.cwd : cwd);
      } catch {}
    }
    return "";
  }
  afterRead?.();

  // Read again just before the write, so a parallel agent's entry is kept (read-merge-write), under
  // grace.lock so agents at the gate together do not lose each other's entries.
  const lock = join(dir, "grace.lock");
  const held = takeWaitLock(lock, GRACE_LOCK_WAIT_MS, { busyWait: true });
  let pauseFile = null;
  try {
    pauseFile = mergeGrace(dir, d, input, cwd);
  } finally {
    if (held) releaseWaitLock(lock, held);
  }
  if (pauseFile) {
    try {
      writeText(pauseFile, PAUSE_TEXT(state.wake));
    } catch {}
  }


  // `pause off` may have come in since the first read: then take back what was written, and allow.
  const now = pauseState(readPause(dir), limits, loadCfg(dir), nowMs);
  if (!now.active) {
    // As `pause off` does: nothing of this pause is kept, so no resume sentence comes for it.
    const back = readGrace(dir);
    removePauseFiles(back.pauseFiles);
    writeGrace(dir, emptyGrace(null, back.refreshAt));
    return "";
  }
  return d.reason ? denyJson(d.reason) : "";
}

// ---------- handlers ----------

/** Handler, under refresh.lock: update pause.json from the new reading. Failed checks change nothing. */
export async function onRefresh(ctx) {
  if (!ctx?.ok) return;
  if (ctx.cfg?.enabled === "off") return; // a forced refresh with the budget off reads and writes nothing here
  const path = files(ctx.dir).pause;
  const cur = readPause(ctx.dir);
  const next = pauseWindows(cur, ctx.limits, ctx.cfg, ctx.prev);
  if (JSON.stringify(next) !== JSON.stringify(cur)) writeAtomic(path, next);
}

/** The gate's merge into grace.json (under grace.lock when it was had). Returns the PAUSE file to write, or null. */
function mergeGrace(dir, d, input, cwd) {
  const fresh = readGrace(dir);
  let pauseFile = null;
  const sameWin = fresh.window !== null && sameReset(fresh.window, d.grace.window);
  const g = sameWin ? { ...fresh, agents: { ...fresh.agents } } : { ...emptyGrace(d.grace.window, fresh.refreshAt) };
  // A new window: PAUSE files left from the last one are no longer ours to keep.
  if (!sameWin && fresh.pauseFiles.length) removePauseFiles(fresh.pauseFiles);
  const key = agentKey(input.agent_id);
  g.agents[key] = d.grace.agents[key];
  if (d.first) {
    const at = typeof input.cwd === "string" && input.cwd ? input.cwd : cwd;
    if (at) {
      try {
        pauseFile = join(progressDir(at, dir), "PAUSE");
        g.pauseFiles = uniq([...g.pauseFiles, pauseFile], isPauseFile);
        const root = rootOf(at);
        g.roots = uniq([...g.roots, root].filter(Boolean), isRoot);
        // Paused again: this project gets its resume sentence again once this pause ends.
        g.resumed = g.resumed.filter((r) => r !== root);
      } catch {
        pauseFile = null;
      }
    }
  }
  // grace.json first, so the PAUSE file is listed before it exists.
  writeGrace(dir, g);
  return pauseFile;
}

/**
 * The short hash of the project root for a folder, symlinks resolved, so the gate's and the hook's
 * roots compare equal. No path is stored for them.
 */
function rootOf(cwd) {
  if (typeof cwd !== "string" || !cwd) return null;
  let root;
  try {
    root = projectRoot(cwd).root;
  } catch {
    return null;
  }
  try {
    root = realpathSync(root);
  } catch {}
  return shortHash(root);
}

/**
 * This session's PAUSE path, worked out without creating anything (progressDir would make folders and
 * edit info/exclude). null when there is no folder.
 */
function ownPauseFile(cwd, dir) {
  try {
    if (typeof cwd !== "string" || !cwd) return null;
    const { root, repo } = projectRoot(cwd);
    return repo ? join(root, ".session", "agents", "PAUSE") : join(dir, "progress", projectSlug(root), "PAUSE");
  } catch {
    return null;
  }
}

/**
 * With the pause not active: remove the PAUSE files listed in grace.json and this folder's own PAUSE
 * file, listed or not (only files with our text). Returns the grace with `pauseFiles` cleared.
 */
function tidyPause(dir, grace, cwd) {
  removePauseFiles([ownPauseFile(cwd, dir)].filter(Boolean));
  if (!grace.pauseFiles.length) return grace;
  removePauseFiles(grace.pauseFiles);
  const g = { ...grace, pauseFiles: [] };
  try {
    writeGrace(dir, g);
  } catch {}
  return g;
}

/**
 * Remove every listed PAUSE file and clear the list. For `config set enabled=off` and `uninstall`
 * (budget.mjs), where no module handler runs any more. Never throws.
 */
export function clearPauseFiles(dir) {
  try {
    const g = readGrace(dir);
    removePauseFiles(g.pauseFiles);
    if (g.pauseFiles.length) writeGrace(dir, { ...g, pauseFiles: [] });
  } catch {}
}

/**
 * Handler: { extra: { pause }, said }. Synchronous.
 * - Removes the PAUSE files listed in grace.json whenever the pause is not active (after the reset,
 *   after `pause off`, near the reset), and this session's own PAUSE file too, listed or not: a lost
 *   grace.json write must never leave a PAUSE file behind for good. After the reset it also forgets the agents, but keeps the roots
 *   and `resumed`, so the resume sentence comes once per project.
 * - extra.pause: { flagged, used, wake, answer, deniedAny, resumeDue, active }.
 * - said({ resume }) records the project in `resumed` when the resume sentence was on the line.
 */
export function onHook(ctx) {
  const { dir, cfg, limits, nowMs } = ctx;
  const state = pauseState(readPause(dir), limits, cfg, nowMs);
  let grace = readGrace(dir);
  const graceReset = grace.window !== null && Date.parse(grace.window) <= nowMs;
  if (!state.active) grace = tidyPause(dir, grace, ctx.cwd);
  if (graceReset && Object.keys(grace.agents).length > 0) {
    grace = { ...grace, agents: {} };
    try {
      writeGrace(dir, grace);
    } catch {}
  }
  const root = rootOf(ctx.cwd);
  const sameWin = grace.window !== null && state.window !== null && sameReset(grace.window, state.window);
  const deniedAny = grace.roots.length > 0 && sameWin;
  // The pause is over: the reset came, the window changed (an early reset), or the same window fell
  // under the level (a confirmed drop). Not when it is off only because the reset is near.
  const ended = graceReset || (grace.window !== null && state.window !== null && (!sameWin || state.used < state.level));
  const endedAt = graceReset ? Date.parse(grace.window) : nowMs;
  // Ended by a drop in the same window: forget the denied agents too, so a second pause in this window
  // gives a continued agent its first deny (R1) and grace calls again (W3.3 m9).
  if (ended && !graceReset && !state.active && Object.keys(grace.agents).length > 0) {
    grace = { ...grace, agents: {} };
    try {
      writeGrace(dir, grace);
    } catch {}
  }
  const resumeDue = ended && !state.active && nowMs - endedAt < RESUME_FOR_MS && root !== null && grace.roots.includes(root) && !grace.resumed.includes(root);
  const pause = { flagged: state.flagged, used: state.used, wake: state.wake, answer: state.answer, deniedAny, resumeDue, active: state.active };
  const said = (flags) => {
    if (!flags?.resume || !resumeDue) return;
    const g = readGrace(dir);
    if (g.resumed.includes(root)) return;
    writeGrace(dir, { ...g, resumed: uniq([...g.resumed, root], isRoot) });
  };
  return { extra: { pause }, said };
}

/**
 * Handler for agent-start (SubagentStart): { out, code }, out the hook JSON or "".
 * With the "deny" channel, the note shows only while a pause is active. With "file", it goes to every
 * subagent while limit_auto_pause is not off and 5h is at or over the level.
 */
export function agentStart(ctx, channel = PAUSE_CHANNEL) {
  const { cfg, limits, nowMs } = ctx;
  if (cfg?.enabled === "off") return { out: "", code: 0 };
  const state = pauseState(readPause(ctx.dir), limits, cfg, nowMs);
  // A PAUSE file left from an ended pause would stop this agent at its first step: remove it now,
  // since no prompt hook may have run since the reset (one long turn).
  if (!state.active) {
    try {
      tidyPause(ctx.dir, readGrace(ctx.dir), ctx.cwd);
    } catch {}
  }
  const show = channel === "file" ? state.mode !== "off" && state.window !== null && state.resetMs > nowMs && state.used >= state.level : state.active;
  if (!show) return { out: "", code: 0 };
  return { out: JSON.stringify({ hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext: START_NOTE } }), code: 0 };
}

// ---------- refresh.lock (takeLock and releaseLock live in files.mjs) ----------

async function lockWithin(path, maxMs) {
  const end = Date.now() + maxMs;
  for (;;) {
    const t = takeLock(path);
    if (t || Date.now() >= end) return t;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * `pause on` and `pause off`: { out, code }. The user's answer for the current 5h window.
 * - Refused (exit 1) with no current 5h reading, with the budget off, and `on` with limit_auto_pause=off.
 * - Both take refresh.lock (waiting up to 10 s). Without it: refused, nothing written.
 * - `off` writes the answer first, then removes the PAUSE files listed in grace.json and clears it.
 */
export async function pauseCommand(ctx, { lockWaitMs = LOCK_WAIT_MS } = {}) {
  const sub = ctx.args?.[0];
  if (sub !== "on" && sub !== "off") return { out: "pause takes on or off", code: 1 };
  const { dir, cfg, nowMs } = ctx;
  if (cfg?.enabled === "off") return { out: "The model budget is off, so there is nothing to pause (config set enabled=on turns it on).", code: 1 };
  if (sub === "on" && cfg?.limit_auto_pause === "off") return { out: "Pause refused: the setting limit_auto_pause is off (config set limit_auto_pause=ask or on to allow it).", code: 1 };
  const five = ctx.limits?.five_hour;
  if (!five || !(Date.parse(five.resets_at) > nowMs)) return { out: "No current 5h reading, so the pause was not changed. Run the budget check first.", code: 1 };
  const lock = files(dir).lock;
  const token = await lockWithin(lock, lockWaitMs);
  if (!token) return { out: "A usage check is running, so the pause was not changed. Try again in a moment.", code: 1 };
  try {
    const cur = readPause(dir);
    const base = cur.window !== null && sameReset(cur.window, five.resets_at) ? cur : emptyPause();
    writeAtomic(files(dir).pause, { ...base, window: five.resets_at, answer: sub === "on" ? "yes" : "no" });
    if (sub === "off") {
      const g = readGrace(dir);
      removePauseFiles(g.pauseFiles);
      writeGrace(dir, emptyGrace(null, g.refreshAt));
    }
  } finally {
    releaseLock(lock, token);
  }
  const wake = wakeTime(Date.parse(five.resets_at));
  const level = pauseLevel(cfg);
  if (sub === "on") return { out: `Pause on until ${wake}: at ${level}% of the 5h limit, subagents checkpoint and stop, and new ones wait.`, code: 0 };
  return { out: `Pause off until ${wake}: subagents run on near the 5h limit.`, code: 0 };
}

/** Lines for `show`, in its style: a sentence per line, details indented. */
export function showLines(ctx) {
  const { dir, cfg, limits, nowMs } = ctx;
  const mode = cfg?.limit_auto_pause ?? "ask";
  const level = pauseLevel(cfg);
  if (mode === "off") return ["Pause: off (subagents are never paused near the 5h limit)."];
  const raised = Number.isFinite(cfg?.limit_auto_pause_at) && level !== cfg.limit_auto_pause_at ? ` (limit_auto_pause_at ${cfg.limit_auto_pause_at}, raised to thresholds.out)` : "";
  const lines = [`Pause: ${mode} at ${level} % of the 5h limit${raised} (ask: ask you once whether to pause the subagents until the reset; on: pause them without asking).`];
  const s = pauseState(readPause(dir), limits, cfg, nowMs);
  const g = readGrace(dir);
  const told = g.window !== null && s.window !== null && sameReset(g.window, s.window) ? Object.keys(g.agents).length : 0;
  if (s.active) lines.push(`  Now: paused until ${s.wake}${told ? `; ${told} agent${told === 1 ? "" : "s"} told to stop` : ""}.`);
  else if (s.flagged && s.near) lines.push(`  Now: at the level, but the reset is under ${NEAR_RESET_MIN} min away, so nothing is paused.`);
  else if (s.flagged && s.answer === "no") lines.push("  Now: at the level; you said no for this window, so subagents run on.");
  else if (s.flagged && mode === "ask" && s.answer === null) lines.push("  Now: at the level; waiting for your answer.");
  else if (s.answer === "yes") lines.push("  Now: you said yes for this window; subagents pause once the 5h limit reaches the level.");
  else if (s.answer === "no") lines.push("  Now: you said no for this window.");
  return lines;
}
