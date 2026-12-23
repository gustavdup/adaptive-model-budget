// The 1.4.0 command table: routing, argument refusal, hook commands that fail open, hook-entry.mjs,
// fixture mode, the module handlers in try/catch, OWN_FILES and the MODEL_BUDGET_NO_JOB guard.
// Temp folders only; every child process runs under safeEnv.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOOK_COMMANDS, OWN_FILES, SAFE_FALLBACK, agentHook, dropTemps, hook, refresh } from "../skills/agent-budget/scripts/budget.mjs";
import { buildBudget, resolveConfig } from "../skills/agent-budget/scripts/core.mjs";
import { projectSlug } from "../skills/agent-budget/scripts/files.mjs";
import { jobStatus } from "../skills/agent-budget/scripts/job.mjs";
import { safeEnv, tempDir } from "./safe-env.mjs";

const SCRIPTS = fileURLToPath(new URL("../skills/agent-budget/scripts/", import.meta.url));
const BUDGET = join(SCRIPTS, "budget.mjs");
const ENTRY = join(SCRIPTS, "hook-entry.mjs");
const posix = process.platform !== "win32";
const tmp = () => realpathSync(tempDir());
const run = (script, dir, args, { env = {}, cwd, input = "" } = {}) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv(dir, { MODEL_BUDGET_NO_JOB: "1", ...env }), cwd: cwd ?? tmp(), input });
const cli = (dir, ...args) => run(BUDGET, dir, args);

const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
/** A fresh reading, so the hook starts no background refresh. */
function freshDir() {
  const dir = tmp();
  writeFileSync(join(dir, "limits.json"), JSON.stringify({ version: 1, fetched_at: iso(NOW - 60_000), five_hour: { used: 40, resets_at: iso(NOW + 100 * 60_000) }, seven_day: { used: 20, resets_at: iso(NOW + 3 * 86_400_000) }, fable: null, last_error: null }));
  return dir;
}

// ---------- argument refusal ----------

test("every new command refuses extra arguments, before any handler runs", () => {
  const dir = tmp();
  for (const args of [["pause", "off", "x"], ["pause", "on", "x"], ["doctor", "show"], ["doctor", "--check", "x"], ["progress-dir", "x"], ["cost", "x"], ["records", "init", "x"], ["records", "status", "x"]]) {
    const r = cli(dir, ...args);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, /unexpected argument "(x|show)"/, args.join(" "));
    assert.equal(r.stdout, "", args.join(" "));
  }
  assert.deepEqual(readdirSync(dir), [], "nothing written");
});

test("pause and records take only their fixed forms", () => {
  const dir = tmp();
  for (const [args, re] of [[["pause"], /pause takes on or off/], [["pause", "maybe"], /pause takes on or off/], [["records"], /records takes init or status/], [["records", "list"], /records takes init or status/]]) {
    const r = cli(dir, ...args);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, re);
  }
});

test("the new user commands reach their handlers (stubs fail with exit 1, nothing printed)", () => {
  // Once a handler is built this test still holds for the routing: no "unknown command" and no refusal.
  const dir = tmp();
  for (const args of [["cost"], ["pause", "on"], ["pause", "off"], ["records", "init"], ["records", "status"], ["doctor"], ["doctor", "--check"]]) {
    const r = cli(dir, ...args);
    assert.doesNotMatch(r.stderr, /unknown command|unexpected argument|takes /, args.join(" "));
  }
});

test("the unknown-command message names the new commands", () => {
  const r = cli(tmp(), "nope");
  assert.equal(r.status, 1);
  for (const c of ["progress-dir", "cost", "pause", "records", "doctor", "agent-start", "agent-stop", "session-start", "pre-compact"]) assert.ok(r.stderr.includes(c), c);
});

// ---------- hook commands fail open ----------

test("the new hook commands exit 0 and print nothing, also with bad input or extra arguments", () => {
  const dir = freshDir();
  for (const cmd of ["agent-start", "agent-stop", "session-start", "pre-compact"]) {
    for (const [args, input] of [[[cmd], '{"session_id":"s1","agent_id":"a1","cwd":"/tmp"}'], [[cmd], "not json"], [[cmd], ""], [[cmd, "x"], "{}"]]) {
      for (const script of [BUDGET, ENTRY]) {
        const r = run(script, dir, args, { input });
        assert.equal(r.status, 0, `${script} ${args.join(" ")}`);
        // agent-start speaks only while a pause is on, agent-stop never. The other two print nothing
        // today; once built they may print their own text, but never an error.
        if (cmd === "agent-start" || cmd === "agent-stop" || args.length > 1) assert.equal(r.stdout, "", `${script} ${args.join(" ")}`);
        assert.doesNotMatch(r.stdout + r.stderr, /not built|Error|model-budget:/, `${script} ${args.join(" ")}`);
      }
    }
  }
});

