// model-budget: the usage fetch. The only network use in this project, and Claude Code makes it.
//
// It starts Claude Code headless and sends one `get_usage` control request: the same data `/usage`
// shows. No prompt is sent and no tokens are used. Claude Code calls Anthropic with its own login, so
// this script never sees or handles a token. Only the three limit windows are kept. The rest of the
// answer is dropped and never logged.

import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, relative, isAbsolute, win32 } from "node:path";
import { holdDrops, windowsFromUsage } from "./core.mjs";
import { readJson, writeAtomic } from "./files.mjs";

export const TIMEOUT_MS = 30_000;
const REQUEST_ID = "model-budget-usage";

const isExec = (p) => {
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const isFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** A variable read case-insensitively, as Windows does (`Path`, `SYSTEMROOT`). */
const envGet = (env, name) => env[name] ?? Object.entries(env).find(([k]) => k.toUpperCase() === name.toUpperCase())?.[1];
const pathOf = (env) => envGet(env, "PATH") ?? "";

/** The only kinds of file we can start on Windows: run directly, or (.cmd, .bat) through cmd.exe. */
const WIN_EXTS = [".com", ".exe", ".bat", ".cmd"];

/**
 * A Windows system program by full path, never a bare name: a bare name is looked up in the working
 * folder first, which may be a project folder holding a file of the same name.
 */
export function systemExe(name, env = process.env) {
  return win32.join(envGet(env, "SystemRoot") || envGet(env, "windir") || "C:\\Windows", "System32", name);
}

/**
 * MODEL_BUDGET_CLAUDE, then PATH, then the usual install places. null when not found.
 * On Windows each PATH folder is tried with the PATHEXT extensions we can start (.com, .exe, .bat,
 * .cmd), then the usual places, then the bare name in each PATH folder, last because it cannot be
 * started (resolveClaude then says so plainly). Windows has
 * no exec bit, so there a plain file is enough. The delimiter follows `platform`, so tests can ask for
 * Windows on any OS.
 */
export function findClaude(env = process.env, home = homedir(), platform = process.platform) {
  if (platform === "win32") {
    const own = envGet(env, "MODEL_BUDGET_CLAUDE");
    if (own) return own;
    const exts = (envGet(env, "PATHEXT") || ".COM;.EXE;.BAT;.CMD").split(";").map((e) => e.toLowerCase()).filter((e) => WIN_EXTS.includes(e));
    const dirs = pathOf(env).split(";").filter(Boolean);
    for (const dir of dirs) for (const e of exts) if (isFile(join(dir, `claude${e}`))) return join(dir, `claude${e}`);
    const profile = envGet(env, "USERPROFILE") || home;
    const appData = envGet(env, "APPDATA") || join(profile, "AppData", "Roaming");
    const localAppData = envGet(env, "LOCALAPPDATA") || join(profile, "AppData", "Local");
    const guesses = [join(profile, ".local", "bin", "claude.exe"), join(appData, "npm", "claude.cmd"), join(localAppData, "Microsoft", "WinGet", "Links", "claude.exe")];
    return guesses.find(isFile) ?? dirs.map((d) => join(d, "claude")).find(isFile) ?? null;
  }
  if (env.MODEL_BUDGET_CLAUDE) return env.MODEL_BUDGET_CLAUDE;
  for (const dir of (env.PATH ?? "").split(":")) if (dir && isExec(join(dir, "claude"))) return join(dir, "claude");
  const guesses = [join(home, ".local", "bin", "claude"), join(home, ".claude", "local", "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude", "/usr/bin/claude"];
  return guesses.find(isExec) ?? null;
}

/**
 * Environment for the child Claude Code:
 * Names are compared in upper case, because Windows treats `Anthropic_Api_Key` as the same variable.
 * - no ANTHROPIC_API_KEY (an API key hides the plan limits);
 * - no CLAUDECODE / CLAUDE_CODE_* (so it does not think it is nested inside the calling session),
 *   except CLAUDE_CODE_OAUTH_TOKEN, which some users log in with;
 * - telemetry, error reporting and the auto-updater off.
 */
export function childEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    const K = k.toUpperCase();
    if (v === undefined || K === "ANTHROPIC_API_KEY" || K === "CLAUDECODE" || (K.startsWith("CLAUDE_CODE_") && K !== "CLAUDE_CODE_OAUTH_TOKEN")) continue;
    out[k] = v;
  }
  out.DISABLE_TELEMETRY = "1";
  out.DISABLE_ERROR_REPORTING = "1";
  out.DISABLE_AUTOUPDATER = "1";
  return out;
}

export const CLAUDE_ARGS = [
  "-p",
  "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
  // No settings, hooks, plugins or MCP servers load (so this plugin's own hook does not run again),
  // and no transcript is saved. (--bare cannot be used: it skips the subscription login.)
  "--setting-sources", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--no-session-persistence",
];

