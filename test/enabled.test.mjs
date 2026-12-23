// Tests for the enabled setting: the user can switch the whole model budget off without uninstalling.
import { test } from "node:test";
import assert from "node:assert/strict";
import { safeEnv, tempDir } from "./safe-env.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { OFF_LINE, buildBudget, fullConfig, resolveConfig } from "../skills/agent-budget/scripts/core.mjs";
import { agentHook, applySettings, hook, refresh, showText, writeAtomic } from "../skills/agent-budget/scripts/budget.mjs";

const MIN = 60_000;
const H = 60;
const D = 24 * H;
const NOW = Date.parse("2026-12-10T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const winAt = (t) => (used, inMin) => ({ used, resets_at: iso(t + inMin * MIN) });
const limitsAt = (t, ageMin = 1, over = {}) => {
  const w = winAt(t);
  return { version: 1, fetched_at: iso(t - ageMin * MIN), fable_fetched_at: iso(t - ageMin * MIN), five_hour: w(20, 3 * H), seven_day: w(20, 4 * D), fable: w(20, 4 * D), last_error: null, ...over };
};
const off = resolveConfig({ enabled: "off" });
const SCRIPT = join(fileURLToPath(new URL("../skills/agent-budget/scripts/", import.meta.url)), "budget.mjs");
const cli = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv(dir) });
const tmp = () => tempDir("model-budget-test-");
const switchOff = (dir) => writeAtomic(join(dir, "config.json"), fullConfig(off));
/** A fresh lock stands in for a check that is already running, so no CLI call starts a detached refresh. */
const holdLock = (dir) => writeFileSync(join(dir, "refresh.lock"), "held by the test\n");

// ---------- the setting ----------

test("enabled is on by default, takes off, and falls back to on for a bad value", () => {
  assert.equal(resolveConfig(null).enabled, "on");
  assert.equal(resolveConfig("nope").enabled, "on");
  assert.deepEqual([off.enabled, off.problems], ["off", []]);
  const bad = resolveConfig({ enabled: "maybe" });
  assert.equal(bad.enabled, "on");
  assert.deepEqual(bad.problems, ["enabled must be on or off"]);
});

test("fullConfig writes enabled first, after the help", () => {
  const f = fullConfig(off);
  assert.deepEqual(Object.keys(f).slice(0, 3), ["_help", "enabled", "thresholds"]);
  assert.equal(f.enabled, "off");
  assert.equal(fullConfig({ ...resolveConfig(null), enabled: undefined }).enabled, "on");
  assert.ok(f._help.some((s) => s.startsWith("enabled: on or off.")));
});

test("config set enabled takes on or off and refuses anything else", () => {
  assert.equal(applySettings({}, ["enabled=off"]).enabled, "off");
  assert.equal(applySettings({ enabled: "off" }, ["enabled=on"]).enabled, "on");
  assert.throws(() => applySettings({}, ["enabled=no"]), /enabled must be on or off/);
  assert.throws(() => applySettings({}, ["colour=blue"]), /enabled, delegate/);
});

// ---------- the budget when off ----------

test("with the budget off, the line is the off line, with a fresh reading, a stale one, or none", () => {
  for (const limits of [limitsAt(NOW), limitsAt(NOW, 90), null, limitsAt(NOW, 1, { five_hour: winAt(NOW)(100, 3 * H) })]) {
    const b = buildBudget(limits, off, NOW);
    assert.equal(b.line, OFF_LINE);
    assert.equal(b.status, "off");
    assert.equal(b.alert, false);
    assert.equal(b.care, "");
    assert.equal(b.pace_source, "off");
    assert.deepEqual([b.roles, b.effort, b.five_hour, b.seven_day, b.fable, b.day], [null, null, null, null, null, null]);
  }
  assert.equal(OFF_LINE, "Budget: off. The user switched the model budget off: pick models and effort as you normally would, and do not run the budget script.");
});

