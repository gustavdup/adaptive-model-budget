// Pause near the 5h limit and resume after the reset (items 3 and 4): pause.mjs and gate.mjs.
// Temp folders only. The gate runs as a child process through safeEnv; its slow path (gateRun) is
// also driven in process, with a fake background refresh.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { holdDrops, parseLimits, resolveConfig } from "../skills/agent-budget/scripts/core.mjs";
import { shortHash, writeAtomic } from "../skills/agent-budget/scripts/files.mjs";
import {
  GRACE_CALLS, GRACE_MS, MAX_AGENTS, MAX_LIST, MAX_PATH, PAUSE_CHANNEL, clearPauseFiles, fitGrace, R1, R2, START_NOTE, agentStart, gateDecision, gateRun, onHook, onRefresh, parseGrace, parsePause, pauseCommand, pauseState,
  pauseWindows, showLines, wakeTime,
} from "../skills/agent-budget/scripts/pause.mjs";
import { safeEnv, tempDir, winSkip } from "./safe-env.mjs";

const GATE = fileURLToPath(new URL("../skills/agent-budget/scripts/gate.mjs", import.meta.url));
const NOW = Date.parse("2026-12-23T12:00:00Z");
const RESET = "2026-12-23T14:03:00Z"; // 2 h 3 min away
const MIN = 60_000;

const cfgOf = (raw = {}) => resolveConfig(raw);
const limitsOf = (used, { reset = RESET, fetchedAt = new Date(NOW - MIN).toISOString() } = {}) => ({
  version: 1,
  fetched_at: fetchedAt,
  fable_fetched_at: fetchedAt,
  five_hour: { used, resets_at: reset },
  seven_day: { used: 20, resets_at: "2026-12-28T00:00:00Z" },
  fable: null,
  last_error: null,
});
const flaggedPause = (answer = null, window = RESET) => ({ v: 1, window, highReads: 2, flagged: true, answer });

/** A config folder with the given files. */
function setup({ config, limits, pause, grace } = {}) {
  const dir = join(tempDir(), "cfg");
  mkdirSync(dir, { recursive: true });
  if (config) writeAtomic(join(dir, "config.json"), config);
  if (limits) writeAtomic(join(dir, "limits.json"), limits);
  if (pause) writeAtomic(join(dir, "pause.json"), pause);
  if (grace) writeAtomic(join(dir, "grace.json"), grace);
  return dir;
}
/** A project folder: a git repo (a `.git` folder) or not. */
function project(repo) {
  const root = tempDir("model-budget-proj-");
  if (repo) mkdirSync(join(root, ".git", "info"), { recursive: true });
  const cwd = join(root, "src");
  mkdirSync(cwd);
  return { root, cwd };
}
const readJ = (p) => JSON.parse(readFileSync(p, "utf8"));
const ctxOf = (dir, extra = {}) => ({ dir, cfg: cfgOf(), limits: limitsOf(96), nowMs: NOW, env: {}, cwd: null, platform: process.platform, input: null, args: [], others: null, ...extra });
const gate = (dir, input, env = {}) => spawnSync(process.execPath, [GATE], { encoding: "utf8", env: safeEnv(dir, env), input: typeof input === "string" ? input : JSON.stringify(input), timeout: 10_000 });

// ---------- pause.json and the two-reading rule ----------

test("parsePause keeps a good file and empties a bad one", () => {
  assert.deepEqual(parsePause(flaggedPause("yes")), flaggedPause("yes"));
  for (const bad of [null, [], "x", { v: 2 }, { window: RESET }]) assert.deepEqual(parsePause(bad), { v: 1, window: null, highReads: 0, flagged: false, answer: null });
  assert.deepEqual(parsePause({ v: 1, window: "nope", highReads: -1, flagged: "yes", answer: "maybe" }), { v: 1, window: null, highReads: 0, flagged: false, answer: null });
});

test("pauseWindows: one odd high reading sets nothing, the second in a row does", () => {
  const cfg = cfgOf();
  const low = limitsOf(70);
  const p1 = pauseWindows(null, limitsOf(96), cfg, low);
  assert.equal(p1.flagged, false, "a jump from 70 to 96 is one odd answer");
  assert.equal(p1.highReads, 1);
  assert.equal(p1.window, RESET);
  const p2 = pauseWindows(p1, limitsOf(96), cfg, limitsOf(96));
  assert.equal(p2.flagged, true);
  // A reading under the level resets the count and the flag.
  const p3 = pauseWindows(p2, limitsOf(80), cfg, limitsOf(96));
  assert.deepEqual([p3.highReads, p3.flagged], [0, false]);
  // 90, 96 (flagged), 40, 40, then one odd 96: not active at once.
  const p4 = pauseWindows(pauseWindows(p3, limitsOf(40), cfg, limitsOf(80)), limitsOf(96), cfg, limitsOf(40));
  assert.equal(p4.flagged, false);
});

test("pauseWindows: the last reading within 10 points of the level flags at once", () => {
  const cfg = cfgOf();
  assert.equal(pauseWindows(null, limitsOf(95), cfg, limitsOf(85)).flagged, true);
  assert.equal(pauseWindows(null, limitsOf(95), cfg, limitsOf(84)).flagged, false);
  // The last reading from another window does not count.
  assert.equal(pauseWindows(null, limitsOf(95), cfg, limitsOf(94, { reset: "2026-12-23T09:00:00Z" })).flagged, false);
  // The level is the higher of limit_auto_pause_at and thresholds.out.
  const high = cfgOf({ limit_auto_pause_at: 80, thresholds: { out: 97 } });
  assert.equal(pauseWindows(null, limitsOf(96), high, limitsOf(96)).highReads, 0);
});

