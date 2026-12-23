#!/usr/bin/env node
// model-budget: the one command. Plain Node 18+, no dependencies.
//
//   node budget.mjs                  check: refresh if over 15 min old, then print the Budget line
//   node budget.mjs hook             for the UserPromptSubmit hook: print the line now, refresh in the background
//   node budget.mjs agent-hook       for the PostToolUse hook on the Agent tool: the line again, only when a limit needs care
//   node budget.mjs refresh [--force] [--quiet]
//   node budget.mjs show             reading, pace, thresholds, model and effort tables, background job, config problems
//   node budget.mjs config           print the effective config as JSON
//   node budget.mjs config set KEY=VALUE ...   e.g. thresholds.tight=80 open.plan=opus all.mechanical=haiku effort.all.build=high delegate=always pace=off when_out=lean enabled=off
//   node budget.mjs config init      write every setting out to config.json, ready to edit by hand
//   node budget.mjs config reset     back to the defaults (written out in full)
//   node budget.mjs job on|off|status
//   node budget.mjs uninstall --yes  remove the job and the whole config folder
//   node budget.mjs progress-dir     print the checkpoint folder for the current folder
//   node budget.mjs cost             measured cost per agent kind
//   node budget.mjs pause on|off     pause the subagents near the 5h limit, or not (after the user's answer)
//   node budget.mjs records init|status
//   node budget.mjs doctor [--check] one read-only health check
//   Hook commands (run through hook-entry.mjs): hook, agent-hook, agent-start, agent-stop, session-start, pre-compact
//
// Files live in ~/.config/model-budget (MODEL_BUDGET_DIR overrides it): config.json, limits.json,
// budget.json, history.json. Folder 0700, files 0600, written with a temp file and rename.

import { spawn } from "node:child_process";
import { chmodSync, closeSync, ftruncateSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_EFFORT, DEFAULT_ROLES, DELEGATE, VERSION, EFFORTS, ENABLED, FANOUT_MAX, FANOUT_MIN, LIMIT_AUTO_PAUSE, OFF_LINE, MODES, NEAR_RESET_MIN, PACE, PAUSE_AT_MAX, PAUSE_AT_MIN, PACE_LOOSER, PACE_TIGHTER, PACE_TIGHTER_PATTERN, RECORDS, ROLES, TRANSCRIPTS, WHEN_OUT, buildBudget, clean, effortFor, fullConfig, longUntil, needsRefresh, pacedWindows, paceSource, parseLimits, resolveConfig, rolesFor, rolesText, spareWindows, validModel } from "./core.mjs";
import { fetchLimits, findClaude } from "./fetch.mjs";
import { MIN_WEEKS, goodWeeks, parseHistory, recordReading } from "./history.mjs";
import { scanTranscripts } from "./transcripts.mjs";
import { installJob, jobStatus, syncJobScripts, uninstallJob } from "./job.mjs";
import { lockHeld, progressDir, readJson, readStdin, releaseLock, shortHash, stampSeen, takeLock, writeAtomic } from "./files.mjs";
import * as sessions from "./sessions.mjs";
import * as costs from "./costs.mjs";
import * as pause from "./pause.mjs";
import * as records from "./records.mjs";
import * as doctor from "./doctor.mjs";
import { FIXTURES, fixtureFor } from "./fixtures.mjs";

const SELF = fileURLToPath(import.meta.url);
export const OWN_FILES = [
  "config.json", "limits.json", "budget.json", "history.json", "agent-hook.json", "refresh.lock", "run.log", "bin",
  // 1.4.0
  "agents.log", "costs.json", "pause.json", "grace.json", "records.json", "seen.json", "sessions.json", "sessions.lock", "grace.lock", "empty-mcp.json", "progress",
];
/** A temp file of one of ours older than this is left from a killed run, and refresh removes it. */
const TEMP_MAX_AGE_MS = 3_600_000;
/** The agent hook gives the same news again only after this long, so a fan-out does not repeat it. */
const HOOK_REPEAT_MS = 10 * 60_000;
/** The transcript scan runs at most this often, and only in a background refresh. */
const SCAN_EVERY_MS = 24 * 3_600_000;
/** run.log (the job's output) is cut back to its last LOG_KEEP bytes once it passes LOG_MAX. */
const LOG_MAX = 64 * 1024;
const LOG_KEEP = 16 * 1024;

export const configDir = (env = process.env) => env.MODEL_BUDGET_DIR || join(homedir(), ".config", "model-budget");
const paths = (dir) => ({
  config: join(dir, "config.json"),
  limits: join(dir, "limits.json"),
  budget: join(dir, "budget.json"),
  history: join(dir, "history.json"),
  hookState: join(dir, "agent-hook.json"),
  lock: join(dir, "refresh.lock"),
});

// ---------- files ----------

// readJson and writeAtomic live in files.mjs. writeAtomic is re-exported: tests import it from here.
export { writeAtomic };

export function loadConfig(dir) {
  const r = readJson(paths(dir).config);
  if (r.missing) return { raw: null, ...resolveConfig(null) };
  if (r.error) return { raw: null, ...resolveConfig(null), problems: [`config.json: ${r.error}`] };
  return { raw: r.value, ...resolveConfig(r.value) };
}

export const loadLimits = (dir) => parseLimits(readJson(paths(dir).limits).value);
/** history.json, or an empty history when it is missing or bad. Written compact, so it stays under 16 KB. */
export const loadHistory = (dir) => parseHistory(readJson(paths(dir).history).value);

/** The budget for now, from the files on disk. */
export const currentBudget = (dir, nowMs = Date.now()) => buildBudget(loadLimits(dir), loadConfig(dir), nowMs, loadHistory(dir));

/**
 * Add a good reading to history.json. Returns true when a transcript scan is due (transcripts=on and
 * none in the last day). Never fails the refresh: the history is a nice-to-have.
 */
function recordHistory(dir, file, nowMs) {
  try {
    let h = loadHistory(dir);
    // The history makes its own call on a held drop, so it gets the % as read.
    const used = file.held?.seven_day ?? file.seven_day?.used;
    if (file.seven_day && file.fetched_at) h = recordReading(h, { at: file.fetched_at, used, resets_at: file.seven_day.resets_at });
    const on = loadConfig(dir).transcripts === "on";
    if (!on) h.transcripts = null;
    writeAtomic(paths(dir).history, h, { compact: true });
    // Once the readings give the pattern, the transcripts are no longer used: stop scanning.
    return on && goodWeeks(h).length < MIN_WEEKS && !(nowMs - Date.parse(h.transcripts?.scanned_at ?? 0) < SCAN_EVERY_MS);
  } catch {
    return false;
  }
}

