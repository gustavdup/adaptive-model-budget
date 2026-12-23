// model-budget: doctor, one read-only health check (item 8).
//
// `doctor` reads and reports. It never writes, never takes a lock, never copies the scripts and never
// uses the network: no module handler runs (pause.onHook removes PAUSE files, progressDir makes a folder
// and edits info/exclude, spawnPlan writes empty-mcp.json), only pure parsers and reads.
// `doctor --check` is the one exception: it forces one usage check, as `refresh --force` does.
//
// Sibling modules are imported as namespaces and every call is wrapped: a module that is not built yet,
// or that throws, gives "not available" for its check and never breaks the others.

import { closeSync, lstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, resolve, sep, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION, clean, longUntil, pauseLevel, readingStatus, sameReset } from "./core.mjs";
import { projectRoot, projectSlug, readJson } from "./files.mjs";
import * as fetchMod from "./fetch.mjs";
import * as job from "./job.mjs";
import * as prices from "./prices.mjs";
import * as sessions from "./sessions.mjs";
import * as costs from "./costs.mjs";
import * as pause from "./pause.mjs";
import * as records from "./records.mjs";

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));

/** The hook commands that stamp seen.json, in the order doctor lists them. The gate stamps only in subagents. */
export const HOOK_NAMES = ["hook", "agent-hook", "agent-start", "agent-stop", "session-start", "pre-compact", "gate"];
/** A stale refresh.lock (budget.mjs LOCK_STALE_MS) and sessions.lock (section 4.4). */
export const REFRESH_LOCK_STALE_MS = 60_000;
export const SESSIONS_LOCK_STALE_MS = 2_000;
/** Prices older than this many days get a warning. */
export const PRICES_MAX_DAYS = 180;
/** Agents count as gone 120 minutes after their start (item 13); doctor warns from this age. */
export const AGENT_CUTOFF_MIN = 120;
export const AGENT_NEAR_MIN = 100;
/** Failed checks in a row that make the reading check fail (Q8: shown from the 3rd at any age). */
export const FAILS_FOR_FAIL = 3;
/** File text shown in the report is cut to this length, after control characters are stripped. */
const TEXT_MAX = 80;

const LEVELS = ["ok", "warn", "fail"];
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const short = (s, n = TEXT_MAX) => {
  const t = clean(String(s ?? "")).trim();
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ago = (min) => (isNum(min) ? `${longUntil(Math.max(0, Math.round(min)))} ago` : "at an unknown time");
/** A path as text: whole, but every control character (a new line included) shown as "?". */
const pathText = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, "?");
/** Hashes from sessions.json are hex; anything else is shown as "?", so a tampered file cannot print a path. */
const hex = (s) => (typeof s === "string" && /^[0-9a-f]{1,16}$/.test(s) ? s : "?");

/** Run `f`, giving `{ value }` or `{ error }` (the message, cleaned and cut). */
function attempt(f) {
  try {
    return { value: f() };
  } catch (e) {
    return { error: short(e instanceof Error ? e.message : e) };
  }
}

// ---------- facts ----------

/** The default readers. Tests replace any of them. None writes. */
export const DEFAULT_FNS = Object.freeze({
  nodeVersion: () => process.versions.node,
  execPath: () => process.execPath,
  arch: () => process.arch,
  home: () => homedir(),
  scriptsDir: () => SCRIPTS_DIR,
  findClaude: (env, home, platform) => fetchMod.findClaude(env, home, platform),
  resolveClaude: (path, platform) => fetchMod.resolveClaude(path, platform),
  jobStatus: (opts) => job.jobStatus(opts),
  pricesAsOf: () => prices.PRICES_AS_OF,
  parseSessions: (raw) => sessions.parseSessions(raw),
  doctorRows: (s, nowMs) => sessions.doctorRows(s, nowMs),
  parsePause: (raw) => pause.parsePause(raw),
  parseGrace: (raw) => pause.parseGrace(raw),
  parseCosts: (raw) => costs.parseCosts(raw),
  // Not in the W0 contract: W1.5 exports it. Absent means "not available".
  calibration: (c) => {
    if (typeof costs.calibration !== "function") throw new Error("calibration not available");
    return costs.calibration(c);
  },
  parseRecords: (raw) => records.parseRecords(raw),
  // W1.7 exports it (not in the W0 stub); the fallback below is used until it is there.
  registeredRoot: (rec, cwd) => (typeof records.registeredRoot === "function" ? records.registeredRoot(rec, cwd) : undefined),
  lstat: (p) => lstatSync(p),
  stat: (p) => statSync(p),
  readdir: (p) => readdirSync(p),
  readJson: (p) => readJson(p),
  readText: (p) => readSmall(p),
  realpath: (p) => realpathSync(p),
});