test("pauseWindows: a new window starts empty, the same window keeps the answer", () => {
  const cfg = cfgOf();
  const same = pauseWindows(flaggedPause("yes"), limitsOf(97, { reset: "2026-12-23T14:03:40Z" }), cfg, limitsOf(96));
  assert.deepEqual([same.flagged, same.answer, same.highReads], [true, "yes", 3]);
  const next = pauseWindows(flaggedPause("yes"), limitsOf(5, { reset: "2026-12-23T19:03:00Z" }), cfg, limitsOf(96));
  assert.deepEqual(next, { v: 1, window: "2026-12-23T19:03:00Z", highReads: 0, flagged: false, answer: null });
  // No 5h window in the reading: keep what we had.
  assert.deepEqual(pauseWindows(flaggedPause("no"), { ...limitsOf(1), five_hour: null }, cfg), flaggedPause("no"));
});

test("onRefresh writes pause.json on a good check only, and keeps a stored answer", async () => {
  const dir = setup({ pause: { v: 1, window: RESET, highReads: 1, flagged: false, answer: "yes" } });
  await onRefresh({ ...ctxOf(dir), limits: limitsOf(96), prev: limitsOf(60), ok: false });
  assert.equal(readJ(join(dir, "pause.json")).highReads, 1, "a failed check changes nothing");
  await onRefresh({ ...ctxOf(dir), limits: limitsOf(96), prev: limitsOf(60), ok: true });
  assert.deepEqual(readJ(join(dir, "pause.json")), { v: 1, window: RESET, highReads: 2, flagged: true, answer: "yes" });
});

// ---------- wakeTime ----------

test("wakeTime: the reset plus 4 minutes, never on :00 or :30, right across midnight, fixed tz", () => {
  assert.equal(wakeTime(Date.parse("2026-12-23T14:03:00Z"), "UTC"), "14:07");
  assert.equal(wakeTime(Date.parse("2026-12-23T13:56:00Z"), "UTC"), "14:01");
  assert.equal(wakeTime(Date.parse("2026-12-23T13:26:00Z"), "UTC"), "13:31");
  assert.equal(wakeTime(Date.parse("2026-12-23T23:56:00Z"), "UTC"), "00:01");
  assert.equal(wakeTime(Date.parse("2026-12-23T23:58:10Z"), "UTC"), "00:03", "seconds round up");
  assert.equal(wakeTime(Date.parse("2026-12-23T14:03:00Z"), "Asia/Kolkata"), "19:37");
  assert.equal(wakeTime(Date.parse("2026-12-23T14:03:00Z"), "Africa/Johannesburg"), "16:07");
  assert.match(wakeTime(Date.parse("2026-12-23T14:03:00Z"), "Not/AZone"), /^\d\d:\d\d$/, "a bad tz falls back to local time");
  for (let m = 0; m < 24 * 60; m += 7) {
    for (const tz of ["UTC", "Asia/Kolkata", "America/St_Johns"]) {
      const w = wakeTime(Date.parse("2026-12-23T00:00:30Z") + m * MIN, tz);
      assert.match(w, /^([01]\d|2[0-3]):[0-5]\d$/);
      assert.ok(!w.endsWith(":00") && !w.endsWith(":30"), `${tz} ${w}`);
    }
  }
});

// ---------- pauseState and gateDecision ----------

test("pauseState: active only when flagged, approved, not near the reset, and the budget on", () => {
  const ask = cfgOf();
  assert.equal(pauseState(flaggedPause("yes"), limitsOf(96), ask, NOW).active, true);
  assert.equal(pauseState(flaggedPause(null), limitsOf(96), ask, NOW).active, false, "ask with no answer");
  assert.equal(pauseState(flaggedPause("no"), limitsOf(96), ask, NOW).active, false, "ask, the user said no");
  assert.equal(pauseState(flaggedPause(null), limitsOf(96), cfgOf({ limit_auto_pause: "on" }), NOW).active, true, "on pauses without asking");
  assert.equal(pauseState(flaggedPause("no"), limitsOf(96), cfgOf({ limit_auto_pause: "on" }), NOW).active, false, "on, but the user said no");
  assert.equal(pauseState(flaggedPause("yes"), limitsOf(96), cfgOf({ limit_auto_pause: "off" }), NOW).active, false, "off never pauses");
  assert.equal(pauseState(flaggedPause("yes"), limitsOf(96), cfgOf({ enabled: "off" }), NOW).active, false, "budget off");
  assert.equal(pauseState({ ...flaggedPause("yes"), flagged: false }, limitsOf(96), ask, NOW).active, false, "not flagged");
  assert.equal(pauseState(flaggedPause("yes"), limitsOf(90), ask, NOW).active, false, "under the level");
  assert.equal(pauseState(flaggedPause("yes"), limitsOf(96), ask, Date.parse(RESET) - 20 * MIN).active, false, "reset 20 min away");
  assert.equal(pauseState(flaggedPause("yes"), limitsOf(96), ask, Date.parse(RESET) - 21 * MIN).active, true);
  assert.equal(pauseState(flaggedPause("yes"), limitsOf(96), ask, Date.parse(RESET) + 1).active, false, "after the reset");
  assert.equal(pauseState(flaggedPause("yes", "2026-12-23T09:00:00Z"), limitsOf(96), ask, NOW).active, false, "flag from another window");
  assert.equal(pauseState(flaggedPause("yes"), limitsOf(100), ask, NOW).active, true, "an approved pause stays in force at 100 %");
  assert.equal(pauseState(flaggedPause("yes"), null, ask, NOW).active, false, "no reading");
  const s = pauseState(flaggedPause("yes"), limitsOf(96), ask, NOW);
  assert.equal(s.used, 96);
  assert.match(s.wake, /^\d\d:\d\d$/);
});