test("hook-entry.mjs runs the real hook and agent hook", () => {
  const dir = freshDir();
  const viaEntry = run(ENTRY, dir, ["hook"]);
  const direct = run(BUDGET, dir, ["hook"]);
  assert.equal(viaEntry.status, 0);
  assert.match(viaEntry.stdout, /^Budget: 5h 40% open/);
  assert.equal(viaEntry.stdout, direct.stdout);
  assert.equal(viaEntry.stdout.trim().split("\n").length, 1);
  assert.deepEqual([run(ENTRY, dir, ["agent-hook"]).status, run(ENTRY, dir, ["agent-hook"]).stdout], [0, ""]);
  const extra = run(ENTRY, dir, ["hook", "x"]);
  assert.deepEqual([extra.status, extra.stdout], [0, `${SAFE_FALLBACK}\n`], "an extra argument is refused, and the hook still prints one line");
});

test("hook-entry.mjs prints the safe fallback when budget.mjs fails to import", () => {
  const dir = tmp();
  const scripts = tmp();
  copyFileSync(ENTRY, join(scripts, "hook-entry.mjs"));
  for (const broken of ["export const x = ;\n", 'throw new Error("broken");\n', 'import "./missing.mjs";\n']) {
    writeFileSync(join(scripts, "budget.mjs"), broken);
    const h = run(join(scripts, "hook-entry.mjs"), dir, ["hook"]);
    assert.deepEqual([h.status, h.stdout], [0, `${SAFE_FALLBACK}\n`]);
    for (const cmd of ["agent-hook", "agent-start", "agent-stop", "session-start", "pre-compact"]) {
      const r = run(join(scripts, "hook-entry.mjs"), dir, [cmd], { input: "{}" });
      assert.deepEqual([r.status, r.stdout], [0, ""], cmd);
    }
  }
  assert.deepEqual(readdirSync(dir), []);
});

test("the entry's SAFE_FALLBACK copy equals budget.mjs's", () => {
  const text = readFileSync(ENTRY, "utf8");
  const m = /^const SAFE_FALLBACK = "([^"]*)";$/m.exec(text);
  assert.ok(m, "hook-entry.mjs has its own SAFE_FALLBACK literal");
  assert.equal(m[1], SAFE_FALLBACK);
  assert.doesNotMatch(text, /^import /m, "only dynamic imports in the entry");
});

test("hook-entry.mjs runs only the six hook commands, and its list equals budget.mjs's", () => {
  const text = readFileSync(ENTRY, "utf8");
  const m = /^const HOOK_COMMANDS = (\[[^\]]*\]);$/m.exec(text);
  assert.ok(m, "hook-entry.mjs has its own HOOK_COMMANDS literal");
  assert.deepEqual(JSON.parse(m[1]), HOOK_COMMANDS);
  const dir = tmp();
  for (const args of [["uninstall", "--yes"], ["config", "set", "pace=off"], ["config", "init"], ["refresh", "--force"]]) {
    const r = run(ENTRY, dir, args);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""], args.join(" "));
  }
  assert.deepEqual(readdirSync(dir), [], "nothing written");
});

test("hook-entry.mjs exits 0 silently on a late throw in budget.mjs", () => {
  const dir = tmp();
  const scripts = tmp();
  copyFileSync(ENTRY, join(scripts, "hook-entry.mjs"));
  writeFileSync(join(scripts, "budget.mjs"), 'export async function main() { setTimeout(() => { throw new Error("late"); }, 20); Promise.reject(new Error("x")); await new Promise((r) => setTimeout(r, 200)); }\n');
  const h = run(join(scripts, "hook-entry.mjs"), dir, ["hook"]);
  assert.deepEqual([h.status, h.stdout, h.stderr], [0, `${SAFE_FALLBACK}\n`, ""]);
  const a = run(join(scripts, "hook-entry.mjs"), dir, ["agent-stop"], { input: "{}" });
  assert.deepEqual([a.status, a.stdout, a.stderr], [0, "", ""]);
});