/** A small text file (VERSION), or null. Reads at most READ_CAP bytes; a longer file gives null. */
const READ_CAP = 16 * 1024;
function readSmall(p) {
  let fd;
  try {
    fd = openSync(p, "r");
    const buf = Buffer.alloc(READ_CAP + 1);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return n > READ_CAP ? null : buf.subarray(0, n).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch {}
  }
}

const statOf = (fns, p) => {
  try {
    const s = fns.lstat(p);
    return { exists: true, dir: s.isDirectory(), file: s.isFile(), link: s.isSymbolicLink(), mode: s.mode & 0o777, mtimeMs: s.mtimeMs, size: s.size };
  } catch (e) {
    return { exists: false, code: e?.code ?? "error" };
  }
};

/** PATH (any case on Windows) split for the platform. */
function pathDirs(env, platform) {
  const key = platform === "win32" ? Object.keys(env ?? {}).find((k) => k.toUpperCase() === "PATH") : "PATH";
  return String((key && env?.[key]) ?? "").split(platform === "win32" ? ";" : ":").filter(Boolean);
}

function claudeFacts(ctx, fns) {
  const { env, platform } = ctx;
  const p = platform === "win32" ? win32 : posix;
  const found = attempt(() => fns.findClaude(env, fns.home(), platform));
  if (found.error) return { error: found.error };
  const path = typeof found.value === "string" && found.value ? found.value : null;
  if (!path) return { path: null };
  const envKey = Object.keys(env ?? {}).find((k) => (platform === "win32" ? k.toUpperCase() : k) === "MODEL_BUDGET_CLAUDE");
  const norm = (s) => (platform === "win32" ? s.toLowerCase() : s);
  const how = envKey && env[envKey] === path ? "MODEL_BUDGET_CLAUDE" : pathDirs(env, platform).some((d) => norm(p.resolve(d)) === norm(p.dirname(p.resolve(path)))) ? "PATH" : "a usual install place";
  // Follow links: ~/.local/bin/claude is usually a link to a versioned file, and a dangling one is not there.
  let exists = false;
  try {
    exists = fns.stat(path).isFile();
  } catch {}
  const out = { path, how, exists };
  if (platform === "win32") {
    const r = attempt(() => fns.resolveClaude(path, platform));
    if (r.error) out.resolveError = r.error;
    else if (isObj(r.value)) out.resolved = { cmd: String(r.value.cmd ?? ""), prefix: Array.isArray(r.value.prefix) ? r.value.prefix.map(String) : [], viaCmd: typeof r.value.viaCmd === "string" ? r.value.viaCmd : null };
  }
  return out;
}

function hookFacts(dir, fns, nowMs) {
  const r = fns.readJson(join(dir, "seen.json"));
  if (r.error) return { error: short(r.error) };
  const seen = isObj(r.value) ? r.value : {};
  const out = {};
  for (const name of HOOK_NAMES) {
    const s = seen[name];
    const at = isObj(s) && typeof s.at === "string" ? Date.parse(s.at) : NaN;
    out[name] = Number.isFinite(at) ? { ageMin: (nowMs - at) / 60_000, v: typeof s.v === "string" ? short(s.v, 20) : "" } : null;
  }
  return { seen: out };
}

function versionFacts(dir, fns) {
  const scripts = fns.scriptsDir();
  const manifest = fns.readJson(join(scripts, "..", "..", "..", ".claude-plugin", "plugin.json"));
  const ours = isObj(manifest.value) && manifest.value.name === "model-budget" && typeof manifest.value.version === "string";
  const plugin = ours ? short(manifest.value.version, 20) : null;
  const binText = fns.readText(join(dir, "bin", "VERSION"));
  const bin = typeof binText === "string" && binText.trim() ? short(binText.trim(), 20) : null;
  return { version: VERSION, plugin, bin };
}