test("gateDecision: R1 first, then 6 grace calls, then R2", () => {
  const state = pauseState(flaggedPause("yes"), limitsOf(96.4), cfgOf(), NOW);
  const input = { agent_id: "a1", tool_name: "Bash" };
  let d = gateDecision(state, null, input, NOW);
  assert.deepEqual([d.reason, d.first], [R1(96), true]);
  assert.match(d.reason, /^Budget pause: the 5h limit is at 96%\. Write "PAUSED next: <step>" to your progress file now, if your brief gave you one\./);
  let g = d.grace;
  for (let i = 1; i <= GRACE_CALLS; i++) {
    d = gateDecision(state, g, input, NOW + i * 1000);
    assert.equal(d.reason, null, `grace call ${i}`);
    g = d.grace;
  }
  d = gateDecision(state, g, input, NOW + 10_000);
  assert.equal(d.reason, R2(96));
  // By time: 3 minutes end the grace even with calls left.
  const g1 = gateDecision(state, null, input, NOW).grace;
  assert.equal(gateDecision(state, g1, input, NOW + GRACE_MS - 1).reason, null);
  assert.equal(gateDecision(state, g1, input, NOW + GRACE_MS).reason, R2(96));
  // Another agent starts its own grace.
  assert.equal(gateDecision(state, g, { agent_id: "a2" }, NOW).first, true);
  // gateDecision is pure.
  assert.deepEqual(g1.agents[shortHash("a1")], { first: NOW, n: 0 });
});

test("gateDecision: no deny unless every condition holds", () => {
  const on = pauseState(flaggedPause("yes"), limitsOf(96), cfgOf(), NOW);
  assert.ok(gateDecision(on, null, { agent_id: "a1" }, NOW));
  for (const input of [{}, { agent_id: "" }, { agent_id: 5 }, { agent_type: "t1" }, null]) assert.equal(gateDecision(on, null, input, NOW), null, JSON.stringify(input));
  assert.equal(gateDecision({ ...on, active: false }, null, { agent_id: "a1" }, NOW), null);
  // Grace from an older window does not carry over.
  const old = { v: 1, window: "2026-12-23T09:00:00Z", agents: { a1: { first: NOW - 10 * MIN, n: 6 } }, pauseFiles: [], roots: [], resumed: [] };
  assert.equal(gateDecision(on, old, { agent_id: "a1" }, NOW).first, true);
});

test("parseGrace keeps only PAUSE files in a checkpoint folder", () => {
  const g = parseGrace({
    v: 1,
    window: RESET,
    agents: { "0123abcd": { first: NOW, n: 2 }, "bad key!": { first: NOW, n: 1 }, a1: { first: NOW, n: 1 }, "0123ABCD": { first: NOW, n: 1 }, "89abcdef": { first: "x", n: 1 } },
    pauseFiles: ["/etc/passwd", "/x/.session/agents/PAUSE", "/c/progress/slug-1/PAUSE", "relative/.session/agents/PAUSE", "/x/other/PAUSE", "/x/.session/agents/PAUSE"],
    roots: ["0123abcd", "/x", "rel", 5],
    resumed: [],
  });
  assert.deepEqual(Object.keys(g.agents), ["0123abcd"], "keys are 8 hex digits only (W5.1 m6)");
  assert.deepEqual(g.pauseFiles, ["/x/.session/agents/PAUSE", "/c/progress/slug-1/PAUSE"]);
  assert.deepEqual(g.roots, ["0123abcd"], "short hashes only, never a path (W3.3 m14)");
  assert.deepEqual(parseGrace("nope").agents, {});
});

// ---------- gateRun (the slow path, in process) ----------

test("gateRun denies with every condition true, writes PAUSE in the repo's checkpoint folder", () => {
  const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  const { root, cwd } = project(true);
  const out = gateRun(dir, { agent_id: "a1", tool_name: "Bash", cwd }, { nowMs: NOW });
  const j = JSON.parse(out);
  assert.deepEqual(j, { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: R1(96) } });
  const pauseFile = join(root, ".session", "agents", "PAUSE");
  assert.ok(existsSync(pauseFile));
  assert.match(readFileSync(pauseFile, "utf8"), /^Budget pause until \d\d:\d\d\./);
  assert.match(readFileSync(join(root, ".git", "info", "exclude"), "utf8"), /^\.session\/$/m);
  const g = readJ(join(dir, "grace.json"));
  assert.deepEqual([g.window, g.pauseFiles, g.roots, Object.keys(g.agents)], [RESET, [pauseFile], [shortHash(realpathSync(root))], [shortHash("a1")]]);
  assert.ok(existsSync(join(dir, "seen.json")));
  // The grace calls are allowed and counted, then R2.
  for (let i = 1; i <= GRACE_CALLS; i++) assert.equal(gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW + i }), "");
  assert.equal(readJ(join(dir, "grace.json")).agents[shortHash("a1")].n, GRACE_CALLS);
  assert.equal(JSON.parse(gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW + 10 })).hookSpecificOutput.permissionDecisionReason, R2(96));
});

test("gateRun writes PAUSE in the config folder's progress/<slug>/ outside a repo", () => {
  const dir = setup({ limits: limitsOf(96), pause: flaggedPause(null), config: { limit_auto_pause: "on" } });
  const { cwd } = project(false);
  assert.ok(gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW }));
  const [file] = readJ(join(dir, "grace.json")).pauseFiles;
  assert.ok(file.startsWith(join(dir, "progress")), file);
  assert.ok(existsSync(file));
});

test("gateRun allows when any condition is off, and off exits before reading anything", () => {
  const { cwd } = project(true);
  const cases = [
    [{ limits: limitsOf(96), pause: flaggedPause(null) }, "ask, no answer"],
    [{ limits: limitsOf(96), pause: flaggedPause("no") }, "ask, no"],
    [{ limits: limitsOf(96), pause: { ...flaggedPause("yes"), flagged: false } }, "not flagged"],
    [{ limits: limitsOf(96, { reset: new Date(NOW + 15 * MIN).toISOString() }), pause: flaggedPause("yes", new Date(NOW + 15 * MIN).toISOString()) }, "near the reset"],
    [{ limits: limitsOf(96), pause: flaggedPause("yes"), config: { enabled: "off" } }, "budget off"],
    [{ pause: flaggedPause("yes") }, "no reading"],
  ];
  for (const [files, why] of cases) {
    const dir = setup(files);
    assert.equal(gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW }), "", why);
    assert.ok(!existsSync(join(dir, "grace.json")), why);
  }
  const off = setup({ limits: limitsOf(96), pause: flaggedPause("yes"), config: { limit_auto_pause: "off" } });
  assert.equal(gateRun(off, { agent_id: "a1", cwd }, { nowMs: NOW }), "");
  assert.ok(!existsSync(join(off, "seen.json")), "off exits before the stamp");
  // agent_type alone (a session started with --agent) is never gated.
  const yes = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  assert.equal(gateRun(yes, { agent_type: "t1", cwd }, { nowMs: NOW }), "");
});

