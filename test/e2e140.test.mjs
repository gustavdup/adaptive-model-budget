// End to end for 1.4.0, at the join: every fixture through the hook entry, the hook commands and the
// gate in one temp folder, two sessions sharing the fan-out cap, and the CLI line with module extra.
// Temp folders only; every child process runs under safeEnv (no network: claude is not on PATH).
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FIT_LINE, SENTENCES, buildBudget } from "../skills/agent-budget/scripts/core.mjs";
import { FIXTURES, fixtureFor } from "../skills/agent-budget/scripts/fixtures.mjs";
import { fanoutSlots } from "../skills/agent-budget/scripts/costs.mjs";
import { safeEnv, tempDir } from "./safe-env.mjs";

const SCRIPTS = fileURLToPath(new URL("../skills/agent-budget/scripts/", import.meta.url));
const ENTRY = join(SCRIPTS, "hook-entry.mjs");
const GATE = join(SCRIPTS, "gate.mjs");
const BUDGET = join(SCRIPTS, "budget.mjs");
const tmp = () => realpathSync(tempDir());
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const MIN = 60_000;

const node = (script, args, dir, { input = "", env = {} } = {}) =>
  spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv(dir, { MODEL_BUDGET_NO_JOB: "1", ...env }), input, timeout: 30_000 });
const hook = (dir, cmd, input) => node(ENTRY, [cmd], dir, { input: JSON.stringify(input) });

/** A config folder with a fresh reading (5h at `five` %), so no hook starts a refresh. */
function folder(five = 20, files = {}) {
  const dir = tmp();
  const limits = { version: 1, fetched_at: iso(NOW - MIN), fable_fetched_at: iso(NOW - MIN), five_hour: { used: five, resets_at: iso(NOW + 200 * MIN) }, seven_day: { used: 20, resets_at: iso(NOW + 3 * 86_400_000) }, fable: null, last_error: null };
  writeFileSync(join(dir, "limits.json"), JSON.stringify(limits));
  for (const [name, value] of Object.entries(files)) writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value));
  return { dir, limits };
}
const slots = (line) => Number(/Parallel agents: up to (\d+)\./.exec(line)?.[1] ?? 1);

// ---------- fixtures ----------

/** The sentence each fixture is there to show (beyond the roles every line has). */
const INTENDED = {
  fanout: SENTENCES.fanout(4),
  "pause-ask": SENTENCES.pauseAsk(96, "10:14"),
  "pause-on": SENTENCES.pauseOn(96, "10:14"),
  resume: SENTENCES.resume(),
  nudge: SENTENCES.nudge(68),
  others: SENTENCES.others(2, 3),
  off: "Budget: off.",
  hard: "Hard tasks:",
  fallback: "Fallback",
};

test("every fixture through the hook entry: its own line, its intended sentence, under the cap", () => {
  const dir = join(tmp(), "never-made");
  for (const name of Object.keys(FIXTURES)) {
    const f = fixtureFor(name);
    const want = buildBudget(f.limits, f.config, f.nowMs, f.history ?? null, f.extra ?? {}).line;
    const r = node(ENTRY, ["hook"], dir, { env: { EVAL_MODEL_BUDGET_FIXTURE: name } });
    assert.equal(r.status, 0, name);
    const line = r.stdout.replace(/\n$/, "");
    assert.equal(line, want, name);
    assert.ok(line.length <= FIT_LINE && line.length <= 600, `${name}: ${line.length}`);
    if (INTENDED[name]) assert.ok(line.includes(INTENDED[name]), `${name}: ${line}`);
  }
  assert.equal(existsSync(dir), false);
});

// ---------- hook commands and the gate in one folder ----------

test("hook, agent-hook, agent-start, agent-stop, session-start, pre-compact and the gate, end to end", () => {
  const { dir } = folder();
  const cwd = tmp();
  const A = { session_id: "sess-A", cwd };
  const h = hook(dir, "hook", { ...A, prompt: "secret prompt text" });
  assert.equal(h.status, 0);
  assert.match(h.stdout, /^Budget: 5h 20% open/);
  assert.equal(h.stdout.split("\n").filter(Boolean).length, 1);
  for (const [cmd, input] of [
    ["agent-start", { ...A, agent_id: "a1", agent_type: "general-purpose" }],
    ["agent-hook", { ...A, tool_name: "Agent", tool_input: { description: "[build] x", prompt: "secret" }, tool_response: { agentId: "a1" } }],
    ["agent-stop", { ...A, agent_id: "a1", agent_type: "general-purpose" }],
    ["session-start", { ...A, source: "startup" }],
    ["pre-compact", { ...A, trigger: "auto" }],
  ]) {
    const r = hook(dir, cmd, input);
    assert.deepEqual([r.status, r.stderr], [0, ""], cmd);
  }
  const g = node(GATE, [], dir, { input: JSON.stringify({ ...A, agent_id: "a2", tool_name: "Bash" }) });
  assert.deepEqual([g.status, g.stdout, g.stderr], [0, "", ""], "no pause: the gate allows");
  const main = node(GATE, [], dir, { input: JSON.stringify({ ...A, tool_name: "Bash" }) });
  assert.deepEqual([main.status, main.stdout], [0, ""], "the main session always passes");
  const sessions = readFileSync(join(dir, "sessions.json"), "utf8");
  assert.ok(!sessions.includes(cwd) && !sessions.includes("sess-A") && !sessions.includes("secret"), "hashes only");
  assert.ok(existsSync(join(dir, "seen.json")));
});