function readingFacts(ctx, fns) {
  const raw = fns.readJson(join(ctx.dir, "limits.json"));
  if (raw.error) return { unreadable: short(raw.error) };
  const limits = ctx.limits;
  const status = readingStatus(limits, ctx.nowMs);
  const ageMin = limits?.fetched_at ? (ctx.nowMs - Date.parse(limits.fetched_at)) / 60_000 : null;
  const e = limits?.last_error;
  // A failure older than the reading is history, not a current problem.
  const current = e && !(Date.parse(e.at) < Date.parse(limits.fetched_at ?? 0));
  return {
    status,
    ageMin,
    bad: !raw.missing && !limits,
    failure: current ? { count: e.count, ageMin: (ctx.nowMs - Date.parse(e.at)) / 60_000, message: short(e.message) } : null,
  };
}

function lockFacts(dir, fns, nowMs) {
  const one = (name) => {
    const s = statOf(fns, join(dir, name));
    return s.exists ? { ageMs: nowMs - s.mtimeMs } : null;
  };
  return { refresh: one("refresh.lock"), sessions: one("sessions.lock") };
}

function modeFacts(dir, fns, platform) {
  if (platform === "win32") return { skipped: true };
  const top = statOf(fns, dir);
  if (!top.exists) return { missing: true };
  const wrong = [];
  if (top.mode !== 0o700) wrong.push({ name: ".", mode: top.mode, want: 0o700 });
  let names = [];
  try {
    names = fns.readdir(dir).map(String).sort();
  } catch {}
  for (const name of names) {
    const s = statOf(fns, join(dir, name));
    if (!s.exists || s.link) continue;
    const want = s.dir ? 0o700 : 0o600;
    if (s.mode !== want) wrong.push({ name: short(name, 40), mode: s.mode, want });
  }
  return { wrong, checked: names.length + 1 };
}

function settingsFacts(cfg) {
  return {
    enabled: cfg.enabled,
    records: cfg.records,
    limit_auto_pause: cfg.limit_auto_pause,
    limit_auto_pause_at: cfg.limit_auto_pause_at,
    level: pauseLevel(cfg),
    fanout: cfg.fanout,
    transcripts: cfg.transcripts,
    problems: (cfg.problems ?? []).map((p) => short(p, 120)),
  };
}

function pauseFacts(ctx, fns) {
  const p = attempt(() => fns.parsePause(fns.readJson(join(ctx.dir, "pause.json")).value));
  const g = attempt(() => fns.parseGrace(fns.readJson(join(ctx.dir, "grace.json")).value));
  if (p.error || g.error) return { error: p.error ?? g.error };
  const five = ctx.limits?.five_hour;
  const pz = isObj(p.value) ? p.value : {};
  const gz = isObj(g.value) ? g.value : {};
  const thisWindow = (w) => typeof w === "string" && typeof five?.resets_at === "string" && sameReset(w, five.resets_at);
  const len = (a) => (Array.isArray(a) ? a.length : 0);
  return {
    answer: thisWindow(pz.window) ? pz.answer ?? null : null,
    flagged: thisWindow(pz.window) && pz.flagged === true,
    graceThisWindow: gz.window ? thisWindow(gz.window) : null,
    agents: isObj(gz.agents) ? Object.keys(gz.agents).length : 0,
    pauseFiles: len(gz.pauseFiles),
    roots: len(gz.roots),
    // A grace window whose reset has passed should have been cleared at the first hook after it.
    gracePast: typeof gz.window === "string" && Date.parse(gz.window) < ctx.nowMs,
  };
}

/** Until records.registeredRoot is there: the project root itself (a worktree gives the main root), then the deepest root above cwd. */
function fallbackRegistered(roots, root, cwd, fns) {
  const real = (x) => attempt(() => fns.realpath(x)).value ?? x;
  const rootReal = real(root);
  const exact = roots.find((x) => x === root || x === rootReal || real(x) === rootReal);
  if (exact) return exact;
  const here = [resolve(cwd), real(cwd)];
  const inside = (y, h) => h === y || h.startsWith(y.endsWith(sep) ? y : y + sep);
  let best = null;
  for (const x of roots) if ([x, real(x)].some((y) => here.some((h) => inside(y, h))) && (!best || x.length > best.length)) best = x;
  return best;
}

function recordsFacts(ctx, fns) {
  const r = attempt(() => fns.parseRecords(fns.readJson(join(ctx.dir, "records.json")).value));
  const out = {};
  if (r.error) out.error = r.error;
  const roots = Array.isArray(r.value?.roots) ? r.value.roots.filter((x) => typeof x === "string") : [];
  out.roots = roots.length;
  if (typeof ctx.cwd === "string" && ctx.cwd) {
    const pr = attempt(() => projectRoot(ctx.cwd));
    if (pr.value) {
      const { root, repo } = pr.value;
      // Where progress-dir would point, worked out without making the folder or touching info/exclude.
      out.checkpoint = repo ? join(root, ".session", "agents") : join(ctx.dir, "progress", projectSlug(root));
      const viaModule = attempt(() => fns.registeredRoot(r.value, ctx.cwd));
      const found = viaModule.value === undefined || viaModule.error ? fallbackRegistered(roots, root, ctx.cwd, fns) : viaModule.value;
      out.registered = typeof found === "string" && found ? found : null;
      out.root = root;
    }
  }
  return out;
}