test("a gate write racing `pause off` never brings the pause back", async () => {
  const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  const { root, cwd } = project(true);
  // pause off lands between the gate's read and its write.
  const out = gateRun(dir, { agent_id: "a1", cwd }, {
    nowMs: NOW,
    afterRead: () => writeAtomic(join(dir, "pause.json"), flaggedPause("no")),
  });
  assert.equal(out, "", "the call is allowed");
  assert.ok(!existsSync(join(root, ".session", "agents", "PAUSE")), "no PAUSE left behind");
  assert.deepEqual(readJ(join(dir, "grace.json")).pauseFiles, []);
  assert.equal(gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW + 1 }), "");
  // And in order: a deny, then pause off, removes PAUSE and clears grace.
  const dir2 = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  assert.ok(gateRun(dir2, { agent_id: "a1", cwd }, { nowMs: NOW }));
  assert.ok(existsSync(join(root, ".session", "agents", "PAUSE")));
  const r = await pauseCommand({ ...ctxOf(dir2), args: ["off"] });
  assert.equal(r.code, 0);
  assert.ok(!existsSync(join(root, ".session", "agents", "PAUSE")));
  assert.deepEqual(readJ(join(dir2, "grace.json")).agents, {});
  assert.equal(gateRun(dir2, { agent_id: "a1", cwd }, { nowMs: NOW + 1 }), "");
});

test("gateRun starts a background refresh when the reading is old and 5h tight, at most once in 5 minutes", () => {
  const { cwd } = project(true);
  const old = new Date(NOW - 6 * MIN).toISOString();
  const runs = (files, nowMs = NOW) => {
    const dir = setup(files);
    let n = 0;
    gateRun(dir, { agent_id: "a1", cwd }, { nowMs, spawnRefresh: () => n++ });
    return { n, dir };
  };
  const first = runs({ limits: limitsOf(80, { fetchedAt: old }) });
  assert.equal(first.n, 1);
  let n = 0;
  gateRun(first.dir, { agent_id: "a2", cwd }, { nowMs: NOW + MIN, spawnRefresh: () => n++ });
  assert.equal(n, 0, "the gate started one under 5 minutes ago");
  gateRun(first.dir, { agent_id: "a2", cwd }, { nowMs: NOW + 6 * MIN, spawnRefresh: () => n++ });
  assert.equal(n, 1);
  assert.equal(runs({ limits: limitsOf(80, { fetchedAt: new Date(NOW - 4 * MIN).toISOString() }) }).n, 0, "reading under 5 min old");
  assert.equal(runs({ limits: limitsOf(60, { fetchedAt: old }) }).n, 0, "5h not tight");
  assert.equal(runs({ limits: { ...limitsOf(80, { fetchedAt: old }), last_error: { at: new Date(NOW - 2 * MIN).toISOString(), message: "x", count: 1 } } }).n, 0, "a check failed 2 min ago");
  const locked = setup({ limits: limitsOf(80, { fetchedAt: old }) });
  writeFileSync(join(locked, "refresh.lock"), "x");
  let m = 0;
  gateRun(locked, { agent_id: "a1", cwd }, { nowMs: Date.now(), spawnRefresh: () => m++ });
  assert.equal(m, 0, "a check is running");
});

test("the gate's refresh stamp runs under grace.lock, and writes without it when the lock is held (W5.1 m1)", () => {
  const { cwd } = project(true);
  const old = new Date(NOW - 6 * MIN).toISOString();
  const dir = setup({ limits: limitsOf(80, { fetchedAt: old }) });
  let n = 0;
  gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW, spawnRefresh: () => n++ });
  assert.equal(n, 1);
  assert.equal(existsSync(join(dir, "grace.lock")), false, "the lock is released");
  assert.equal(readJ(join(dir, "grace.json")).refreshAt, NOW);
  // A lock held by another run (fresh, not stale): after the wait it writes anyway (fail-open).
  const held = setup({ limits: limitsOf(80, { fetchedAt: old }) });
  writeFileSync(join(held, "grace.lock"), "999 0 x\n");
  let m = 0;
  gateRun(held, { agent_id: "a1", cwd }, { nowMs: NOW, spawnRefresh: () => m++ });
  assert.equal(m, 1);
  assert.equal(readJ(join(held, "grace.json")).refreshAt, NOW);
});

// ---------- the hook: PAUSE removal, resume ----------

test("onHook removes PAUSE files after the reset and gives the resume sentence once per project", () => {
  const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  const a = project(true);
  const b = project(true);
  assert.ok(gateRun(dir, { agent_id: "a1", cwd: a.cwd }, { nowMs: NOW }));
  const file = join(a.root, ".session", "agents", "PAUSE");
  // While the pause is active: the file stays, no resume.
  let h = onHook(ctxOf(dir, { cfg: cfgOf(), limits: limitsOf(96), nowMs: NOW + MIN, cwd: a.cwd }));
  assert.ok(existsSync(file));
  assert.deepEqual([h.extra.pause.deniedAny, h.extra.pause.resumeDue, h.extra.pause.flagged, h.extra.pause.answer, h.extra.pause.used], [true, false, true, "yes", 96]);
  // After the reset: the file goes, the agents are forgotten, the roots kept.
  const after = Date.parse(RESET) + 5 * MIN;
  const next = limitsOf(3, { reset: "2026-12-23T19:03:00Z" });
  h = onHook(ctxOf(dir, { limits: next, nowMs: after, cwd: b.cwd }));
  assert.ok(!existsSync(file));
  assert.equal(h.extra.pause.resumeDue, false, "another project gets no resume");
  const g = readJ(join(dir, "grace.json"));
  assert.deepEqual([g.pauseFiles, g.agents, g.roots], [[], {}, [shortHash(realpathSync(a.root))]]);
  h = onHook(ctxOf(dir, { limits: next, nowMs: after, cwd: a.cwd }));
  assert.equal(h.extra.pause.resumeDue, true);
  h.said({ nudge: false, resume: false });
  assert.equal(onHook(ctxOf(dir, { limits: next, nowMs: after, cwd: a.cwd })).extra.pause.resumeDue, true, "not said yet: still due");
  h.said({ nudge: false, resume: true });
  assert.equal(onHook(ctxOf(dir, { limits: next, nowMs: after + MIN, cwd: a.cwd })).extra.pause.resumeDue, false, "once per project");
});