test("the hook prints the off line and starts no refresh, even with an old reading or none", () => {
  for (const age of [90, null]) {
    const dir = tmp();
    switchOff(dir);
    if (age) writeAtomic(join(dir, "limits.json"), limitsAt(NOW, age));
    let spawned = 0;
    assert.equal(hook(dir, { nowMs: NOW, spawnRefresh: () => spawned++, sourceDir: dir }), OFF_LINE);
    assert.equal(spawned, 0);
  }
});

test("the agent hook says nothing and starts no refresh, even with the 5h window nearly out", () => {
  const dir = tmp();
  switchOff(dir);
  writeAtomic(join(dir, "limits.json"), limitsAt(NOW, 20, { five_hour: winAt(NOW)(95, 3 * H), fable: null }));
  // An earlier care key must not turn into a "care has ended" note.
  writeAtomic(join(dir, "agent-hook.json"), { key: "out/far/ x", at: iso(NOW - MIN) });
  let spawned = 0;
  assert.equal(agentHook(dir, { nowMs: NOW, spawnRefresh: () => spawned++ }), "");
  assert.equal(spawned, 0);
});

test("refresh without force makes no fetch while off; with force it fetches and stores as usual", async () => {
  const dir = tmp();
  switchOff(dir);
  let calls = 0;
  const t = Date.now();
  const fake = async () => (calls++, { ok: true, file: limitsAt(t, 0, { seven_day: winAt(t)(60, 6 * D) }) });
  const r = await refresh(dir, { env: safeEnv(dir), fetch: fake });
  assert.deepEqual([r.ran, r.ok, r.off, calls], [false, true, true, 0]);
  assert.equal(r.budget.line, OFF_LINE);
  assert.equal(existsSync(join(dir, "limits.json")), false);

  const f = await refresh(dir, { env: safeEnv(dir), fetch: fake, force: true });
  assert.deepEqual([f.ran, f.ok, calls], [true, true, 1]);
  assert.equal(f.budget.line, OFF_LINE);
  const stored = JSON.parse(readFileSync(join(dir, "limits.json"), "utf8"));
  assert.equal(stored.seven_day.used, 60);
  // Pace is worked out as if on: 60 % one day into the week is fast, so the weekly window is held tighter.
  assert.ok(stored.paced?.seven_day, `paced: ${JSON.stringify(stored.paced)}`);
  assert.ok(existsSync(join(dir, "history.json")));
});

test("show still works with the budget off and says so", () => {
  const dir = tmp();
  switchOff(dir);
  writeAtomic(join(dir, "limits.json"), limitsAt(NOW));
  const text = showText(dir, NOW, { jobState: () => "off" });
  const lines = text.split("\n");
  assert.equal(lines[0], OFF_LINE);
  assert.ok(lines.slice(0, 4).includes("Model budget: off (config set enabled=on turns it on)."));
  assert.doesNotMatch(text, /^Now: /m);
  assert.match(text, /Weekly and Fable pace follow a straight line/);
  assert.match(text, /^ {2}mode/m);
  assert.doesNotMatch(showText(tmp(), NOW, { jobState: () => "off" }), /Model budget: off/);
});

// ---------- the CLI ----------

test("the CLI: off, then hook, check, agent-hook, show and refresh; on again restores the line", () => {
  const dir = tmp();
  holdLock(dir);
  const set = cli(dir, "config", "set", "enabled=off");
  assert.equal(set.status, 0, set.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).enabled, "off");

  const h = cli(dir, "hook");
  assert.deepEqual([h.status, h.stdout], [0, `${OFF_LINE}\n`]);
  const c = cli(dir, "check");
  assert.deepEqual([c.status, c.stdout], [0, `${OFF_LINE}\n`]);
  const a = cli(dir, "agent-hook");
  assert.deepEqual([a.status, a.stdout], [0, ""]);
  const s = cli(dir, "show");
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, /Model budget: off \(config set enabled=on turns it on\)\./);
  const r = cli(dir, "refresh");
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, `${OFF_LINE}\n`, "The model budget is off (config set enabled=on turns it on).\n"]);
  const q = cli(dir, "refresh", "--quiet");
  assert.deepEqual([q.status, q.stdout, q.stderr], [0, "", ""]);
  assert.equal(existsSync(join(dir, "limits.json")), false, "no check ran");
  assert.equal(JSON.parse(cli(dir, "config").stdout).enabled, "off");

  const on = cli(dir, "config", "set", "enabled=on");
  assert.equal(on.status, 0, on.stderr);
  holdLock(dir);
  const h2 = cli(dir, "hook");
  assert.equal(h2.status, 0);
  assert.notEqual(h2.stdout, `${OFF_LINE}\n`);
  assert.match(h2.stdout, /^Budget: no usage reading yet\. Fallback: /);
});