/**
 * Remove temp files a killed run left behind (`<own file>.<pid>.tmp`, W3.3 m11): only names from
 * OWN_FILES, only plain files, only when older than `minAgeMs` (a live writer's file is seconds old).
 * `minAgeMs <= 0` (uninstall) removes them whatever their time, a same-millisecond or future one too.
 */
export function dropTemps(dir, minAgeMs = TEMP_MAX_AGE_MS, nowMs = Date.now()) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    const m = /^(.+)\.\d+\.tmp$/.exec(n);
    if (!m || !OWN_FILES.includes(m[1])) continue;
    try {
      const st = lstatSync(join(dir, n));
      if (st.isFile() && (minAgeMs <= 0 || nowMs - st.mtimeMs >= minAgeMs)) rmSync(join(dir, n), { force: true });
    } catch {}
  }
}

/** Keep run.log private and small. It is cut in place, because the job writes to it in append mode. */
export function tidyLog(dir) {
  const p = join(dir, "run.log");
  try {
    const st = statSync(p);
    if (st.mode & 0o077) chmodSync(p, 0o600);
    if (st.size <= LOG_MAX) return;
    const fd = openSync(p, "r+");
    try {
      const buf = Buffer.alloc(LOG_KEEP);
      const n = readSync(fd, buf, 0, LOG_KEEP, st.size - LOG_KEEP);
      const text = buf.subarray(0, n);
      const keep = text.subarray(text.indexOf(10) + 1); // from the first whole line
      writeSync(fd, keep, 0, keep.length, 0);
      ftruncateSync(fd, keep.length);
    } finally {
      closeSync(fd);
    }
  } catch {}
}

/**
 * The transcript scan, after the lock is released: it can take a while. The result is merged into a
 * fresh read. The scan time is kept even when it found nothing or failed, so it waits a day either way.
 */
async function scanIntoHistory(dir, scanner, nowMs) {
  let shares = null;
  try {
    shares = (await scanner({ nowMs }))?.shares ?? null;
  } catch {}
  try {
    const h = loadHistory(dir);
    if (loadConfig(dir).transcripts !== "on") return;
    h.transcripts = { scanned_at: new Date(nowMs).toISOString(), shares };
    writeAtomic(paths(dir).history, h, { compact: true });
  } catch {}
}

// ---------- feature modules (1.4.0) ----------

/**
 * The feature modules with handlers, in the order the hook calls them. Every call is wrapped in
 * try/catch: a stub that throws "not built", or any failure, means no slice and no output from that
 * module, and never a failed hook.
 */
export const MODULES = Object.freeze({ sessions, costs, pause, records });
const FEATURES = [sessions, costs, pause, records];
/** The keys of buildBudget's `extra` that modules may fill. */
const EXTRA_KEYS = ["slotsFor", "others", "pause", "context"];

/**
 * Other local sessions for this session (selfHash), or for all (null). null when it fails: every module
 * treats null as "no other sessions". The hook commands stamp first, then build this with their own hash.
 */
function othersFor(dir, selfHash, nowMs, mod = sessions) {
  try {
    const all = mod.parseSessions(readJson(join(dir, "sessions.json")).value);
    return mod.othersView(all, selfHash, nowMs) ?? null;
  } catch {
    return null;
  }
}

/** This session's key in sessions.json: the short hash of the hook input's session_id, or null. */
export const selfHashOf = (input) => (typeof input?.session_id === "string" && input.session_id ? shortHash(input.session_id) : null);

/**
 * The session's folder: the hook input's `cwd` when it has one, else the process's, else null. Never
 * throws: the folder may be gone (a removed worktree), and that must not break a hook.
 */
function safeCwd(input) {
  if (typeof input?.cwd === "string" && input.cwd) return input.cwd;
  try {
    return process.cwd();
  } catch {
    return null;
  }
}

/**
 * The one context every handler gets: { dir, cfg, limits, history, nowMs, env, cwd, platform, input,
 * args, others }. `input` is the parsed hook stdin or null. `cwd` is the hook input's `cwd`, else the
 * process's, else null.
 */
export function makeCtx(dir, { cfg = loadConfig(dir), limits = loadLimits(dir), history = loadHistory(dir), nowMs = Date.now(), env = process.env, input = null, cwd = safeCwd(input), platform = process.platform, args = [], others, sessionsMod = sessions } = {}) {
  // With hook input, the other sessions are counted without this one. Without (refresh, commands), all.
  return { dir, cfg, limits, history, nowMs, env, cwd, platform, input, args, others: others === undefined ? othersFor(dir, selfHashOf(input), nowMs, sessionsMod) : others };
}

/** Each module's onHook: buildBudget's `extra`, and the `said` callbacks to call once the line is known. */
function moduleExtra(ctx, modules = FEATURES) {
  const extra = {};
  const said = [];
  for (const m of modules) {
    try {
      const r = m.onHook?.(ctx);
      if (!r || typeof r !== "object") continue;
      // An async onHook is not waited for: its slice comes too late. Its failure must not surface.
      if (typeof r.then === "function") {
        quiet(r);
        continue;
      }
      if (r.extra && typeof r.extra === "object") for (const k of EXTRA_KEYS) if (r.extra[k] !== undefined) extra[k] = r.extra[k];
      if (typeof r.said === "function") said.push(r.said);
    } catch {}
  }
  return { extra, said };
}

/** Give an ignored promise (or thenable) a no-op catch, so its later failure is not an unhandled rejection. */
function quiet(v) {
  try {
    if (v && typeof v.then === "function") v.then(undefined, () => {});
  } catch {}
}

/** Tell each module what the line said. */
function tellSaid(saidFns, flags) {
  for (const f of saidFns) {
    try {
      quiet(f(flags));
    } catch {}
  }
}

/** Each module's onRefresh, under refresh.lock. A failure in one never stops the others or the refresh. */
async function moduleRefresh(ctx, modules = FEATURES) {
  for (const m of modules) {
    try {
      await m.onRefresh?.(ctx);
    } catch {}
  }
}

/** Parsed hook stdin, or null. */
async function hookInput() {
  try {
    const text = await readStdin();
    const v = text ? JSON.parse(text) : null;
    return stripInput(v);
  } catch {
    return null;
  }
}