function costFacts(ctx, fns) {
  if (ctx.cfg.transcripts !== "on") return { off: true };
  const c = attempt(() => fns.parseCosts(fns.readJson(join(ctx.dir, "costs.json")).value));
  if (c.error) return { error: c.error };
  const kinds = isObj(c.value?.kinds) ? c.value.kinds : {};
  const runs = Object.values(kinds).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);
  const cal = attempt(() => fns.calibration(c.value));
  // `dp` (W2.1): epoch seconds of the last run priced with priceOf(model).defaulted. Absent: nothing to say.
  const dp = [c.value?.dp, fns.readJson(join(ctx.dir, "costs.json")).value?.dp].find((x) => isNum(x) && x > 0);
  return {
    kinds: Object.keys(kinds).length,
    runs,
    defaultPriceAt: dp ? dp * 1000 : null,
    samples: Array.isArray(c.value?.cal) ? c.value.cal.length : 0,
    calibration: cal.value && isObj(cal.value) ? { stable: cal.value.stable === true, ppd: isNum(cal.value.ppd) ? cal.value.ppd : null } : null,
  };
}

function sessionFacts(ctx, fns) {
  const raw = fns.readJson(join(ctx.dir, "sessions.json"));
  if (raw.error) return { error: short(raw.error) };
  const rows = attempt(() => fns.doctorRows(fns.parseSessions(raw.value ?? null), ctx.nowMs));
  if (rows.error) return { error: rows.error };
  return { rows: Array.isArray(rows.value) ? rows.value.slice(0, 40) : [], rates: ctx.cfg.transcripts === "on" };
}

/**
 * Every fact doctor reports, read through `fns` (DEFAULT_FNS, any of them replaced). Each group is read
 * on its own, so one failure never hides the rest. Reads only.
 */
export function gatherFacts(ctx, fns = {}) {
  const f = { ...DEFAULT_FNS };
  for (const [k, v] of Object.entries(fns ?? {})) if (typeof v === "function") f[k] = v;
  const group = (g) => {
    try {
      return g();
    } catch (e) {
      return { error: short(e instanceof Error ? e.message : e) };
    }
  };
  return {
    version: VERSION,
    nowMs: ctx.nowMs,
    dir: ctx.dir,
    node: group(() => ({ version: String(f.nodeVersion()), path: String(f.execPath()) })),
    platform: group(() => ({ platform: ctx.platform, arch: String(f.arch()) })),
    claude: group(() => claudeFacts(ctx, f)),
    hooks: group(() => hookFacts(ctx.dir, f, ctx.nowMs)),
    versions: group(() => versionFacts(ctx.dir, f)),
    job: group(() => ({ status: short(f.jobStatus({ platform: ctx.platform, home: f.home() }), 120) })),
    reading: group(() => ({ enabled: ctx.cfg.enabled, ...readingFacts(ctx, f) })),
    enabled: ctx.cfg?.enabled,
    locks: group(() => lockFacts(ctx.dir, f, ctx.nowMs)),
    modes: group(() => modeFacts(ctx.dir, f, ctx.platform)),
    settings: group(() => settingsFacts(ctx.cfg)),
    pause: group(() => pauseFacts(ctx, f)),
    records: group(() => recordsFacts(ctx, f)),
    cost: group(() => costFacts(ctx, f)),
    prices: group(() => ({ asOf: f.pricesAsOf() ?? null })),
    sessions: group(() => sessionFacts(ctx, f)),
  };
}

// ---------- the report (pure) ----------

const row = (name, level, text, fix = null, more = []) => ({ name, level, text, fix, more });
const unavailable = (name, error) => row(name, "warn", `not available (${error}).`, "update the plugin; if it stays, report it.");

function nodeRow(n) {
  if (n.error) return unavailable("node", n.error);
  const major = Number.parseInt(n.version, 10);
  return major >= 18 ? row("node", "ok", `${n.version} at ${pathText(n.path)}.`) : row("node", "fail", `${n.version} at ${pathText(n.path)}: Node 18 or newer is needed.`, "install Node 18 or newer.");
}