test("while off, the job's refresh --force --quiet does not check; an interactive refresh --force does", () => {
  const dir = tmp();
  switchOff(dir);
  // No lock: a forced run would really try the (missing) claude and store the failed check.
  const q = cli(dir, "refresh", "--force", "--quiet");
  assert.deepEqual([q.status, q.stdout, q.stderr], [0, "", ""]);
  assert.equal(existsSync(join(dir, "limits.json")), false, "the background run made no check");
  const f = cli(dir, "refresh", "--force");
  assert.equal(f.stdout, `${OFF_LINE}\n`);
  assert.ok(existsSync(join(dir, "limits.json")), "the interactive forced check ran");
});

test("while off, a forced refresh runs no module's onRefresh work: no costs, no pause, no prune", async () => {
  const dir = tmp();
  writeAtomic(join(dir, "config.json"), fullConfig(resolveConfig({ enabled: "off", transcripts: "on", limit_auto_pause: "on" })));
  const old = join(dir, "progress", "proj-1234abcd");
  mkdirSync(old, { recursive: true });
  const long = new Date(Date.now() - 60 * D * MIN);
  utimesSync(old, long, long);
  writeFileSync(join(dir, "agents.log"), `${JSON.stringify({ e: "stop", t: Math.floor(Date.now() / 1000) - 3600, id: "a1", s: "x" })}\n`);
  const before = readFileSync(join(dir, "agents.log"), "utf8");
  const t = Date.now();
  const r = await refresh(dir, { env: safeEnv(dir), force: true, fetch: async () => ({ ok: true, file: limitsAt(t, 0, { five_hour: winAt(t)(97, 2 * H) }) }) });
  assert.equal(r.ran, true);
  assert.equal(existsSync(join(dir, "costs.json")), false, "no costs.json");
  assert.equal(existsSync(join(dir, "pause.json")), false, "no pause.json");
  assert.ok(existsSync(old), "the old checkpoint folder is kept");
  assert.equal(readFileSync(join(dir, "agents.log"), "utf8"), before, "agents.log untouched");
});

test("with the budget off, every hook command exits 0, stamps no session and prints only the off line for hook", () => {
  const dir = tmp();
  switchOff(dir);
  holdLock(dir);
  const input = '{"session_id":"s1","agent_id":"a1","cwd":"/tmp","tool_response":{"status":"completed","agentId":"a1"}}';
  for (const cmd of ["hook", "agent-hook", "agent-start", "agent-stop", "session-start", "pre-compact"]) {
    const r = spawnSync(process.execPath, [SCRIPT, cmd], { encoding: "utf8", env: safeEnv(dir), input });
    assert.equal(r.status, 0, cmd);
    assert.equal(r.stdout, cmd === "hook" ? `${OFF_LINE}\n` : "", cmd);
    assert.equal(r.stderr, "", cmd);
  }
  assert.equal(existsSync(join(dir, "sessions.json")), false, "no heartbeat while off");
  assert.equal(existsSync(join(dir, "limits.json")), false, "no check ran");
  // seen.json still notes that the hooks fire, for doctor: a local file, no network, no session data.
  const seen = JSON.parse(readFileSync(join(dir, "seen.json"), "utf8"));
  assert.ok(seen.hook && seen["agent-stop"]);
});

test("SKILL.md tells the model what the off line means", () => {
  const skill = readFileSync(fileURLToPath(new URL("../skills/agent-budget/SKILL.md", import.meta.url)), "utf8");
  assert.ok(skill.includes("Budget: off"));
  assert.ok(skill.includes("config set enabled=on"));
  assert.ok(skill.includes("config set enabled=off"));
});