/**
 * The hook input without the text no module needs: the user's prompt, the agent's prompt and report,
 * the last assistant message. So no module can log them by mistake. `tool_input.description` stays
 * (the role tag). A prompt that is a background agent's completion notice (it starts with
 * `<task-notification>`, W3.1 F3) leaves only `task_notification: true`. Returns an object or null.
 */
export const TASK_NOTICE = "<task-notification>";
export function stripInput(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out = { ...v };
  delete out.task_notification;
  if (typeof v.prompt === "string" && v.prompt.startsWith(TASK_NOTICE)) out.task_notification = true;
  delete out.prompt;
  delete out.last_assistant_message;
  for (const k of ["tool_input", "tool_response"]) {
    if (out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) {
      out[k] = { ...out[k] };
      delete out[k].prompt;
      delete out[k].content;
    }
  }
  return out;
}

/** How long agent-hook waits for costs.onAgentCall after its line is out. */
const AGENT_CALL_WAIT_MS = 1500;

/**
 * Last line of defence for a hook command: an error outside every try (a timer, a stream event, a
 * promise nobody waits for) must not exit 1 with a stack on stderr. `hook` prints the safe fallback
 * if it has printed nothing yet; every hook exits 0 silently. Installed once, for hook commands only.
 */
let guardOn = false;
const hookState = { cmd: null, printed: false };
function guardHook(cmd) {
  hookState.cmd = cmd;
  if (guardOn) return;
  guardOn = true;
  const bail = () => {
    try {
      if (hookState.cmd === "hook" && !hookState.printed) {
        hookState.printed = true;
        process.stdout.write(`${SAFE_FALLBACK}\n`, () => process.exit(0));
        setTimeout(() => process.exit(0), 200).unref();
        return;
      }
    } catch {}
    process.exit(0);
  };
  // One owner: hook-entry.mjs's own last-resort listeners step aside, so the fallback prints once.
  try {
    const entryBail = globalThis[Symbol.for("model-budget.entry-bail")];
    if (typeof entryBail === "function") {
      process.off("uncaughtException", entryBail);
      process.off("unhandledRejection", entryBail);
    }
  } catch {}
  process.on("uncaughtException", bail);
  process.on("unhandledRejection", bail);
}

/** A handler's { out, code }: print out, return code. */
function emit(r, fallbackCode = 0) {
  if (r && typeof r.out === "string" && r.out) console.log(r.out);
  return Number.isInteger(r?.code) ? r.code : fallbackCode;
}

/**
 * The budget as the hook would give it, for `check` and `refresh`: the modules' slices (pause, fan-out,
 * others, context) included, so a line re-read mid-turn never misses the pause sentence. There is no
 * hook input, so `others` counts every session, this one included (the safe side). The `said`
 * callbacks run, as the model sees this line. Switched off: no module runs.
 */
export function liveBudget(dir, { nowMs = Date.now(), modules = FEATURES, sessionsMod = sessions, build = buildBudget } = {}) {
  const limits = loadLimits(dir);
  const cfg = loadConfig(dir);
  const history = loadHistory(dir);
  let mods = { extra: {}, said: [] };
  try {
    if (cfg.enabled !== "off") mods = moduleExtra(makeCtx(dir, { cfg, limits, history, nowMs, sessionsMod }), modules);
  } catch {}
  const b = build(limits, cfg, nowMs, history, mods.extra);
  tellSaid(mods.said, b.said);
  return b;
}

// ---------- refresh (with a lock, so open sessions never fetch twice at once) ----------


/** True when the user has switched the whole model budget off. */
const isOff = (dir) => loadConfig(dir).enabled === "off";

/**
 * Fetch when needed (or forced). Returns { ran, ok, budget }. With the budget off, only a forced
 * check fetches. The CLI never forces a background run (`--quiet`: the hook's spawn and the job)
 * while off, so only an explicit `refresh --force` or `doctor --check` checks then.
 */
export async function refresh(dir, { force = false, now = () => Date.now(), fetch = fetchLimits, env = process.env, scan = false, scanner = scanTranscripts, modules = FEATURES } = {}) {
  const p = paths(dir);
  if (!force && isOff(dir)) return { ran: false, ok: true, off: true, budget: currentBudget(dir, now()) };
  if (!force && !needsRefresh(loadLimits(dir), now())) return { ran: false, ok: true, budget: currentBudget(dir, now()) };
  const token = takeLock(p.lock);
  if (!token) return { ran: false, ok: true, busy: true, budget: currentBudget(dir, now()) };
  let scanDue = false;
  let result;
  try {
    const prev = loadLimits(dir);
    if (!force && !needsRefresh(prev, now())) return { ran: false, ok: true, budget: currentBudget(dir, now()) };
    const { ok, file } = await fetch(prev, { claude: findClaude(env), now });
    if (ok) {
      scanDue = recordHistory(dir, file, now()) && scan;
      // Note which windows pace moves tighter now, so the next reading keeps them there unless pace
      // drops well under the bar. The same for windows with enough left until their reset.
      try {
        // Worked out as if on, so a forced check while the budget is off keeps the pace state right.
        const b = buildBudget(parseLimits(file), { ...loadConfig(dir), enabled: "on" }, now(), loadHistory(dir));
        file.paced = pacedWindows(b);
        file.spare = spareWindows(b);
      } catch {}
    }
    writeAtomic(p.limits, file);
    tidyLog(dir);
    dropTemps(dir);
    // The feature modules, still under the lock. Each writes only its own files.
    try {
      const ctx = makeCtx(dir, { nowMs: now(), env, limits: parseLimits(file) });
      await moduleRefresh({ ...ctx, prev, ok }, modules);
    } catch {}
    const budget = currentBudget(dir, now());
    writeAtomic(p.budget, budget);
    result = { ran: true, ok, budget, error: ok ? null : file.last_error?.message };
  } finally {
    releaseLock(p.lock, token);
  }
  if (scanDue) await scanIntoHistory(dir, scanner, now());
  return result;
}

async function waitForLock(path, maxMs) {
  const end = Date.now() + maxMs;
  while (lockHeld(path) && Date.now() < end) await new Promise((r) => setTimeout(r, 500));
}

// ---------- hook ----------

/** The hook's line when anything fails. hook-entry.mjs keeps a copy; a test checks the two are equal. */
export const SAFE_FALLBACK = `Budget: unknown. Fallback: ${rolesText(rolesFor(null, null, DEFAULT_ROLES), effortFor(null, null, DEFAULT_EFFORT))}`;