test("a late error once budget.main has taken over prints the fallback once, not twice (W3.3 m3)", async () => {
  const dir = freshDir();
  const pre = join(tmp(), "late.cjs");
  writeFileSync(pre, 'setTimeout(() => { throw new Error("late"); }, 150);\n');
  // stdin stays open, so the hook is still waiting for its input when the error comes.
  const child = spawn(process.execPath, [ENTRY, "hook"], { env: safeEnv(dir, { NODE_OPTIONS: `--require ${JSON.stringify(pre)}` }), cwd: tmp(), stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  const code = await new Promise((res) => child.on("exit", res));
  child.stdin.destroy();
  assert.deepEqual([code, out, err], [0, `${SAFE_FALLBACK}\n`, ""]);
});

// ---------- fixture mode ----------

test("fixture mode: an unknown name prints the fixed line and writes nothing", () => {
  const parent = tmp();
  const dir = join(parent, "model-budget");
  for (const name of ["nope", "", "constructor", "__proto__", "open\nBudget: injected", "x".repeat(300)]) {
    const r = run(ENTRY, dir, ["hook"], { env: { EVAL_MODEL_BUDGET_FIXTURE: name } });
    assert.deepEqual([r.status, r.stdout], [0, "Budget: unknown test fixture.\n"], JSON.stringify(name));
  }
  for (const cmd of ["agent-hook", "agent-start", "agent-stop", "session-start", "pre-compact"]) {
    const r = run(ENTRY, dir, [cmd], { env: { EVAL_MODEL_BUDGET_FIXTURE: "nope" }, input: '{"agent_id":"a"}' });
    assert.deepEqual([r.status, r.stdout], [0, ""], cmd);
  }
  assert.equal(existsSync(dir), false, "the config folder is never made");
  assert.deepEqual(readdirSync(parent), []);
});

test("fixture mode never reaches the real folder, even with a reading there", () => {
  const dir = freshDir();
  const before = readdirSync(dir).sort();
  const r = run(ENTRY, dir, ["hook"], { env: { EVAL_MODEL_BUDGET_FIXTURE: "open" } });
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stdout, /5h 40%/, "the real reading is not used");
  assert.deepEqual(readdirSync(dir).sort(), before);
});

test("fixture mode in the CLI: check prints the fixture line; no command reads, writes or fetches (W3.3 m6)", () => {
  const parent = tmp();
  const dir = join(parent, "model-budget");
  const cwd = tmp();
  mkdirSync(join(cwd, ".git"));
  const env = { EVAL_MODEL_BUDGET_FIXTURE: "open" };
  const entry = run(ENTRY, dir, ["hook"], { env });
  for (const args of [["check"], []]) {
    const r = run(BUDGET, dir, args, { env, cwd });
    assert.deepEqual([r.status, r.stdout], [0, entry.stdout], args.join(" ") || "(none)");
  }
  assert.match(entry.stdout, /^Budget: /);
  for (const args of [["refresh", "--force"], ["pause", "on"], ["progress-dir"], ["config", "set", "pace=off"], ["config", "init"], ["show"], ["doctor", "--check"], ["records", "init"], ["uninstall", "--yes"], ["job", "on"], ["cost"]]) {
    const r = run(BUDGET, dir, args, { env, cwd });
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, "Budget test fixture mode: this command does nothing here.\n", ""], args.join(" "));
  }
  const bad = run(BUDGET, dir, ["check"], { env: { EVAL_MODEL_BUDGET_FIXTURE: "nope" }, cwd });
  assert.deepEqual([bad.status, bad.stdout], [0, "Budget: unknown test fixture.\n"]);
  assert.deepEqual(readdirSync(parent), [], "the config folder is never made");
  assert.deepEqual(readdirSync(cwd), [".git"], "no .session folder");
});

// ---------- progress-dir ----------

test("progress-dir prints the checkpoint folder, in a repo and outside one", () => {
  const dir = join(tmp(), "cfg");
  const loose = tmp();
  let r = run(BUDGET, dir, ["progress-dir"], { cwd: loose });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), join(dir, "progress", projectSlug(loose)));
  assert.ok(existsSync(r.stdout.trim()));

  const repo = tmp();
  mkdirSync(join(repo, ".git", "info"), { recursive: true });
  mkdirSync(join(repo, "src"));
  r = run(BUDGET, dir, ["progress-dir"], { cwd: join(repo, "src") });
  assert.equal(r.stdout.trim(), join(repo, ".session", "agents"));
  assert.match(readFileSync(join(repo, ".git", "info", "exclude"), "utf8"), /^\.session\/$/m);
});

// ---------- handlers, in process ----------

const fake = (log, { extra, throws = false } = {}) => ({
  onHook(ctx) {
    log.push(["onHook", Object.keys(ctx).sort().join(",")]);
    if (throws) throw new Error("not built");
    return { extra, said: (flags) => log.push(["said", flags]) };
  },
  async onRefresh(ctx) {
    log.push(["onRefresh", Object.keys(ctx).sort().join(","), ctx.ok, ctx.prev?.five_hour?.used ?? null]);
    if (throws) throw new Error("not built");
  },
});
const CTX_KEYS = "args,cfg,cwd,dir,env,history,input,limits,nowMs,others,platform";