test("onHook: no resume when no agent was denied; PAUSE removed when the pause ends early", () => {
  const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  const a = project(true);
  const h = onHook(ctxOf(dir, { limits: limitsOf(3, { reset: "2026-12-23T19:03:00Z" }), nowMs: Date.parse(RESET) + MIN, cwd: a.cwd }));
  assert.deepEqual([h.extra.pause.resumeDue, h.extra.pause.deniedAny], [false, false]);
  // The user changes the setting to off mid-pause: the next hook removes PAUSE.
  assert.ok(gateRun(dir, { agent_id: "a1", cwd: a.cwd }, { nowMs: NOW }));
  onHook(ctxOf(dir, { cfg: cfgOf({ limit_auto_pause: "off" }), nowMs: NOW + MIN, cwd: a.cwd }));
  assert.ok(!existsSync(join(a.root, ".session", "agents", "PAUSE")));
});

test("onHook removes this session's own PAUSE file, listed or not, once the pause is not active", () => {
  for (const repo of [true, false]) {
    const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
    const { root, cwd } = project(repo);
    // A PAUSE file whose grace.json entry was lost (a racing write, or a crash between the two writes).
    const folder = repo ? join(root, ".session", "agents") : null;
    const file = repo ? join(folder, "PAUSE") : null;
    let path = file;
    if (!repo) {
      assert.ok(gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW }));
      path = readJ(join(dir, "grace.json")).pauseFiles[0];
      writeAtomic(join(dir, "grace.json"), { v: 1, window: RESET, agents: {}, pauseFiles: [], roots: [], resumed: [] });
    } else {
      mkdirSync(folder, { recursive: true });
      writeFileSync(file, "Budget pause until 14:07. Stop.\n");
    }
    onHook(ctxOf(dir, { cwd }));
    assert.ok(existsSync(path), `kept while the pause is active (repo ${repo})`);
    onHook(ctxOf(dir, { cwd, limits: limitsOf(3, { reset: "2026-12-23T19:03:00Z" }), nowMs: Date.parse(RESET) + MIN }));
    assert.ok(!existsSync(path), `removed after the reset (repo ${repo})`);
  }
});

test("onHook and showLines survive missing and bad files", () => {
  const dir = setup();
  writeFileSync(join(dir, "pause.json"), "{bad");
  writeFileSync(join(dir, "grace.json"), "[]");
  const h = onHook(ctxOf(dir, { limits: null }));
  assert.deepEqual(h.extra.pause, { flagged: false, used: 0, wake: null, answer: null, deniedAny: false, resumeDue: false, active: false });
  assert.ok(showLines(ctxOf(dir)).length >= 1);
});