/** Print the line straight away; start a background refresh when the reading is over 15 min old. */
export function hook(dir, { nowMs = Date.now(), spawnRefresh = defaultSpawn, sourceDir = dirname(SELF), input = null, modules = FEATURES, sessionsMod = sessions, build = buildBudget } = {}) {
  let line = SAFE_FALLBACK;
  try {
    // After a plugin update, the job would keep running its old copy: refresh it.
    if (dirname(SELF) !== join(dir, "bin")) syncJobScripts(dir, sourceDir);
  } catch {}
  try {
    const limits = loadLimits(dir);
    const cfg = loadConfig(dir);
    const history = loadHistory(dir);
    // Switched off: no module runs. The module layer has its own try, so the line never depends on it.
    let mods = { extra: {}, said: [] };
    try {
      if (cfg.enabled !== "off") mods = moduleExtra(makeCtx(dir, { cfg, limits, history, nowMs, input, sessionsMod }), modules);
    } catch {}
    const b = build(limits, cfg, nowMs, history, mods.extra);
    line = b.line;
    tellSaid(mods.said, b.said);
    // Switched off: the off line, and no check in the background.
    if (b.status !== "off" && needsRefresh(limits, nowMs) && !lockHeld(paths(dir).lock)) spawnRefresh();
  } catch {
    // never block a prompt
  }
  return clean(line);
}

/**
 * For the PostToolUse hook on the Agent tool. A long turn has no new prompt, so the Budget line it
 * started with grows old while subagents spend. After each subagent call this starts the same
 * background refresh, and gives the line again only when there is news:
 * - a limit needs care (5h advice, or the large-task sentence), and that was not said in the last
 *   10 minutes with the same roles;
 * - or that care has just ended, said once, so the model does not stay on the careful line.
 * "" otherwise, so a normal turn gets no extra text. What was last said is kept in agent-hook.json.
 */
export function agentHook(dir, { nowMs = Date.now(), spawnRefresh = defaultSpawn, input = null, modules = FEATURES, sessionsMod = sessions, build = buildBudget } = {}) {
  try {
    // Switched off: nothing to say and nothing to check.
    if (isOff(dir)) return "";
    const limits = loadLimits(dir);
    const cfg = loadConfig(dir);
    const history = loadHistory(dir);
    // The modules' slices too: the pause sentence and the nudge can arrive mid-turn this way.
    let mods = { extra: {}, said: [] };
    try {
      mods = moduleExtra(makeCtx(dir, { cfg, limits, history, nowMs, input, sessionsMod }), modules);
    } catch {}
    const b = build(limits, cfg, nowMs, history, mods.extra);
    if (needsRefresh(limits, nowMs) && !lockHeld(paths(dir).lock)) spawnRefresh();
    const key = b.alert ? `${b.care} ${rolesText(b.roles, b.effort)}` : "";
    const last = readJson(paths(dir).hookState).value;
    const lastKey = typeof last?.key === "string" ? last.key : "";
    const lastAt = typeof last?.at === "string" ? Date.parse(last.at) : NaN;
    const recent = nowMs - lastAt < HOOK_REPEAT_MS && nowMs >= lastAt;
    if (key ? key === lastKey && recent : !lastKey) return "";
    try {
      writeAtomic(paths(dir).hookState, { key, at: new Date(nowMs).toISOString() });
    } catch {}
    tellSaid(mods.said, b.said);
    // The line is clean and leaves room for these first words (see fitLine), so the cap still holds.
    return clean(`Budget update: ${b.line.replace(/^Budget: /, "")}`);
  } catch {
    return ""; // never block a tool call
  }
}

function defaultSpawn() {
  const child = spawn(process.execPath, [SELF, "refresh", "--quiet"], { detached: true, stdio: "ignore", env: process.env, windowsHide: true });
  child.on("error", () => {}); // a spawn failure (EAGAIN, EMFILE) is no late error
  child.unref();
}

// ---------- show ----------

const pad = (s, n) => String(s).padEnd(n);

/** A module's show lines: an array of strings, or nothing. A failure, a stub or a promise gives nothing. */
function moduleLines(fn, ctx) {
  try {
    const lines = fn?.(ctx);
    quiet(lines);
    if (!Array.isArray(lines)) return [];
    return lines.filter((l) => typeof l === "string").map((l) => clean(l));
  } catch {
    return [];
  }
}