test("an active pause: the gate denies a subagent, and check and refresh --force print the pause sentence", () => {
  const pause = (l) => ({ v: 1, window: l.five_hour.resets_at, highReads: 2, flagged: true, answer: "yes" });
  const { dir, limits } = folder(96);
  writeFileSync(join(dir, "pause.json"), JSON.stringify(pause(limits)));
  const cwd = tmp();
  const g = node(GATE, [], dir, { input: JSON.stringify({ session_id: "s", cwd, agent_id: "a1", tool_name: "Bash" }) });
  assert.equal(g.status, 0);
  assert.match(g.stdout, /Budget pause: the 5h limit is at 96%/);
  for (const args of [["check"], ["refresh", "--force"]]) {
    const r = node(BUDGET, args, dir);
    assert.match(r.stdout, /5h at 96%: subagents must checkpoint and stop; start none\. Resume after \d\d:\d\d\./, args.join(" "));
  }
});

test("room for more agents: check and refresh --force print Parallel agents", () => {
  for (const args of [["check"], ["refresh", "--force"]]) {
    const { dir } = folder(20);
    const r = node(BUDGET, args, dir);
    assert.match(r.stdout, / Parallel agents: up to 3\./, args.join(" "));
  }
});

// ---------- two sessions ----------

test("two sessions: A's two agents show on B's line and take 2 from B's fan-out, and A's stops clear it", () => {
  const { dir } = folder();
  const cwd = tmp();
  const A = { session_id: "sess-A", cwd };
  const B = { session_id: "sess-B", cwd };
  const before = hook(dir, "hook", B).stdout;
  assert.equal(slots(before), 3);
  hook(dir, "hook", A);
  for (const id of ["a1", "a2"]) assert.equal(hook(dir, "agent-start", { ...A, agent_id: id, agent_type: "general-purpose" }).status, 0);
  const during = hook(dir, "hook", B).stdout;
  assert.ok(during.includes(" 1 other session, 2 agents running."), during);
  assert.equal(slots(during), slots(before) - 2, during);
  for (const id of ["a1", "a2"]) assert.equal(hook(dir, "agent-stop", { ...A, agent_id: id, agent_type: "general-purpose" }).status, 0);
  const after = hook(dir, "hook", B).stdout;
  assert.ok(!/agents? running/.test(after) || after.includes(" 0 agents running."), after);
  assert.equal(slots(after), 3);
  // With a measured cost the cap is lower by exactly the other session's agents.
  const cost = { points: 1, ppd: 1, min: 10 };
  const free = fanoutSlots({ used: 20, resetsInMin: 200, cost, cap: 6, mode: "open", others: { agents: 0 } });
  const busy = fanoutSlots({ used: 20, resetsInMin: 200, cost, cap: 6, mode: "open", others: { agents: 2 } });
  assert.deepEqual([free, busy], [6, 4]);
});

test("the real othersView hands calibrate a bound two-argument busyIn", async () => {
  const { parseSessions, othersView } = await import("../skills/agent-budget/scripts/sessions.mjs");
  const { dir } = folder();
  const cwd = tmp();
  for (const sid of ["sess-A", "sess-B"]) hook(dir, "hook", { session_id: sid, cwd });
  const view = othersView(parseSessions(JSON.parse(readFileSync(join(dir, "sessions.json"), "utf8"))), null, Date.now());
  assert.equal(typeof view.busyIn, "function");
  const n = view.busyIn(Date.now() - 10 * MIN, Date.now() + MIN);
  assert.ok(Number.isFinite(n) && n >= 2, String(n));
});

test("a stored no beats limit_auto_pause=on: the gate allows and the line has no pause sentence", () => {
  const { dir, limits } = folder(96);
  writeFileSync(join(dir, "config.json"), JSON.stringify({ limit_auto_pause: "on" }));
  writeFileSync(join(dir, "pause.json"), JSON.stringify({ v: 1, window: limits.five_hour.resets_at, highReads: 2, flagged: true, answer: "no" }));
  const g = node(GATE, [], dir, { input: JSON.stringify({ session_id: "s", cwd: tmp(), agent_id: "a1", tool_name: "Bash" }) });
  assert.deepEqual([g.status, g.stdout], [0, ""]);
  const line = node(BUDGET, ["check"], dir).stdout;
  assert.match(line, /^Budget: 5h 96%/);
  assert.doesNotMatch(line, /checkpoint and stop|pause the subagents/);
  // And with yes the two agree the other way.
  writeFileSync(join(dir, "pause.json"), JSON.stringify({ v: 1, window: limits.five_hour.resets_at, highReads: 2, flagged: true, answer: "yes" }));
  assert.match(node(GATE, [], dir, { input: JSON.stringify({ session_id: "s", cwd: tmp(), agent_id: "a1", tool_name: "Bash" }) }).stdout, /Budget pause/);
  assert.match(node(BUDGET, ["check"], dir).stdout, /checkpoint and stop/);
});