test("hook calls each module's onHook with the handler context, then its said", () => {
  const dir = freshDir();
  const plain = hook(dir, { nowMs: NOW, spawnRefresh: () => assert.fail("no refresh"), modules: [] });
  const log = [];
  const line = hook(dir, { nowMs: NOW, spawnRefresh: () => assert.fail("no refresh"), modules: [fake(log, { throws: true }), fake(log, { extra: { others: null, junk: 1 } })] });
  assert.equal(line, plain, "with empty slots the line is as in 1.3.0");
  assert.deepEqual(log, [["onHook", CTX_KEYS], ["onHook", CTX_KEYS], ["said", { nudge: false, resume: false }]]);
});

test("with the budget off, no module runs", () => {
  const dir = freshDir();
  writeFileSync(join(dir, "config.json"), JSON.stringify({ enabled: "off" }));
  const log = [];
  hook(dir, { nowMs: NOW, spawnRefresh: () => {}, modules: [fake(log)] });
  assert.equal(agentHook(dir, { nowMs: NOW, spawnRefresh: () => {}, modules: [fake(log)] }), "");
  assert.deepEqual(log, []);
});

test("refresh calls each module's onRefresh under the lock, with prev and ok", async () => {
  const dir = tmp();
  writeFileSync(join(dir, "limits.json"), JSON.stringify({ version: 1, fetched_at: iso(NOW - 3_600_000), five_hour: { used: 30, resets_at: iso(NOW + 100 * 60_000) }, seven_day: null, fable: null, last_error: null }));
  const log = [];
  let locked = null;
  const spy = { async onRefresh() { locked = existsSync(join(dir, "refresh.lock")); } };
  const fetch = async () => ({ ok: true, file: { version: 1, fetched_at: iso(NOW), five_hour: { used: 35, resets_at: iso(NOW + 100 * 60_000) }, seven_day: null, fable: null, last_error: null } });
  const r = await refresh(dir, { env: safeEnv(dir), force: true, now: () => NOW, fetch, modules: [fake(log, { throws: true }), spy, fake(log)] });
  assert.equal(r.ok, true);
  assert.equal(locked, true);
  assert.deepEqual(log, [["onRefresh", `${CTX_KEYS},ok,prev`.split(",").sort().join(","), true, 30], ["onRefresh", `${CTX_KEYS},ok,prev`.split(",").sort().join(","), true, 30]]);
  assert.equal(existsSync(join(dir, "refresh.lock")), false);
});

test("buildBudget takes extra and returns said; empty or null slots change nothing", () => {
  const limits = { version: 1, fetched_at: iso(NOW - 60_000), five_hour: { used: 96, resets_at: iso(NOW + 200 * 60_000) }, seven_day: { used: 20, resets_at: iso(NOW + 3 * 86_400_000) }, fable: null, last_error: null };
  const cfg = resolveConfig(null);
  const a = buildBudget(limits, cfg, NOW);
  for (const extra of [{}, null, { others: null, context: null }, { others: { sessions: 0, agents: 0 } }]) assert.equal(buildBudget(limits, cfg, NOW, null, extra).line, a.line);
  // A full extra is accepted (what it shows is W1.1's), and said keeps its shape.
  const b = buildBudget(limits, cfg, NOW, null, { others: { sessions: 2, agents: 3 }, pause: { flagged: true, used: 96, wake: "14:07", answer: null }, context: { used: 68, due: true }, slotsFor: () => 4 });
  assert.equal(typeof b.line, "string");
  assert.ok(b.line.length <= 600);
  for (const s of [a.said, b.said, buildBudget(limits, resolveConfig({ enabled: "off" }), NOW).said]) {
    assert.deepEqual(Object.keys(s).sort(), ["nudge", "resume"]);
    for (const v of Object.values(s)) assert.equal(typeof v, "boolean");
  }
  assert.deepEqual(a.said, { nudge: false, resume: false });
});