function platformRow(p) {
  if (p.error) return unavailable("platform", p.error);
  const note = p.platform === "win32" ? " Windows: no background job; the hook refreshes in the background." : "";
  return row("platform", "ok", `${p.platform} ${p.arch}.${note}`);
}

function claudeRow(c) {
  const fix = "set MODEL_BUDGET_CLAUDE to the full path of claude.";
  if (c.error) return row("claude", "fail", `could not look for claude (${c.error}).`, fix);
  if (!c.path) return row("claude", "fail", "not found on PATH or in the usual install places.", fix);
  if (!c.exists) return row("claude", "fail", `${pathText(c.path)} (from ${c.how}) is not there (or is a link to nothing).`, fix);
  let how = "";
  if (c.resolveError) return row("claude", "fail", `${pathText(c.path)} (from ${c.how}) cannot be started: ${c.resolveError}.`, "set MODEL_BUDGET_CLAUDE to claude.exe or the npm claude.cmd.");
  if (c.resolved) {
    if (c.resolved.viaCmd) how = " Starts through cmd.exe (no package entry found beside the npm shim).";
    else if (c.resolved.cmd !== c.path || c.resolved.prefix.length) how = ` Starts as ${pathText([c.resolved.cmd, ...c.resolved.prefix].join(" "))}.`;
    else how = " Starts directly.";
  }
  return row("claude", "ok", `${pathText(c.path)} (from ${c.how}); not started.${how}`);
}

function hooksRow(h, version, enabled, plugin) {
  if (h.error) return row("hooks", "warn", `seen.json cannot be read (${h.error}).`, "it is rewritten by the next hook run.");
  const parts = HOOK_NAMES.map((n) => `${n} ${h.seen[n] ? ago(h.seen[n].ageMin) : "never"}`);
  const text = `last run (to 10 min): ${parts.join(", ")}.`;
  if (!h.seen.hook) {
    if (plugin === null && !HOOK_NAMES.some((n) => h.seen[n])) return row("hooks", "ok", `${text} No plugin.json beside the scripts: a skill copied on its own has no hooks, and that is fine.`);
    // No stamp at all: often `node` is missing from the PATH Claude Code starts with. Every hook then
    // fails open with nothing shown, and the pause does nothing (W3.1 F2).
    const none = !HOOK_NAMES.some((n) => h.seen[n]);
    const fix = "the prompt hook has never run: enable the plugin (/plugin), restart Claude Code, and use Claude Code 2.1.301 or newer.";
    return row("hooks", "warn", text, none ? `${fix} If it still never runs, check that \`node\` is on the PATH Claude Code starts with: without it every hook fails silently, and the pause does nothing.` : fix);
  }
  // Only the prompt hook decides: it runs on every prompt. The others can keep an old stamp for days.
  const more = [];
  for (const n of HOOK_NAMES.slice(1)) {
    const st = h.seen[n];
    if (st && st.v && st.v !== version) more.push(`${n} last ran ${ago(st.ageMin)}, before the update: normal until it next runs.`);
  }
  if (!h.seen["agent-start"]) more.push("agent-start never: normal until a subagent runs.");
  if (enabled === "off") more.push("gate: it does not run while the budget is off.");
  else if (!h.seen.gate) more.push("gate never: it records only tool calls inside subagents, and never with limit_auto_pause=off.");
  if (h.seen.hook.v && h.seen.hook.v !== version) return row("hooks", "warn", `${text} The prompt hook last ran ${h.seen.hook.v}.`, "restart Claude Code so the hooks run the new scripts (just after an update, the stamp can lag up to 10 min).", more);
  return row("hooks", "ok", text, null, more);
}

function versionsRow(v) {
  if (v.error) return unavailable("versions", v.error);
  const text = `scripts ${v.version}, plugin.json ${v.plugin ?? "not present (skill-only install)"}, job copy ${v.bin ?? "none"}.`;
  if (v.plugin && v.plugin !== v.version) return row("versions", "fail", text, "reinstall the plugin: its files do not match.");
  if (v.bin && v.bin !== v.version) {
    const newer = v.bin.localeCompare(v.version, undefined, { numeric: true }) > 0;
    if (newer) return row("versions", "warn", text, "the job copy is newer than these scripts and is never replaced by older ones: update the plugin.");
    return row("versions", "warn", text, "the next prompt hook copies these scripts to the job when they are newer; restart Claude Code if it stays.");
  }
  return row("versions", "ok", text);
}