/** The config folder, as budget.mjs works it out (not imported from there: that would be a cycle). */
const defaultDir = (env) => env.MODEL_BUDGET_DIR || join(homedir(), ".config", "model-budget");

/**
 * How to start Claude Code: the command, its arguments and the spawn options. `how` is the
 * `resolveClaude` answer. On the cmd.exe route the inline MCP JSON (which holds `"`) is swapped for
 * the path of `empty-mcp.json` in the config folder, written only then.
 */
export function spawnPlan(how, { dir } = {}) {
  if (!how.viaCmd) return { cmd: how.cmd, args: [...how.prefix, ...CLAUDE_ARGS], options: {} };
  const mcp = join(dir, "empty-mcp.json");
  writeAtomic(mcp, { mcpServers: {} }, { compact: true });
  const args = CLAUDE_ARGS.map((a, i) => (CLAUDE_ARGS[i - 1] === "--mcp-config" ? mcp : a));
  // The program is always quoted: unquoted, cmd.exe reads a leading `/` (C:/x/claude.cmd) as a switch.
  return { cmd: how.cmd, args: [...how.prefix, `"${cmdLine([how.viaCmd, ...args], { quoteFirst: true })}"`], options: { windowsVerbatimArguments: true } };
}

/** Stop the child. On Windows `kill` stops only the first process (cmd.exe or a shim), so taskkill /T takes the tree. */
function stopChild(child, platform) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (platform === "win32" && child.pid) {
    try {
      // taskkill first (killing the parent first would break /T); child.kill() if it cannot do it.
      const fallback = () => {
        try {
          child.kill();
        } catch {}
      };
      const k = spawn(systemExe("taskkill.exe"), ["/pid", String(child.pid), "/T", "/F"], { cwd: tmpdir(), stdio: "ignore", windowsHide: true });
      k.on("error", fallback);
      k.on("exit", (code) => code !== 0 && fallback());
      return;
    } catch {}
  }
  try {
    child.kill();
  } catch {}
}

/**
 * `response.rate_limits` from Claude Code's answer to get_usage. Throws with a short reason.
 * `claude` is a path (worked out with `resolveClaude`) or a ready `{ cmd, prefix }`.
 */
export function askClaude(claude, { timeoutMs = TIMEOUT_MS, env = process.env, dir = defaultDir(env), platform = process.platform } = {}) {
  return new Promise((resolve, reject) => {
    let done = false;
    let buf = "";
    let child;
    const where = typeof claude === "string" ? claude : claude?.viaCmd ?? claude?.cmd;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (child) stopChild(child, platform);
      err ? reject(err) : resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`Claude Code did not answer within ${timeoutMs / 1000} s`)), timeoutMs);
    const notFound = () => new Error(`could not find the claude command at ${where} (set MODEL_BUDGET_CLAUDE to its full path)`);
    // Windows: Node refuses a missing .cmd or .bat with EINVAL rather than ENOENT, so check those first.
    if (typeof claude === "string" && platform === "win32" && /\.(cmd|bat)$/i.test(claude) && !isFile(claude)) return finish(notFound());
    try {
      const plan = spawnPlan(typeof claude === "string" ? resolveClaude(claude, platform) : claude, { dir });
      child = spawn(plan.cmd, plan.args, { cwd: tmpdir(), env: childEnv(env), stdio: ["pipe", "pipe", "ignore"], windowsHide: true, ...plan.options });
    } catch (e) {
      return finish(new Error(`could not start Claude Code: ${String(e.message).slice(0, 160)}`));
    }
    child.on("error", (e) => finish(e.code === "ENOENT" ? notFound() : new Error(`could not start Claude Code: ${e.code ?? e.message}`)));
    child.on("close", (code) => finish(new Error(`Claude Code exited without an answer (code ${code})`)));
    child.stdin.on("error", () => {});
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg?.type !== "control_response" || msg.response?.request_id !== REQUEST_ID) continue;
        if (msg.response.subtype !== "success") return finish(new Error(`Claude Code refused get_usage: ${String(msg.response.error ?? "unknown error").slice(0, 120)}`));
        const r = msg.response.response;
        if (r?.rate_limits_available === false) return finish(new Error("no plan limits for this login (API key or no subscription)"));
        return finish(null, r?.rate_limits);
      }
    });
    child.stdin.write(`${JSON.stringify({ type: "control_request", request_id: REQUEST_ID, request: { subtype: "get_usage" } })}\n`);
  });
}