export function showText(dir, nowMs = Date.now(), { mods = MODULES, jobState = jobStatus } = {}) {
  const cfg = loadConfig(dir);
  const limits = loadLimits(dir);
  const history = loadHistory(dir);
  const b = buildBudget(limits, cfg, nowMs, history);
  const out = [b.line, ""];
  const off = b.status === "off";
  if (off) out.push("Model budget: off (config set enabled=on turns it on).");
  if (limits?.fetched_at) out.push(`Reading: ${longUntil(Math.max(0, Math.round((nowMs - Date.parse(limits.fetched_at)) / 60_000)))} old (${limits.fetched_at}).`);
  else out.push("Reading: none yet.");
  if (limits?.last_error) out.push(`Last check failed at ${limits.last_error.at}${limits.last_error.count > 1 ? ` (${limits.last_error.count} in a row)` : ""}: ${limits.last_error.message}`);
  const t = cfg.thresholds;
  out.push(`Thresholds: open under ${t.steady} %, steady ${t.steady} to ${t.tight} %, tight ${t.tight} to ${t.out} %, out ${t.out} % or more, exhausted 100 %.`);
  out.push(`Delegate: ${cfg.delegate} (bigger: a review subagent for medium tasks, and for large ones planning on the plan model too; always: both for every task that changes code; spawn_only: only when spawning anyway).`);
  out.push(`Pace: ${cfg.pace} (on: on pace for ${PACE_TIGHTER.five_hour} % or more at the reset moves a window one mode tighter, at most to tight; on pace for under ${PACE_LOOSER} % with half the window gone moves it one mode looser, never from out; a weekly or Fable window with more left than you are likely to use before its reset is open).`);
  out.push(`5h limit: tight or worse with its reset more than ${NEAR_RESET_MIN} min off, its mode is a floor for the effort rows and the mechanical model. With the reset nearer, the line says to wait for it.`);
  out.push(`When out: ${cfg.when_out} (a large task while the 5h or weekly limit is nearly out. ask: ask you once, go on lean or wait for the reset; lean: go on lean without asking; wait: do not start it).`);
  const weeks = goodWeeks(history).length;
  const wk = `${weeks} full week${weeks === 1 ? "" : "s"} of readings`;
  // From the settings, not the budget: with the budget off, the budget has no pace.
  const pace = paceSource(cfg, history);
  const source =
    pace === "readings" ? `your own rhythm (${wk}, tighter at ${PACE_TIGHTER_PATTERN} %)`
    : pace === "transcripts" ? `your transcript rhythm (scanned ${history.transcripts.scanned_at.slice(0, 10)}, tighter at ${PACE_TIGHTER_PATTERN} %) until there are ${MIN_WEEKS} weeks of readings (now ${weeks})`
    : pace === "off" ? "nothing (pace is off)"
    : `a straight line (tighter at ${PACE_TIGHTER.seven_day} %) until there are ${MIN_WEEKS} weeks of readings (now ${weeks})`;
  out.push(`  Weekly and Fable pace follow ${source}. The 5h window always uses a straight line.`);
  const scanned = history.transcripts ? ` (last scan ${history.transcripts.scanned_at.slice(0, 10)}${history.transcripts.shares ? "" : ", found nothing"})` : " (no scan yet: it runs in the next background check)";
  out.push(`  Transcript scan: ${cfg.transcripts}${cfg.transcripts === "on" ? scanned : " (turn on with config set transcripts=on)"}.`);
  if (b.day) out.push(`  Today: ${b.day.actual} points of the week used, usually ${b.day.typical} by now (${b.day.kind}).`);
  for (const [key, label] of [["five_hour", "5h"], ["seven_day", "week"], ["fable", "Fable"]]) {
    const w = b[key];
    if (w && w.spare && w.mode !== w.used_mode) out.push(`  ${label}: ${w.used} % used, enough left until its reset (${w.used_mode} by % used, open because more is left than you are likely to use).`);
    else if (w && w.pace !== null && w.pace !== undefined) out.push(`  ${label}: ${w.used} % used, on pace for ${w.pace} % at the reset${w.mode !== w.used_mode ? ` (${w.used_mode} by % used, ${w.mode} by pace)` : ""}.`);
  }
  out.push(`Parallel agents: at most ${cfg.fanout} at once (fanout), shared by every Claude Code session on this machine.`);
  // The pause setting is shown once, by the pause module's own lines below (D9).
  out.push(`Session records: ${cfg.records} (on: nudge to update the session record as the context fills, and help after a compaction).`);
  out.push("", "Roles. Plan, build, review and final check follow the Fable mode, or the weekly mode once that is tight or worse and further along. Mechanical follows the weekly mode.");
  if (b.roles) out.push(`Now: ${rolesText(b.roles, b.effort)}`);
  out.push(`  ${pad("mode", 10)}${ROLES.map((r) => pad(r, 12)).join("")}`);
  for (const m of MODES) out.push(`  ${pad(m, 10)}${ROLES.map((r) => pad(cfg.roles[m][r], 12)).join("")}`);
  out.push("", "Subagent effort. A role on Fable uses the mode that picked its model. A role on any other model uses the weekly mode.");
  out.push(`  ${pad("mode", 10)}${ROLES.map((r) => pad(r, 12)).join("")}`);
  for (const m of MODES) out.push(`  ${pad(m, 10)}${ROLES.map((r) => pad(cfg.effort[m][r], 12)).join("")}`);
  // The modules' own lines (measured cost, the pause state). A stub or a failure adds nothing.
  const ctx = (() => {
    try {
      return makeCtx(dir, { cfg, limits, history, nowMs, sessionsMod: mods.sessions });
    } catch {
      return null;
    }
  })();
  if (ctx) {
    const extra = [...moduleLines(mods.pause?.showLines, ctx), ...moduleLines(mods.costs?.showLines, ctx)];
    if (extra.length) out.push("", ...extra);
  }
  const job = jobState();
  out.push("", `Background job: ${job}.`);
  if (job.startsWith("on") && !off && b.status !== "fresh") out.push(`  Warning: the job is on but the reading is not fresh. Check ${join(dir, "run.log")}, then re-run setup.`);
  out.push(`Settings file: ${paths(dir).config}${cfg.raw ? "" : " (not written yet: all defaults; `config init` writes it out)"}.`);
  for (const p of cfg.problems) out.push(`  Problem: ${p}`);
  return out.join("\n");
}

// ---------- config set ----------

/** A plain object to merge into, or a new one when the value is missing or not an object (a bad file). */
const plainObj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