test("showLines gives the pause setting, with the raised level when thresholds.out is higher (D9)", () => {
  const dir = setup();
  const raised = showLines(ctxOf(dir, { cfg: cfgOf({ limit_auto_pause: "on", limit_auto_pause_at: 85, thresholds: { steady: 50, tight: 75, out: 92 } }) }))[0];
  assert.match(raised, /^Pause: on at 92 % of the 5h limit \(limit_auto_pause_at 85, raised to thresholds\.out\) \(ask:/);
  assert.match(showLines(ctxOf(dir))[0], /^Pause: ask at 95 % of the 5h limit \(ask:/);
});

// ---------- agent-start ----------

test("agent-start: the note only while a pause is active (T1), or at the level for the file channel (T1c)", () => {
  assert.equal(PAUSE_CHANNEL, "deny");
  const active = setup({ pause: flaggedPause("yes") });
  const r = agentStart(ctxOf(active));
  assert.deepEqual(JSON.parse(r.out), { hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext: START_NOTE } });
  const asking = setup({ pause: flaggedPause(null) });
  assert.deepEqual(agentStart(ctxOf(asking)), { out: "", code: 0 });
  assert.ok(agentStart(ctxOf(asking), "file").out.includes(START_NOTE), "file channel: at the level is enough");
  assert.equal(agentStart(ctxOf(asking, { limits: limitsOf(80) }), "file").out, "");
  assert.equal(agentStart(ctxOf(asking, { cfg: cfgOf({ limit_auto_pause: "off" }) }), "file").out, "");
  assert.equal(agentStart(ctxOf(active, { cfg: cfgOf({ enabled: "off" }) })).out, "");
});

// ---------- pause on, pause off ----------

test("pause on and off store the answer for this window under the lock", async () => {
  const dir = setup({ pause: { v: 1, window: RESET, highReads: 1, flagged: false, answer: null } });
  const on = await pauseCommand({ ...ctxOf(dir, { limits: limitsOf(90) }), args: ["on"] });
  assert.equal(on.code, 0);
  assert.match(on.out, /^Pause on until \d\d:\d\d/);
  assert.deepEqual(readJ(join(dir, "pause.json")), { v: 1, window: RESET, highReads: 1, flagged: false, answer: "yes" });
  assert.ok(!existsSync(join(dir, "refresh.lock")), "the lock is released");
  // A yes stored before the level takes effect when it is reached.
  await onRefresh({ ...ctxOf(dir), limits: limitsOf(96), prev: limitsOf(90), ok: true });
  assert.equal(pauseState(readJ(join(dir, "pause.json")), limitsOf(96), cfgOf(), NOW).active, true);
  const off = await pauseCommand({ ...ctxOf(dir), args: ["off"] });
  assert.equal(off.code, 0);
  assert.equal(readJ(join(dir, "pause.json")).answer, "no");
  // An answer from an older window is replaced.
  const old = setup({ pause: flaggedPause("no", "2026-12-23T09:00:00Z") });
  await pauseCommand({ ...ctxOf(old), args: ["on"] });
  assert.deepEqual(readJ(join(old, "pause.json")), { v: 1, window: RESET, highReads: 0, flagged: false, answer: "yes" });
});

test("pause on and off are refused without a current reading, with off, or while a check holds the lock", async () => {
  const dir = setup();
  for (const limits of [null, limitsOf(96, { reset: new Date(NOW - MIN).toISOString() })]) {
    const r = await pauseCommand({ ...ctxOf(dir, { limits }), args: ["on"] });
    assert.equal(r.code, 1);
    assert.match(r.out, /No current 5h reading/);
  }
  const refused = await pauseCommand({ ...ctxOf(dir, { cfg: cfgOf({ limit_auto_pause: "off" }) }), args: ["on"] });
  assert.equal(refused.code, 1);
  assert.match(refused.out, /limit_auto_pause is off/);
  assert.equal((await pauseCommand({ ...ctxOf(dir, { cfg: cfgOf({ limit_auto_pause: "off" }) }), args: ["off"] })).code, 0, "off is always allowed");
  assert.equal((await pauseCommand({ ...ctxOf(dir, { cfg: cfgOf({ enabled: "off" }) }), args: ["on"] })).code, 1);
  const locked = setup();
  writeFileSync(join(locked, "refresh.lock"), "someone else\n");
  const t0 = Date.now();
  const r = await pauseCommand({ ...ctxOf(locked), args: ["on"] }, { lockWaitMs: 300 });
  assert.equal(r.code, 1);
  assert.match(r.out, /check is running/);
  assert.ok(Date.now() - t0 < 2_000);
  assert.ok(!existsSync(join(locked, "pause.json")), "nothing written without the lock");
  assert.equal(readFileSync(join(locked, "refresh.lock"), "utf8"), "someone else\n", "another run's lock is left alone");
});

test("pause off never removes a file that is not a PAUSE file in a checkpoint folder", async () => {
  const keep = join(tempDir(), "keep.txt");
  writeFileSync(keep, "x");
  const dir = setup({ grace: { v: 1, window: RESET, agents: {}, pauseFiles: [keep], roots: [], resumed: [] } });
  await pauseCommand({ ...ctxOf(dir), args: ["off"] });
  assert.ok(existsSync(keep));
});

// ---------- gate.mjs as a child process ----------

test("gate.mjs: no agent_id means exit 0, no output, no file read", winSkip("folder modes"), () => {
  const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  chmodSync(dir, 0o000);
  try {
    for (const input of [{ session_id: "s", tool_name: "Bash", tool_input: { command: "echo hi" } }, { agent_type: "t1", tool_name: "Bash" }, { tool_input: { command: 'echo "agent_id"' } }]) {
      const r = gate(dir, input);
      assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""], JSON.stringify(input));
    }
    // Fixture mode: not even a subagent's call reads anything.
    const f = gate(dir, { agent_id: "a1", tool_name: "Bash" }, { EVAL_MODEL_BUDGET_FIXTURE: "open" });
    assert.deepEqual([f.status, f.stdout, f.stderr], [0, "", ""]);
  } finally {
    chmodSync(dir, 0o700);
  }
  assert.ok(!existsSync(join(dir, "seen.json")));
});

test("gate.mjs denies a subagent's call with JSON at exit 0, and nothing in fixture mode", () => {
  const dir = setup({ limits: limitsOf(96, { reset: new Date(Date.now() + 2 * 3_600_000).toISOString(), fetchedAt: new Date().toISOString() }), pause: flaggedPause("yes", new Date(Date.now() + 2 * 3_600_000).toISOString()) });
  const { root, cwd } = project(true);
  const input = { agent_id: "a1", agent_type: "general-purpose", tool_name: "Bash", cwd };
  const r = gate(dir, input);
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.hookSpecificOutput.permissionDecision, "deny");
  assert.match(j.hookSpecificOutput.permissionDecisionReason, /^Budget pause: the 5h limit is at 96%/);
  assert.ok(existsSync(join(root, ".session", "agents", "PAUSE")));
  const f = gate(dir, { ...input, agent_id: "a2" }, { EVAL_MODEL_BUDGET_FIXTURE: "open" });
  assert.deepEqual([f.status, f.stdout], [0, ""]);
  assert.equal(Object.keys(readJ(join(dir, "grace.json")).agents).length, 1, "fixture mode reads and writes nothing");
});

test("gate.mjs: bad stdin, 2 MB stdin, missing files, bad JSON give exit 0 and no output", () => {
  const dir = setup();
  const bad = setup();
  writeFileSync(join(bad, "limits.json"), "{nope");
  writeFileSync(join(bad, "pause.json"), "[1,2");
  writeFileSync(join(bad, "config.json"), "x");
  writeFileSync(join(bad, "grace.json"), "{}}");
  const big = JSON.stringify({ agent_id: "a1", pad: "x".repeat(2 * 1024 * 1024) });
  for (const [d, input] of [[dir, "not json"], [dir, '{"agent_id": '], [dir, ""], [dir, big], [dir, { agent_id: "a1" }], [bad, { agent_id: "a1", cwd: tempDir() }], [dir, '"agent_id"'], [dir, '{"agent_id":["x"]}']]) {
    const r = gate(d, input);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "");
  }
});

test("gate.mjs next to a broken pause.mjs or files.mjs still exits 0 silently", () => {
  const dir = setup();
  for (const name of ["pause.mjs", "files.mjs"]) {
    const scripts = tempDir();
    writeFileSync(join(scripts, "gate.mjs"), readFileSync(GATE));
    for (const broken of ["export const x = ;\n", 'throw new Error("broken");\n']) {
      writeFileSync(join(scripts, name), broken);
      const r = spawnSync(process.execPath, [join(scripts, "gate.mjs")], { encoding: "utf8", env: safeEnv(dir), input: JSON.stringify({ agent_id: "a1", tool_name: "Bash" }), timeout: 10_000 });
      assert.deepEqual([r.status, r.stdout, r.stderr], [0, "", ""], `${name}: ${broken}`);
    }
  }
});