test("the hooks never depend on the process folder", { skip: process.platform === "win32" && "Windows cannot remove a process's current folder" }, () => {
  // A session's folder can vanish (a removed worktree): the line must not change.
  const dir = freshDir();
  const want = hook(dir, { nowMs: NOW, spawnRefresh: () => {} });
  const gone = join(tmp(), "gone");
  mkdirSync(gone);
  const r = spawnSync(process.execPath, ["-e", `process.chdir(${JSON.stringify(gone)}); require("node:fs").rmSync(${JSON.stringify(gone)}, { recursive: true }); import(${JSON.stringify(new URL("../skills/agent-budget/scripts/budget.mjs", import.meta.url).href)}).then((m) => { console.log(m.hook(process.env.MODEL_BUDGET_DIR, { nowMs: ${NOW}, spawnRefresh: () => {} })); console.log(m.agentHook(process.env.MODEL_BUDGET_DIR, { nowMs: ${NOW}, spawnRefresh: () => {} }) === "" ? "quiet" : "spoke"); });`], { encoding: "utf8", env: safeEnv(dir, { MODEL_BUDGET_NO_JOB: "1" }) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.split("\n")[0], want);
});

// ---------- files and the job guard ----------

test("OWN_FILES lists every 1.4.0 file, and uninstall removes them", () => {
  const files = ["agents.log", "costs.json", "pause.json", "grace.json", "records.json", "seen.json", "sessions.json", "sessions.lock", "empty-mcp.json", "progress"];
  for (const f of files) assert.ok(OWN_FILES.includes(f), f);
  const dir = tmp();
  for (const f of files.filter((f) => f !== "progress")) writeFileSync(join(dir, f), "{}");
  mkdirSync(join(dir, "progress", "x-12345678"), { recursive: true });
  writeFileSync(join(dir, "grace.json.4242.tmp"), "{"); // left by a killed run (W3.3 m11)
  const r = cli(dir, "uninstall", "--yes");
  assert.equal(r.status, 0);
  assert.equal(existsSync(dir), false);
});

test("dropTemps removes our own old temp files only (W3.3 m11)", () => {
  const dir = tmp();
  const names = ["limits.json.12.tmp", "grace.json.99.tmp", "costs.json.7.tmp", "other.json.12.tmp", "limits.json.tmp", "notes.txt"];
  for (const n of names) writeFileSync(join(dir, n), "x");
  const old = new Date(Date.now() - 2 * 3_600_000);
  for (const n of names.filter((n) => n !== "costs.json.7.tmp")) utimesSync(join(dir, n), old, old);
  dropTemps(dir);
  assert.deepEqual(readdirSync(dir).sort(), ["costs.json.7.tmp", "limits.json.tmp", "notes.txt", "other.json.12.tmp"], "a fresh one (a live writer) stays");
  dropTemps(dir, 0, Date.now() + 60_000); // a clock ahead, so a just-written file counts as old
  assert.deepEqual(readdirSync(dir).sort(), ["limits.json.tmp", "notes.txt", "other.json.12.tmp"]);
});

test("dropTemps with no age (uninstall) removes a same-millisecond and a future-dated temp file (W5.1 m3)", () => {
  const dir = tmp();
  writeFileSync(join(dir, "grace.json.1.tmp"), "x");
  writeFileSync(join(dir, "limits.json.2.tmp"), "x");
  const ahead = new Date(Date.now() + 5 * 60_000);
  utimesSync(join(dir, "limits.json.2.tmp"), ahead, ahead);
  dropTemps(dir, 0, 0); // a clock at 0: every file is "in the future"
  assert.deepEqual(readdirSync(dir), []);
});

test("HOOK_COMMANDS names every hook command", () => {
  assert.deepEqual(HOOK_COMMANDS, ["hook", "agent-hook", "agent-start", "agent-stop", "session-start", "pre-compact"]);
});

test("MODEL_BUDGET_NO_JOB: job.mjs starts no process at all", { skip: !posix }, () => {
  const bin = tmp();
  const mark = join(bin, "ran");
  writeFileSync(join(bin, "crontab"), `#!/bin/sh\necho x > '${mark}'\necho "no crontab for you" >&2\nexit 1\n`);
  chmodSync(join(bin, "crontab"), 0o755);
  const saved = { PATH: process.env.PATH, NO_JOB: process.env.MODEL_BUDGET_NO_JOB };
  try {
    process.env.PATH = bin;
    process.env.MODEL_BUDGET_NO_JOB = "1";
    assert.equal(jobStatus({ platform: "linux", home: tmp() }), "off");
    assert.equal(existsSync(mark), false, "crontab was not started");
    delete process.env.MODEL_BUDGET_NO_JOB;
    assert.equal(jobStatus({ platform: "linux", home: tmp() }), "off");
    assert.equal(existsSync(mark), true, "without the guard the fake crontab runs");
  } finally {
    process.env.PATH = saved.PATH;
    if (saved.NO_JOB === undefined) delete process.env.MODEL_BUDGET_NO_JOB;
    else process.env.MODEL_BUDGET_NO_JOB = saved.NO_JOB;
  }
});