/** Apply KEY=VALUE pairs to a raw config. Throws with a clear message on a bad key or value. */
export function applySettings(raw, pairs) {
  // A file that is not a JSON object (an array, a string) has no settings to keep: start empty.
  const base = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const before = new Set(resolveConfig(base).problems);
  const next = structuredClone(base);
  // One check per setting path, the last pair for a path wins: after the merge, each must be in effect.
  const checks = new Map();
  const expect = (path, value, pair) => checks.set(path.join("."), { path, value, pair });
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq < 1) throw new Error(`"${pair}" is not KEY=VALUE`);
    const key = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const parts = key.split(".");
    if (parts[0] === "roles") parts.shift();
    const allModes = (mode) => (mode === "*" || mode === "all" ? MODES : [mode]);
    const isMode = (mode) => MODES.includes(mode) || mode === "*" || mode === "all";
    if (key === "enabled") {
      if (!ENABLED.includes(value)) throw new Error(`enabled must be ${ENABLED.join(" or ")}`);
      next.enabled = value;
      expect(["enabled"], value, pair);
    } else if (key === "delegate") {
      if (!DELEGATE.includes(value)) throw new Error(`delegate must be ${DELEGATE.join(", ")}`);
      next.delegate = value;
      expect(["delegate"], value, pair);
    } else if (key === "transcripts") {
      if (!TRANSCRIPTS.includes(value)) throw new Error(`transcripts must be ${TRANSCRIPTS.join(" or ")}`);
      next.transcripts = value;
      expect(["transcripts"], value, pair);
    } else if (key === "when_out") {
      if (!WHEN_OUT.includes(value)) throw new Error(`when_out must be ${WHEN_OUT.join(", ")}`);
      next.when_out = value;
      expect(["when_out"], value, pair);
    } else if (key === "pace") {
      if (!PACE.includes(value)) throw new Error(`pace must be ${PACE.join(" or ")}`);
      next.pace = value;
      expect(["pace"], value, pair);
    } else if (key === "fanout") {
      const n = Number(value);
      if (!/^\d+$/.test(value) || n < FANOUT_MIN || n > FANOUT_MAX) throw new Error(`fanout must be a whole number from ${FANOUT_MIN} to ${FANOUT_MAX}`);
      next.fanout = n;
      expect(["fanout"], n, pair);
    } else if (key === "limit_auto_pause") {
      if (!LIMIT_AUTO_PAUSE.includes(value)) throw new Error(`limit_auto_pause must be ${LIMIT_AUTO_PAUSE.join(", ")}`);
      next.limit_auto_pause = value;
      expect(["limit_auto_pause"], value, pair);
    } else if (key === "limit_auto_pause_at") {
      const n = Number(value);
      if (!/^\d+$/.test(value) || n < PAUSE_AT_MIN || n > PAUSE_AT_MAX) throw new Error(`limit_auto_pause_at must be a whole number from ${PAUSE_AT_MIN} to ${PAUSE_AT_MAX}`);
      next.limit_auto_pause_at = n;
      expect(["limit_auto_pause_at"], n, pair);
    } else if (key === "records") {
      if (!RECORDS.includes(value)) throw new Error(`records must be ${RECORDS.join(" or ")}`);
      next.records = value;
      expect(["records"], value, pair);
    } else if (parts[0] === "effort") {
      if (parts.length !== 3) throw new Error(`${key}: use effort.<mode>.<role>, for example effort.all.build=high`);
      const [, mode, role] = parts;
      if (!isMode(mode)) throw new Error(`${key}: mode must be ${MODES.join(", ")} or all`);
      if (!ROLES.includes(role)) throw new Error(`${key}: role must be ${ROLES.join(", ")}`);
      if (!EFFORTS.includes(value)) throw new Error(`${key}: effort must be ${EFFORTS.join(", ")}`);
      next.effort = plainObj(next.effort);
      for (const m of allModes(mode)) {
        next.effort[m] = { ...plainObj(next.effort[m]), [role]: value };
        expect(["effort", m, role], value, pair);
      }
    } else if (parts[0] === "thresholds" && parts.length === 2) {
      const n = Number(value);
      if (!["steady", "tight", "out"].includes(parts[1])) throw new Error(`${key}: use thresholds.steady, thresholds.tight or thresholds.out`);
      if (!Number.isInteger(n) || n < 1 || n > 99) throw new Error(`${key} must be a whole number from 1 to 99`);
      next.thresholds = { ...plainObj(next.thresholds), [parts[1]]: n };
      expect(["thresholds", parts[1]], n, pair);
    } else if (parts.length === 2 && isMode(parts[0])) {
      const [mode, role] = parts;
      if (!ROLES.includes(role)) throw new Error(`${key}: role must be ${ROLES.join(", ")}`);
      if (!validModel(role, value)) throw new Error(`${key}: model must be ${role === "final_check" ? "fable, opus, sonnet, haiku or none" : "fable, opus, sonnet or haiku"}`);
      next.roles = plainObj(next.roles);
      for (const m of allModes(mode)) {
        next.roles[m] = { ...plainObj(next.roles[m]), [role]: value };
        expect(["roles", m, role], value, pair);
      }
    } else {
      throw new Error(`unknown setting "${key}". Use thresholds.steady|tight|out, <mode>.<role> (mode ${MODES.join("/")} or all), effort.<mode>.<role>, enabled, delegate, pace, transcripts, when_out, fanout, limit_auto_pause, limit_auto_pause_at or records`);
    }
  }
  // Problems that were there before are dropped when the file is written out: only new ones stop it.
  const resolved = resolveConfig(next);
  const problems = resolved.problems.filter((p) => !before.has(p));
  if (problems.length) throw new Error(problems.join("; "));
  // An old problem can still undo a new pair (thresholds that do not rise put all three back to the
  // defaults). Then the pair would be dropped without a word: refuse, so nothing is written.
  for (const { path, value, pair } of checks.values()) {
    const got = path.reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), resolved);
    if (got !== value) throw new Error(`"${pair}" would not take effect${resolved.problems.length ? ` (${resolved.problems.join("; ")})` : ""}. Nothing was saved: fix that first, or run config reset`);
  }
  return next;
}

// ---------- CLI ----------

const fixedNote = (problems) => {
  if (problems.length) console.log(`Fixed ${problems.length} bad setting${problems.length === 1 ? "" : "s"} (removed, or back to the default): ${problems.join("; ")}`);
};

/** The hook commands: always exit 0, and print nothing (or the safe fallback, for `hook`) on failure. */
export const HOOK_COMMANDS = ["hook", "agent-hook", "agent-start", "agent-stop", "session-start", "pre-compact"];
/** The other hook commands and their handlers. Each returns { out, code }; `out` is printed. */
const NEW_HOOKS = {
  "agent-start": (m, ctx) => m.pause.agentStart(ctx),
  "agent-stop": (m, ctx) => m.costs.agentStop(ctx),
  "session-start": (m, ctx) => m.records.sessionStart(ctx),
  "pre-compact": (m, ctx) => m.records.preCompact(ctx),
};
/**
 * The heartbeat event each hook command stamps in sessions.json (item 13). The gate and pre-compact
 * never stamp: the gate's fast path reads no file, and pre-compact adds nothing.
 */
export const STAMP_EVENTS = Object.freeze({ hook: "prompt", "agent-hook": "agent-call", "agent-start": "start", "agent-stop": "stop", "session-start": "session" });

/**
 * One hook command, after main has refused extra arguments and read stdin. Returns the text to print,
 * or "". Order: switched off means no stamp and no module; else stamp this session first (inside its
 * own try, so a failed stamp changes nothing), then build ctx (with `others` for this session) and run
 * the command's own work. `mods` is { sessions, costs, pause, records }, injectable for tests.
 */