// ---------- review fixes (R1.6) ----------

test("one odd high reading never pauses, through holdDrops as refresh runs it: 50, 96, 50, 50", () => {
  const cfg = cfgOf({ limit_auto_pause: "on" });
  let prev = null;
  let pause = null;
  let t = NOW;
  for (const used of [50, 96, 50, 50]) {
    const next = holdDrops(prev, limitsOf(used, { fetchedAt: new Date(t).toISOString() }), t);
    pause = pauseWindows(pause, next, cfg, prev);
    assert.equal(pause.flagged, false, `after ${used} (stored ${next.five_hour.used}, held ${next.held?.five_hour})`);
    assert.equal(pauseState(pause, next, cfg, t).active, false);
    prev = next;
    t += 15 * MIN;
  }
});

test("agentStart and the gate's no-pause path remove a PAUSE file left from a reset window", () => {
  for (const via of ["agentStart", "gate"]) {
    const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
    const { root, cwd } = project(true);
    assert.ok(gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW }));
    const file = join(root, ".session", "agents", "PAUSE");
    assert.ok(existsSync(file));
    // The reset passes in one long turn: no prompt hook runs.
    const after = Date.parse(RESET) + 5 * MIN;
    const next = limitsOf(3, { reset: "2026-12-23T19:03:00Z" });
    if (via === "agentStart") {
      assert.equal(agentStart(ctxOf(dir, { limits: next, nowMs: after, cwd })).out, "");
    } else {
      writeAtomic(join(dir, "limits.json"), next);
      assert.equal(gateRun(dir, { agent_id: "a9", cwd }, { nowMs: after }), "");
    }
    assert.ok(!existsSync(file), via);
    assert.deepEqual(readJ(join(dir, "grace.json")).pauseFiles, [], via);
  }
});

test("the resume sentence is still due 9 hours after the reset, and after an early end", () => {
  const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  const a = project(true);
  assert.ok(gateRun(dir, { agent_id: "a1", cwd: a.cwd }, { nowMs: NOW }));
  const late = Date.parse(RESET) + 9 * 3_600_000;
  assert.equal(onHook(ctxOf(dir, { limits: limitsOf(10, { reset: new Date(late + 3_600_000).toISOString() }), nowMs: late, cwd: a.cwd })).extra.pause.resumeDue, true);
  // An early reset: the reading's window moved before the old reset time.
  const early = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  assert.ok(gateRun(early, { agent_id: "a1", cwd: a.cwd }, { nowMs: NOW }));
  const h = onHook(ctxOf(early, { limits: limitsOf(2, { reset: "2026-12-23T17:00:00Z" }), nowMs: NOW + 10 * MIN, cwd: a.cwd }));
  assert.equal(h.extra.pause.resumeDue, true);
  // Off only because the reset is near: not over yet.
  const near = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  assert.ok(gateRun(near, { agent_id: "a1", cwd: a.cwd }, { nowMs: NOW }));
  assert.equal(onHook(ctxOf(near, { nowMs: Date.parse(RESET) - 10 * MIN, cwd: a.cwd })).extra.pause.resumeDue, false);
});

test("a hand-made PAUSE file is never removed", async () => {
  const dir = setup({ limits: limitsOf(50) });
  const { root, cwd } = project(true);
  const file = join(root, ".session", "agents", "PAUSE");
  mkdirSync(join(root, ".session", "agents"), { recursive: true });
  writeFileSync(file, "stop, please\n");
  writeAtomic(join(dir, "grace.json"), { v: 1, window: RESET, agents: {}, pauseFiles: [file], roots: [], resumed: [] });
  onHook(ctxOf(dir, { limits: limitsOf(50), cwd }));
  agentStart(ctxOf(dir, { limits: limitsOf(50), cwd }));
  await pauseCommand({ ...ctxOf(dir), args: ["off"] });
  clearPauseFiles(dir);
  assert.equal(readFileSync(file, "utf8"), "stop, please\n");
});

test("clearPauseFiles removes the listed PAUSE files (for enabled=off and uninstall)", () => {
  const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  const { root, cwd } = project(true);
  assert.ok(gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW }));
  clearPauseFiles(dir);
  assert.ok(!existsSync(join(root, ".session", "agents", "PAUSE")));
  assert.deepEqual(readJ(join(dir, "grace.json")).pauseFiles, []);
  clearPauseFiles(join(tempDir(), "missing"));
});

test("config set enabled=off and uninstall --yes remove the listed PAUSE files; transcripts=off drops the cost files", () => {
  const BUDGET = fileURLToPath(new URL("../skills/agent-budget/scripts/budget.mjs", import.meta.url));
  const cli = (dir, ...args) => spawnSync(process.execPath, [BUDGET, ...args], { encoding: "utf8", env: safeEnv(dir, { MODEL_BUDGET_NO_JOB: "1" }), timeout: 20_000 });
  for (const args of [["config", "set", "enabled=off"], ["uninstall", "--yes"]]) {
    const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
    const { root, cwd } = project(true);
    assert.ok(gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW }));
    const file = join(root, ".session", "agents", "PAUSE");
    assert.ok(existsSync(file));
    assert.equal(cli(dir, ...args).status, 0, args.join(" "));
    assert.ok(!existsSync(file), args.join(" "));
  }
  const dir = setup({ config: resolveConfig({ transcripts: "on" }) });
  writeFileSync(join(dir, "costs.json"), "{}");
  writeFileSync(join(dir, "agents.log"), "");
  assert.equal(cli(dir, "config", "set", "pace=on").status, 0);
  assert.ok(existsSync(join(dir, "costs.json")), "kept while transcripts stay on");
  assert.equal(cli(dir, "config", "set", "transcripts=off").status, 0);
  assert.ok(!existsSync(join(dir, "costs.json")) && !existsSync(join(dir, "agents.log")));
});

test("a reset more than 6 hours away is not trusted", () => {
  const far = new Date(NOW + 7 * 3_600_000).toISOString();
  assert.equal(pauseState(flaggedPause("yes", far), limitsOf(96, { reset: far }), cfgOf(), NOW).active, false);
});