/** One check. Returns the new limits file content; on failure keeps the last windows and sets last_error. */
export async function fetchLimits(prev, { claude, now = () => Date.now(), ask = askClaude } = {}) {
  const empty = { version: 1, fetched_at: null, five_hour: null, seven_day: null, fable: null, last_error: null };
  try {
    if (!claude) throw new Error("could not find the claude command (set MODEL_BUDGET_CLAUDE to its full path)");
    const windows = windowsFromUsage(await ask(claude), prev);
    if (!windows) throw new Error("Claude Code answered without any plan limits");
    const at = new Date(now()).toISOString();
    // When the Fable window was carried over from the previous answer, keep its own age.
    const carried = windows.fable !== null && windows.fable === prev?.fable;
    const fable_fetched_at = windows.fable === null ? null : carried ? prev.fable_fetched_at ?? prev.fetched_at : at;
    // A big drop waits for the next reading (holdDrops). Which windows pace moved tighter carries over.
    const file = holdDrops(prev, { version: 1, fetched_at: at, fable_fetched_at, ...windows, last_error: null }, now());
    if (prev?.paced) file.paced = prev.paced;
    if (prev?.spare) file.spare = prev.spare;
    return { ok: true, file };
  } catch (e) {
    // Count failures in a row, so a lasting problem is reported even when prompts are far apart.
    const count = (prev?.last_error && !(Date.parse(prev.last_error.at) < Date.parse(prev.fetched_at ?? 0)) ? prev.last_error.count ?? 1 : 0) + 1;
    return { ok: false, file: { ...(prev ?? empty), last_error: { at: new Date(now()).toISOString(), message: String(e.message).slice(0, 300), count } } };
  }
}

// ---------- Windows: how to start claude without a shell ----------

const PKG = join("@anthropic-ai", "claude-code");

/**
 * The npm package entry beside an npm shim, or null. A global install has the shim in the npm folder
 * and the package in its node_modules; a project install has the shim in node_modules/.bin.
 */
function npmEntry(shim) {
  for (const pkgDir of [join(dirname(shim), "node_modules", PKG), join(dirname(shim), "..", PKG)]) {
    const r = readJson(join(pkgDir, "package.json"));
    const bin = r.value?.bin;
    const rel = typeof bin === "string" ? bin : bin?.claude;
    if (typeof rel !== "string" || !rel) continue;
    const entry = join(pkgDir, rel);
    const inside = relative(pkgDir, entry);
    if (!inside || inside.startsWith("..") || isAbsolute(inside)) continue;
    if (isFile(entry)) return entry;
  }
  return null;
}

/**
 * `{ cmd, prefix }`: how to start the claude found at `path` without a shell.
 * - Not Windows, an `.exe` or `.com`, or a path that is not there (so spawn says ENOENT): run it directly.
 * - `.cmd` or `.bat` (the npm shim): run the package entry beside it. A `.js`, `.cjs` or `.mjs` entry runs
 *   through this node; anything else (2.1.301 ships `bin/claude.exe`) is spawned itself.
 * - A `.cmd` or `.bat` with no entry found: `cmd.exe /d /s /c` with `cmdLine`, marked `viaCmd` (the path
 *   to run). Node will not spawn a `.cmd` or `.bat` without a shell. cmd.exe by full path (ComSpec,
 *   else System32), never by bare name.
 * - Anything else (no extension, .ps1, .js and so on) cannot be started this way: it throws, naming
 *   MODEL_BUDGET_CLAUDE.
 */
export function resolveClaude(path, platform = process.platform) {
  const direct = { cmd: path, prefix: [] };
  if (platform !== "win32" || typeof path !== "string" || !isFile(path)) return direct;
  const ext = extname(path).toLowerCase();
  if (ext === ".exe" || ext === ".com") return direct;
  if (ext === ".cmd" || ext === ".bat") {
    const entry = npmEntry(path);
    if (entry) return /\.(c|m)?js$/i.test(entry) ? { cmd: process.execPath, prefix: [entry] } : { cmd: entry, prefix: [] };
  }
  if (ext !== ".cmd" && ext !== ".bat") throw new Error(`cannot start ${path} on Windows (set MODEL_BUDGET_CLAUDE to the full path of claude.exe)`);
  const comspec = envGet(process.env, "ComSpec");
  return { cmd: comspec && win32.isAbsolute(comspec) ? comspec : systemExe("cmd.exe"), prefix: ["/d", "/s", "/c"], viaCmd: path };
}

/** Characters cmd.exe would act on, even inside quotes. */
const CMD_UNSAFE = /[%^&|<>!"\r\n]/;

/**
 * One cmd.exe command line from the arguments: `""` for an empty one, quotes around any with a space
 * or other special character (and around the first with `quoteFirst`). Trailing backslashes inside
 * quotes are doubled, so they cannot escape the closing quote. Refuses an argument cmd.exe could act
 * on, naming MODEL_BUDGET_CLAUDE, because the way out is to point that at claude.exe or the package entry.
 */
export function cmdLine(args, { quoteFirst = false } = {}) {
  return args
    .map((a, i) => {
      const s = String(a);
      if (CMD_UNSAFE.test(s)) throw new Error(`cannot pass ${JSON.stringify(s.slice(0, 40))} through cmd.exe (set MODEL_BUDGET_CLAUDE to the full path of claude.exe)`);
      if (/^[\w\-.:\\/]+$/.test(s) && !(quoteFirst && i === 0)) return s;
      return `"${s.replace(/(\\+)$/, "$1$1")}"`;
    })
    .join(" ");
}