function jobRow(j, platform) {
  if (j.error) return unavailable("job", j.error);
  const s = j.status;
  if (s.startsWith("on")) return row("job", "ok", `${s}.`);
  if (s === "off") return row("job", "ok", "off: the prompt hook refreshes in the background instead.");
  if (s.startsWith("not available")) return row("job", "ok", `${s}${platform === "win32" ? ": the prompt hook refreshes in the background." : "."}`);
  return row("job", "warn", `${s}.`, "run /model-budget:budget-setup again.");
}

function readingRow(r) {
  if (r.error) return unavailable("reading", r.error);
  if (r.unreadable) return row("reading", "fail", `limits.json cannot be read (${r.unreadable}).`, "run doctor --check: a good check rewrites it.");
  const off = r.enabled === "off";
  let text = r.status === "none" ? (r.bad ? "limits.json is not a reading." : "no reading yet.") : `${r.status}, ${longUntil(Math.max(0, Math.round(r.ageMin)))} old.`;
  if (off) text += " The budget is off, so none is needed.";
  if (r.failure) {
    const f = r.failure;
    const e = `Last check failed ${ago(f.ageMin)}${f.count > 1 ? ` (${f.count} in a row)` : ""}: ${f.message}`;
    const level = f.count >= FAILS_FOR_FAIL ? "fail" : "warn";
    return row("reading", off ? "warn" : level, `${text} ${e}`, "see the claude check above, then run doctor --check.");
  }
  if (off || r.status === "fresh") return row("reading", "ok", text);
  return row("reading", "warn", text, "run doctor --check for a live check.");
}

function locksRow(l) {
  if (l.error) return unavailable("locks", l.error);
  const parts = [];
  let level = "ok";
  for (const [name, f, stale] of [["refresh.lock", l.refresh, REFRESH_LOCK_STALE_MS], ["sessions.lock", l.sessions, SESSIONS_LOCK_STALE_MS]]) {
    if (!f) continue;
    const old = f.ageMs > stale;
    if (old) level = "warn";
    parts.push(`${name} ${Math.max(0, Math.round(f.ageMs / 1000))} s old${old ? " (stale)" : " (in use)"}`);
  }
  if (!parts.length) return row("locks", "ok", "none held.");
  return row("locks", level, `${parts.join(", ")}.`, level === "warn" ? "nothing to do: the next run that needs it removes a stale lock." : null);
}

function modesRow(m, dir) {
  if (m.error) return unavailable("modes", m.error);
  if (m.skipped) return row("modes", "ok", "skipped on Windows (file modes mean little there).");
  if (m.missing) return row("modes", "ok", "the folder is not made yet (the first check makes it).");
  if (!m.wrong.length) return row("modes", "ok", `folder 0700, files 0600 (${plural(m.checked, "entry", "entries")}).`);
  const list = m.wrong.slice(0, 6).map((w) => `${w.name} ${w.mode.toString(8).padStart(4, "0")}`).join(", ");
  return row("modes", "warn", `want folders 0700 and files 0600: ${list}${m.wrong.length > 6 ? ", ..." : ""}.`, `chmod 700 the folder and its subfolders and 600 its files, in ${pathText(dir)}.`);
}

function settingsRow(s) {
  if (s.error) return unavailable("settings", s.error);
  const level = s.level !== s.limit_auto_pause_at ? `${s.limit_auto_pause_at} (${s.level} in effect: thresholds.out is higher)` : String(s.limit_auto_pause_at);
  const text = `enabled ${s.enabled}, records ${s.records}, limit_auto_pause ${s.limit_auto_pause} at ${level}, fanout ${s.fanout}, transcripts ${s.transcripts}.`;
  const more = s.problems.map((p) => `Problem: ${p}`);
  if (s.problems.length) return row("settings", "warn", text, "fix each problem with config set, or run config reset.", more);
  if (s.enabled === "off") return row("settings", "warn", `${text} The budget is off.`, "config set enabled=on turns it back on.");
  return row("settings", "ok", text);
}