test("grace.json at its caps stays under 16 KB", () => {
  const dir = setup();
  const long = (i) => `/${String(i).padStart(4, "0")}${"x".repeat(MAX_PATH - 40)}/.session/agents/PAUSE`;
  const agents = {};
  for (let i = 0; i < MAX_AGENTS + 20; i++) agents[(0xa0000000 + i).toString(16)] = { first: NOW + i, n: 6 };
  const raw = { v: 1, window: RESET, agents, pauseFiles: Array.from({ length: 30 }, (_, i) => long(i)), roots: Array.from({ length: 30 }, (_, i) => long(i).slice(0, MAX_PATH)), resumed: Array.from({ length: 30 }, (_, i) => long(i).slice(0, MAX_PATH)), refreshAt: NOW };
  writeAtomic(join(dir, "grace.json"), fitGrace(parseGrace(raw)), { compact: true });
  const g = parseGrace(raw);
  assert.equal(Object.keys(g.agents).length, MAX_AGENTS);
  assert.ok(g.pauseFiles.length <= MAX_LIST && g.roots.length <= MAX_LIST);
  assert.ok(statSync(join(dir, "grace.json")).size < 16 * 1024, String(statSync(join(dir, "grace.json")).size));
  // What is kept still parses back whole: the newest pause files stay longest.
  const back = parseGrace(readJ(join(dir, "grace.json")));
  assert.ok(back.pauseFiles.length > 0 && back.window === RESET);
});

test("the gate's race branch keeps nothing of the cancelled pause", () => {
  const dir = setup({ limits: limitsOf(96), pause: flaggedPause("yes") });
  const { cwd } = project(true);
  gateRun(dir, { agent_id: "a1", cwd }, { nowMs: NOW, afterRead: () => writeAtomic(join(dir, "pause.json"), flaggedPause("no")) });
  const g = readJ(join(dir, "grace.json"));
  assert.deepEqual([g.window, g.agents, g.roots, g.pauseFiles], [null, {}, [], []]);
});

test("twelve subagents at the gate together: every grace entry is kept (grace.lock, W3.3 m1)", async () => {
  const dir = realpathSync(tempDir());
  const repo = realpathSync(tempDir());
  mkdirSync(join(repo, ".git"));
  const now = Date.now();
  const reset = new Date(now + 2 * 3_600_000).toISOString();
  writeFileSync(join(dir, "config.json"), JSON.stringify({ limit_auto_pause: "on" }));
  writeFileSync(join(dir, "limits.json"), JSON.stringify({ version: 1, fetched_at: new Date(now).toISOString(), five_hour: { used: 96, resets_at: reset }, seven_day: { used: 30, resets_at: new Date(now + 3 * 86_400_000).toISOString() }, fable: null, last_error: null }));
  writeFileSync(join(dir, "pause.json"), JSON.stringify({ v: 1, window: reset, highReads: 2, flagged: true, answer: null }));
  const run = (id) =>
    new Promise((res) => {
      const c = spawn(process.execPath, [GATE], { env: safeEnv(dir), stdio: ["pipe", "pipe", "ignore"] });
      let out = "";
      c.stdout.on("data", (d) => (out += d));
      c.on("close", (code) => res({ code, out }));
      c.stdin.end(JSON.stringify({ agent_id: id, cwd: repo, tool_name: "Bash" }));
    });
  const ids = Array.from({ length: 12 }, (_, i) => `agent${i}`);
  const rs = await Promise.all(ids.map(run));
  assert.ok(rs.every((r) => r.code === 0 && /"deny"/.test(r.out)), "each first call is denied (R1)");
  const g = JSON.parse(readFileSync(join(dir, "grace.json"), "utf8"));
  assert.equal(Object.keys(g.agents).length, 12);
  assert.equal(existsSync(join(dir, "grace.lock")), false, "the lock is released");
});

test("a second pause in the same 5h window: a continued agent gets R1 again, and the resume sentence comes again (W3.3 m9)", () => {
  const dir = realpathSync(tempDir());
  const repo = realpathSync(tempDir());
  mkdirSync(join(repo, ".git"));
  const T = Date.parse("2026-12-23T10:00:00Z");
  const W = "2026-12-23T13:00:00Z";
  const cfg = cfgOf({ limit_auto_pause: "on" });
  writeFileSync(join(dir, "config.json"), JSON.stringify({ limit_auto_pause: "on" }));
  const lim = (used, t) => ({ version: 1, fetched_at: new Date(t).toISOString(), five_hour: { used, resets_at: W }, seven_day: { used: 30, resets_at: "2026-12-27T00:00:00Z" }, fable: null, last_error: null });
  const set = (used, t, flagged) => {
    writeFileSync(join(dir, "limits.json"), JSON.stringify(lim(used, t)));
    writeFileSync(join(dir, "pause.json"), JSON.stringify({ v: 1, window: W, highReads: flagged ? 2 : 0, flagged, answer: null }));
  };
  const reason = (out) => (out ? JSON.parse(out).hookSpecificOutput.permissionDecisionReason : "");
  set(96, T, true);
  assert.match(reason(gateRun(dir, { agent_id: "a1", cwd: repo }, { nowMs: T })), /PAUSED next/);
  for (let i = 1; i <= 7; i++) gateRun(dir, { agent_id: "a1", cwd: repo }, { nowMs: T + i * 1000 });
  // A confirmed drop under the level in the same window: the pause ends, the resume sentence is said.
  let t = T + 20 * MIN;
  set(60, t, false);
  const h = onHook({ ...ctxOf(dir), cfg, limits: parseLimits(lim(60, t)), nowMs: t, cwd: repo });
  assert.equal(h.extra.pause.resumeDue, true);
  h.said({ resume: true });
  // The level again in the same window: a1 starts over with R1, not "Stop now".
  t = T + 60 * MIN;
  set(97, t, true);
  assert.match(reason(gateRun(dir, { agent_id: "a1", cwd: repo }, { nowMs: t })), /PAUSED next/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "grace.json"), "utf8")).resumed, [], "the project is due a resume sentence again");
});