export async function runHook(cmd, dir, { input = null, nowMs = Date.now(), mods = MODULES, spawnRefresh = defaultSpawn, sourceDir = dirname(SELF), build = buildBudget, onOut = null, agentCallWaitMs = AGENT_CALL_WAIT_MS } = {}) {
  if (!HOOK_COMMANDS.includes(cmd)) throw new Error(`unknown hook command "${cmd}"`);
  const modules = [mods.sessions, mods.costs, mods.pause, mods.records];
  const sessionsMod = mods.sessions;
  let off = false;
  try {
    off = isOff(dir);
  } catch {}
  if (!off && STAMP_EVENTS[cmd]) {
    try {
      // agent-stop stamps here, before costs.agentStop, whatever `transcripts` is.
      await sessionsMod.stampSession(dir, STAMP_EVENTS[cmd], input, nowMs, { cwd: safeCwd(input) });
    } catch {}
  }
  if (cmd === "hook") return hook(dir, { nowMs, spawnRefresh, sourceDir, input, modules, sessionsMod, build });
  if (cmd === "agent-hook") {
    // One JSON line with the Budget line as context for the model, or nothing at all.
    const text = agentHook(dir, { nowMs, spawnRefresh, input, modules, sessionsMod, build });
    const out = text ? JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: text } }) : "";
    // The line goes out first, so a slow cost module never holds it.
    try {
      onOut?.(out);
    } catch {}
    // Then the cost module notes the agent's kind, from the same input. It never prints. The wait is
    // bounded, so the hook ends well inside its timeout.
    try {
      if (!off) {
        const call = Promise.resolve().then(() => mods.costs.onAgentCall(makeCtx(dir, { nowMs, input, sessionsMod })));
        quiet(call);
        let timer;
        await Promise.race([call.catch(() => {}), new Promise((res) => (timer = setTimeout(res, agentCallWaitMs)))]);
        clearTimeout(timer);
      }
    } catch {}
    return out;
  }
  // Switched off: nothing runs and nothing is printed.
  if (off) return "";
  try {
    const r = await NEW_HOOKS[cmd](mods, makeCtx(dir, { nowMs, input, sessionsMod }));
    return r && typeof r.out === "string" ? r.out : "";
  } catch {
    return "";
  }
}

/** The fixed lines of fixture mode (EVAL_MODEL_BUDGET_FIXTURE set). */
export const FIXTURE_UNKNOWN = "Budget: unknown test fixture.";
export const FIXTURE_REFUSED = "Budget test fixture mode: this command does nothing here.";

/** A fixture's line, built with its fixed clock, or FIXTURE_UNKNOWN. Never reads or writes a file. */
export function fixtureLine(name) {
  try {
    if (typeof name !== "string" || !Object.hasOwn(FIXTURES, name)) return FIXTURE_UNKNOWN;
    const f = fixtureFor(name);
    const line = buildBudget(f.limits, f.config, f.nowMs, f.history ?? null, f.extra ?? {}).line;
    return typeof line === "string" && line ? clean(line) : FIXTURE_UNKNOWN;
  } catch {
    return FIXTURE_UNKNOWN;
  }
}

/**
 * The CLI in fixture mode (an eval): nothing reads or writes the config folder and nothing fetches.
 * `check` (and `hook`) print the fixture's line; the other hook commands print nothing; every other
 * command prints FIXTURE_REFUSED. Always exit 0, so the case runs on.
 */
function fixtureMain(cmd, rest, name) {
  if ((cmd === "check" || cmd === "hook") && rest.length === 0) console.log(fixtureLine(name));
  else if (!HOOK_COMMANDS.includes(cmd)) console.log(FIXTURE_REFUSED);
  return 0;
}