function pauseRow(p) {
  if (p.error) return unavailable("pause", p.error);
  const answer = p.answer ? `the user said ${p.answer} for this 5h window` : "no answer stored for this 5h window";
  const flagged = p.flagged ? "; the level was reached" : "";
  const grace = p.agents || p.pauseFiles || p.roots ? `; grace: ${plural(p.agents, "agent")}, ${plural(p.pauseFiles, "PAUSE file")}, ${plural(p.roots, "project")}` : "; no open grace entries";
  const text = `${answer}${flagged}${grace}.`;
  if (p.gracePast && p.pauseFiles) return row("pause", "warn", `${text} The grace window has reset.`, "the next prompt removes the old PAUSE files; pause off clears them now.");
  return row("pause", "ok", text);
}

function recordsRow(r, records) {
  const more = [];
  if (r.checkpoint) more.push(`Checkpoint folder (progress-dir): ${pathText(r.checkpoint)}`);
  const here = r.root === undefined ? "the current folder is not known" : r.registered ? `this folder is under ${pathText(r.registered)}` : "this folder is not registered";
  const text = `${plural(r.roots, "registered root")}; ${here}.`;
  if (r.error) return row("records", "warn", `records.json not available (${r.error}). ${here[0].toUpperCase()}${here.slice(1)}.`, null, more);
  if (records === "on" && !r.registered && r.root !== undefined) return row("records", "warn", text, "run records init in this project (or /model-budget:budget-setup).", more);
  return row("records", "ok", text, null, more);
}

function costRow(c) {
  if (c.error) return unavailable("cost", c.error);
  if (c.off) return row("cost", "ok", "not measured (needs transcripts=on); fan-out uses the fixed slots.");
  const measured = `${plural(c.kinds, "agent kind")} measured (${plural(c.runs, "run")}), ${plural(c.samples, "calibration sample")}`;
  if (!c.calibration) return row("cost", "warn", `${measured}; calibration not available.`, "update the plugin.");
  if (c.calibration.stable && isNum(c.calibration.ppd)) return row("cost", "ok", `${measured}; stable at ${c.calibration.ppd.toFixed(2)} points of the 5h limit per dollar: fan-out uses it.`);
  return row("cost", "ok", `${measured}; not stable yet (5 samples within a factor of 2 needed): fan-out uses the fixed 3 and 2 slots.`);
}

function pricesRow(p, cost, nowMs) {
  if (p.error) return unavailable("prices", p.error);
  const dflt = cost && !cost.error && isNum(cost.defaultPriceAt) ? ` A default price was used ${ago((nowMs - cost.defaultPriceAt) / 60_000)} for a model not in the table.` : "";
  if (!p.asOf || !Number.isFinite(Date.parse(p.asOf))) return row("prices", "warn", `no price table date.${dflt}`, "update the plugin.");
  const days = Math.floor((nowMs - Date.parse(p.asOf)) / 86_400_000);
  const text = `checked ${short(p.asOf, 10)} (${plural(Math.max(0, days), "day")} ago).${dflt}`;
  if (days > PRICES_MAX_DAYS) return row("prices", "warn", text, `prices over ${PRICES_MAX_DAYS} days old: update the plugin.`);
  return row("prices", dflt ? "warn" : "ok", text, dflt ? "update the plugin for the new model's price." : null);
}

/** One line per session: hashes and ages only, never a path or raw id. */
function sessionsRow(s) {
  if (s.error) return unavailable("sessions", s.error);
  const rows = s.rows.filter(isObj);
  if (!rows.length) return row("sessions", "ok", "no active local sessions.");
  let near = false;
  const more = rows.map((r) => {
    const agents = (Array.isArray(r.agents) ? r.agents : []).filter(isObj).slice(0, 12);
    const list = agents.map((a) => {
      const age = isNum(a.ageMin) ? Math.max(0, Math.round(a.ageMin)) : null;
      const close = age !== null && age >= AGENT_NEAR_MIN;
      if (close) near = true;
      return `${hex(a.hash)} ${age === null ? "?" : longUntil(age)}${close ? " (near the 120 min cut-off)" : ""}`;
    });
    const rate = s.rates && isNum(r.usdPerHour) && r.usdPerHour > 0 ? `, about $${r.usdPerHour.toFixed(2)} an hour` : "";
    const project = typeof r.project === "string" && r.project ? hex(r.project) : "none";
    return `Session ${hex(r.hash)} (project ${project}), seen ${ago(r.ageMin)}${rate}; ${plural(agents.length, "agent")}${list.length ? `: ${list.join(", ")}` : ""}.`;
  });
  const agentCount = rows.reduce((n, r) => n + (Array.isArray(r.agents) ? Math.min(12, r.agents.filter(isObj).length) : 0), 0);
  const text = `${plural(rows.length, "active session")}, ${plural(agentCount, "agent")} running.`;
  if (near) return row("sessions", "warn", text, `an agent older than ${AGENT_CUTOFF_MIN} min stops counting, even if it still runs.`, more);
  return row("sessions", "ok", text, null, more);
}