/** Run the CLI. Returns the exit code. hook-entry.mjs calls this for every hook command. */
export async function main(argv) {
  // Fixture mode first, before any path is worked out (W3.3 m6): the eval never reaches the real folder.
  if (process.env.EVAL_MODEL_BUDGET_FIXTURE !== undefined) {
    const [fcmd = "check", ...frest] = argv;
    return fixtureMain(fcmd, frest, process.env.EVAL_MODEL_BUDGET_FIXTURE);
  }
  const dir = configDir();
  const [cmd = "check", ...rest] = argv;
  const flag = (f) => rest.includes(f);
  // Refuse anything extra, so a pre-approved command (like `show`) can never carry another one.
  const only = (...allowed) => {
    const extra = rest.find((a) => !allowed.includes(a));
    if (extra !== undefined) throw new Error(`unexpected argument "${extra}" for ${cmd}`);
  };

  switch (cmd) {
    case "hook":
    case "agent-hook":
    case "agent-start":
    case "agent-stop":
    case "session-start":
    case "pre-compact": {
      // Refuse first, before any read or write. A refused `hook` still prints the safe fallback (below).
      only();
      guardHook(cmd);
      // Switched off: no module reads the input, so it is not read at all.
      let off = false;
      try {
        off = isOff(dir);
      } catch {}
      const input = off ? null : await hookInput();
      // Note that this hook ran, for doctor: at most once per 10 minutes per command. Never throws.
      stampSeen(dir, cmd, { v: VERSION, from: dirname(SELF) });
      // `hook` always prints one line; the others print only when they have something to say.
      const print = (out) => {
        if (hookState.printed) return;
        if (!out && cmd !== "hook") return;
        hookState.printed = true;
        console.log(out || SAFE_FALLBACK);
      };
      let out = "";
      try {
        out = await runHook(cmd, dir, { input, onOut: print });
      } catch {
        out = cmd === "hook" ? SAFE_FALLBACK : "";
      }
      print(out);
      return 0;
    }

    case "progress-dir":
      only();
      console.log(progressDir(process.cwd(), dir));
      return 0;

    case "cost":
      only();
      return emit(await costs.costCommand(makeCtx(dir)));

    case "pause":
    case "records": {
      const subs = cmd === "pause" ? ["on", "off"] : ["init", "status"];
      if (rest.length > 1) throw new Error(`unexpected argument "${rest[1]}" for ${cmd} ${rest[0]}`);
      if (!subs.includes(rest[0])) throw new Error(`${cmd} takes ${subs.join(" or ")}`);
      const handler = cmd === "pause" ? pause.pauseCommand : records.recordsCommand;
      return emit(await handler(makeCtx(dir, { args: [...rest] })));
    }

    case "doctor":
      only("--check");
      return emit(await doctor.doctorCommand(makeCtx(dir, { args: [...rest] })));

    case "check": {
      only();
      // Always print a line, even when the folder cannot be written (read-only home, sandbox).
      try {
        // A skill-only install has no hook: keep the job's copy current here instead.
        if (dirname(SELF) !== join(dir, "bin")) syncJobScripts(dir, dirname(SELF));
      } catch {}
      try {
        // Switched off: no check, just the off line.
        if (isOff(dir)) {
          console.log(OFF_LINE);
          return 0;
        }
        const p = paths(dir);
        if (lockHeld(p.lock)) await waitForLock(p.lock, 35_000);
        const r = await refresh(dir);
        if (r.busy) await waitForLock(p.lock, 35_000);
        console.log(liveBudget(dir).line);
      } catch (e) {
        let line = SAFE_FALLBACK;
        try {
          line = currentBudget(dir).line;
        } catch {}
        console.log(clean(`${line} (Could not update the reading: ${e.code ?? e.message}.)`));
      }
      return 0;
    }

    case "refresh": {
      only("--force", "--quiet");
      // --quiet is the background run (the hook's spawn and the job): only it may scan transcripts.
      // Switched off, a background run never fetches, even the job's `refresh --force --quiet`. Only an
      // interactive `refresh --force` checks while off.
      const force = flag("--force") && !(flag("--quiet") && isOff(dir));
      const r = await refresh(dir, { force, scan: flag("--quiet") });
      const stamp = new Date().toISOString();
      if (r.off) {
        // Switched off: a plain refresh does nothing. With --force it checks as usual, and the line is the off line.
        if (!flag("--quiet")) {
          console.error("The model budget is off (config set enabled=on turns it on).");
          console.log(liveBudget(dir).line);
        }
        return 0;
      }
      if (flag("--quiet")) {
        if (r.ran) console.log(`${stamp} ${r.ok ? "ok" : `failed: ${r.error}`}`);
      } else {
        if (r.ran && !r.ok) console.error(`Check failed: ${r.error}`);
        else if (!r.ran) console.error(r.busy ? "Another check is running." : "Reading is under 15 minutes old (use --force to check anyway).");
        console.log(liveBudget(dir).line);
      }
      return r.ok ? 0 : 1;
    }

    case "show":
      only();
      console.log(showText(dir));
      return 0;

    case "config": {
      const sub = rest[0] ?? "show";
      if (sub !== "set" && rest.length > 1) throw new Error(`unexpected argument "${rest[1]}" for config ${sub}`);
      if (sub === "set" && rest.slice(1).some((a) => !a.includes("="))) throw new Error(`config set takes only KEY=VALUE pairs, not "${rest.slice(1).find((a) => !a.includes("="))}"`);
      if (sub === "show") {
        const { enabled, thresholds, roles, effort, delegate, pace, transcripts, when_out, fanout, limit_auto_pause, limit_auto_pause_at, records, problems } = loadConfig(dir);
        console.log(JSON.stringify({ enabled, thresholds, delegate, pace, transcripts, when_out, fanout, limit_auto_pause, limit_auto_pause_at, records, roles, effort, problems }, null, 2));
        return 0;
      }
      if (sub === "init") {
        // Write every value out so the file is easy to edit by hand. Keeps any existing settings, and
        // drops bad ones (as config set does). A file that cannot be read at all is left alone.
        const cur = loadConfig(dir);
        if (cur.raw === null && cur.problems.length) throw new Error(`config.json has problems, fix them first: ${cur.problems.join("; ")}`);
        writeAtomic(paths(dir).config, fullConfig(cur));
        console.log(`Settings file: ${paths(dir).config}`);
        fixedNote(cur.problems);
        return 0;
      }
      if (sub === "reset") {
        writeAtomic(paths(dir).config, fullConfig(resolveConfig(null)));
        console.log(`Settings reset to the defaults: ${paths(dir).config}`);
        console.log(currentBudget(dir).line);
        return 0;
      }
      if (sub === "set") {
        if (rest.length < 2) throw new Error("config set needs at least one KEY=VALUE");
        const cur = loadConfig(dir);
        if (cur.raw === null && cur.problems.length) throw new Error(`config.json has problems, fix them first: ${cur.problems.join("; ")}`);
        const next = resolveConfig(applySettings(cur.raw, rest.slice(1)));
        writeAtomic(paths(dir).config, fullConfig(next));
        // No module handler runs once these are off, so clean up now.
        if (next.enabled === "off") pause.clearPauseFiles(dir);
        if (next.transcripts === "off") {
          try {
            costs.dropFiles(dir);
          } catch {}
        }
        const b = currentBudget(dir);
        writeAtomic(paths(dir).budget, b);
        console.log(`Saved to ${paths(dir).config}`);
        fixedNote(next.problems);
        console.log(b.line);
        return 0;
      }
      throw new Error(`unknown config command "${sub}" (use show, init, set, reset)`);
    }

    case "job": {
      const sub = rest[0] ?? "status";
      if (rest.length > 1) throw new Error(`unexpected argument "${rest[1]}" for job ${sub}`);
      if (sub === "on") console.log(installJob({ dir, claude: findClaude(), sourceDir: dirname(SELF) }));
      else if (sub === "off") console.log(uninstallJob({ dir }));
      else if (sub === "status") console.log(`Background job: ${jobStatus()}.`);
      else throw new Error(`unknown job command "${sub}" (use on, off, status)`);
      return 0;
    }

    case "uninstall": {
      only("--yes");
      if (!flag("--yes")) {
        console.log(`This removes the background job (if any) and deletes the model-budget files in ${dir}, including config.json. Run again with --yes to do it.`);
        return 1;
      }
      console.log(uninstallJob({ dir }));
      pause.clearPauseFiles(dir); // PAUSE files in progress folders outside this one
      // Delete only our own files, never the whole folder: MODEL_BUDGET_DIR may point somewhere shared.
      for (const f of OWN_FILES) rmSync(join(dir, f), { recursive: true, force: true });
      dropTemps(dir, 0);
      try {
        rmdirSync(dir);
      } catch {}
      console.log(`Removed the model-budget files from ${dir}. To remove the plugin too: /plugin uninstall model-budget`);
      return 0;
    }

    default:
      throw new Error(`unknown command "${cmd}" (use check, refresh, show, config, job, uninstall, progress-dir, cost, pause, records, doctor; hooks: ${HOOK_COMMANDS.join(", ")})`);
  }
}

const isMain = (() => {
  try {
    return process.argv[1] && realpathSync(process.argv[1]) === realpathSync(SELF);
  } catch {
    return false;
  }
})();

if (isMain) {
  const argv = process.argv.slice(2);
  main(argv).then(
    (code) => process.exit(code),
    (e) => {
      if (argv[0] === "hook") {
        console.log(SAFE_FALLBACK);
        process.exit(0);
      }
      if (HOOK_COMMANDS.includes(argv[0])) process.exit(0); // never fail a tool call or a session event
      console.error(`model-budget: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
}