/** Pure: the report rows ({ name, level: ok|warn|fail, text, fix, more }) from the facts, in check order. */
export function doctorReport(facts) {
  const f = isObj(facts) ? facts : {};
  const checks = [
    ["node", () => nodeRow(f.node)],
    ["platform", () => platformRow(f.platform)],
    ["claude", () => claudeRow(f.claude)],
    ["hooks", () => hooksRow(f.hooks, f.version, f.enabled ?? f.settings?.enabled, f.versions?.plugin ?? null)],
    ["versions", () => versionsRow(f.versions)],
    ["job", () => jobRow(f.job, f.platform?.platform)],
    ["reading", () => readingRow(f.reading)],
    ["locks", () => locksRow(f.locks)],
    ["modes", () => modesRow(f.modes, f.dir)],
    ["settings", () => settingsRow(f.settings)],
    ["pause", () => pauseRow(f.pause)],
    ["records", () => recordsRow(f.records, f.settings?.records)],
    ["cost", () => costRow(f.cost)],
    ["prices", () => pricesRow(f.prices, f.cost, f.nowMs)],
    ["sessions", () => sessionsRow(f.sessions)],
  ];
  // One row that throws says "not available" for that check only.
  return checks.map(([name, make]) => {
    try {
      return make();
    } catch (e) {
      return unavailable(name, short(e instanceof Error ? e.message : e));
    }
  });
}

/** The report as text: a summary line, then one line per check (more lines indented under it). */
export function formatReport(rows, version = VERSION) {
  const count = (l) => rows.filter((r) => r.level === l).length;
  const out = [`model-budget doctor ${version}: ${count("ok")} ok, ${count("warn")} warn, ${count("fail")} fail.`];
  for (const r of rows) {
    const level = LEVELS.includes(r.level) ? r.level : "warn";
    out.push(`${level.padEnd(5)}${r.name}: ${r.text}${r.fix ? ` Fix: ${r.fix}` : ""}`);
    for (const m of r.more ?? []) out.push(`       ${m}`);
  }
  // Each item is one line: any control character, a new line included, becomes a space before the join.
  return out.map((l) => l.replace(/[\u0000-\u001f\u007f]/g, " ")).join("\n");
}

// ---------- --check ----------

/** The default live check: `refresh --force` through budget.mjs (imported late: budget.mjs imports this file). */
async function defaultCheck(ctx, fetch) {
  const b = await import("./budget.mjs");
  const r = await b.refresh(ctx.dir, { force: true, env: ctx.env, ...(fetch ? { fetch } : {}) });
  return { ok: r.ok === true, busy: r.busy === true, error: r.error ?? null, limits: b.loadLimits(ctx.dir) };
}

function checkText(r) {
  if (r.busy) return { out: "Usage check: another check is running. Try again in a minute.", code: 1 };
  if (!r.ok) return { out: `Usage check: failed: ${short(r.error ?? "unknown error", 160)}. Fix: run doctor for the details.`, code: 1 };
  const pct = (w) => (isNum(w?.used) ? `${Math.round(w.used)} %` : "none");
  const l = r.limits ?? {};
  return { out: `Usage check: pass. 5h ${pct(l.five_hour)}, week ${pct(l.seven_day)}, Fable ${pct(l.fable)}.`, code: 0 };
}

/**
 * `doctor`: the report, exit 0 (read-only). `doctor --check`: one forced usage check, then pass or fail
 * and the three window percentages, exit 1 on failure. Never prints the raw usage answer or any token:
 * only the stored percentages and the short error text. `fns` is for tests: any DEFAULT_FNS reader,
 * plus `check(ctx)` or `fetch` (passed to refresh).
 */
export async function doctorCommand(ctx, fns = {}) {
  if ((ctx.args ?? []).includes("--check")) {
    try {
      const r = fns.check ? await fns.check(ctx) : await defaultCheck(ctx, fns.fetch);
      return checkText(r ?? {});
    } catch (e) {
      return checkText({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  try {
    return { out: formatReport(doctorReport(gatherFacts(ctx, fns))), code: 0 };
  } catch (e) {
    return { out: `model-budget doctor ${VERSION}: the report failed (${short(e instanceof Error ? e.message : e)}).`, code: 0 };
  }
}
