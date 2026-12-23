// costs.mjs: agent cost, the log join, calibration, fan-out slots, the cost command (items 1 and 10).
// Temp folders only. The transcript parser and the prices are fakes; no real transcript is read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir, NO_MODES } from "./safe-env.mjs";
import {
  agentCost, costFromResponse, costOf, joinAgentLog, calibrate, calibration, fanoutSlots, parseCosts, parseLog,
  onRefresh, onHook, onAgentCall, agentStop, costCommand, showLines, roleFromDescription, modelFamily,
  dollarsIn, readingOf, pathHashes, findAgentFile, addSamples, rewriteLog, STOP_TRIES, COST_ROUTE,
} from "../skills/agent-budget/scripts/costs.mjs";
import { shortHash } from "../skills/agent-budget/scripts/files.mjs";
import { resolveConfig } from "../skills/agent-budget/scripts/core.mjs";
import { MAX_LINE_CHARS } from "../skills/agent-budget/scripts/transcripts.mjs";

// ---------- fakes ----------

/** Fake parser: a line {"usage":1,"u":[...entries]} gives its entries; anything else null. */
const parse = (line) => {
  const o = JSON.parse(line);
  return Array.isArray(o.u) ? o.u : null;
};
/** Fake prices: dollars per million tokens, opus 10x the base, sonnet 2x, others 1x. */
const usdOf = ({ model, input = 0, output = 0, cache_read = 0, cache_5m = 0, cache_1h = 0 }) => {
  const m = model.includes("opus") ? 10 : model.includes("sonnet") ? 2 : 1;
  return (m * (input + 5 * output + 0.1 * cache_read + 1.25 * cache_5m + 2 * cache_1h)) / 1e6;
};
const usageLine = (key, model, at, fields) => JSON.stringify({ type: "assistant", timestamp: at, usage: 1, u: [{ key, model, at, input: 0, output: 0, cache_read: 0, cache_5m: 0, cache_1h: 0, ...fields }] });
const T0 = Date.parse("2026-12-22T10:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const S = (ms) => Math.floor(ms / 1000);

const cfg = (over = {}) => resolveConfig({ transcripts: "on", ...over });
// env points CLAUDE_CONFIG_DIR into the temp folder, so a test that forgets `projects` never lists real transcripts.
const ctxFor = (dir, over = {}) => ({ dir, cfg: cfg(), limits: null, history: null, nowMs: T0, env: { CLAUDE_CONFIG_DIR: join(dir, "claude-config") }, cwd: dir, platform: process.platform, input: null, args: [], others: null, ...over });

// ---------- small helpers ----------

test("role tags and model families", () => {
  assert.equal(roleFromDescription("[build] W1.5 cost"), "build");
  assert.equal(roleFromDescription("Fix it [MECH]"), "mech");
  assert.equal(roleFromDescription("[check] and [plan]"), "check");
  assert.equal(roleFromDescription("no tag"), "any");
  assert.equal(roleFromDescription(undefined), "any");
  assert.equal(modelFamily("claude-opus-5-5[1m]"), "opus");
  assert.equal(modelFamily("claude-haiku-5-5"), "haiku");
  assert.equal(modelFamily("Fable"), "fable");
  assert.equal(modelFamily("gpt"), "other");
  assert.equal(COST_ROUTE, "transcript");
});

// ---------- agentCost ----------

test("agentCost: growing repeats count once at their final numbers, per model, with minutes", async () => {
  const d = tempDir();
  const f = join(d, "agent-a1.jsonl");
  const lines = [
    JSON.stringify({ type: "user", timestamp: iso(T0) }),
    usageLine("m1/r1", "claude-opus-5-5", iso(T0 + 60_000), { input: 100, output: 10 }),
    usageLine("m1/r1", "claude-opus-5-5", iso(T0 + 61_000), { input: 100, output: 400 }), // grows
    usageLine("m1/r1", "claude-opus-5-5", iso(T0 + 62_000), { input: 100, output: 400 }), // plain repeat
    "not json at all",
    usageLine("m2/r2", "claude-sonnet-5-5", iso(T0 + 10 * 60_000), { input: 1000, cache_read: 5000 }),
    JSON.stringify({ usage: 1, u: "garbage" }),
  ];
  writeFileSync(f, `${lines.join("\n")}\n`);
  const c = await agentCost(f, (l) => (l.startsWith("{") ? parse(l) : null), { usdOf });
  const want = usdOf({ model: "opus", input: 100, output: 400 }) + usdOf({ model: "sonnet", input: 1000, cache_read: 5000 });
  assert.equal(c.model, "opus");
  assert.ok(Math.abs(c.usd - want) < 1e-4, `${c.usd} vs ${want}`);
  assert.equal(c.tok, 100 + 400 + 1000 + 5000);
  assert.equal(c.min, 10);
  assert.equal(c.t, T0 + 10 * 60_000);
});

test("agentCost: iterations at two models, a throwing parser line, and a missing file", async () => {
  const d = tempDir();
  const f = join(d, "a.jsonl");
  const it = JSON.stringify({ usage: 1, u: [{ key: "k", model: "haiku", input: 10 }, { key: "k", model: "opus", output: 100 }] });
  writeFileSync(f, `${it}\n{"usage": broken\n`);
  const c = await agentCost(f, parse, { usdOf });
  assert.equal(c.model, "opus");
  assert.equal(c.tok, 110);
  assert.equal(await agentCost(join(d, "none.jsonl"), parse, { usdOf }), null);
  assert.equal(await agentCost(null, parse, { usdOf }), null);
});

test("agentCost flags a default price (dp), and parseCosts keeps a good dp only", async () => {
  const d = tempDir();
  const f = join(d, "a.jsonl");
  writeFileSync(f, `${usageLine("k1", "claude-opus-5-5", iso(T0), { input: 10 })}\n`);
  assert.equal((await agentCost(f, parse, { usdOf })).dp, false);
  writeFileSync(f, `${usageLine("k1", "claude-opus-5-5", iso(T0), { input: 10 })}\n${usageLine("k2", "claude-opus-9-9", iso(T0 + 1000), { input: 10 })}\n`);
  assert.equal((await agentCost(f, parse, { usdOf })).dp, true);
  assert.equal(parseCosts({ v: 1, dp: 1_800_000_000 }).dp, 1_800_000_000);
  for (const bad of [-1, "1", 1e12, null]) assert.equal(parseCosts({ v: 1, dp: bad }).dp, 0);
});

test("fanoutSlots after a 5h reset: used 0 and the full 300 minutes give room up to the cap", () => {
  const n = fanoutSlots({ used: 0, resetsInMin: 300, cost: { points: 10, ppd: 1, min: 30 }, cap: 6, mode: "open" });
  assert.ok(Number.isInteger(n) && n >= 2 && n <= 6, String(n));
  assert.equal(fanoutSlots({ used: 0, resetsInMin: 300, cap: 6, mode: "open" }), 3, "fixed numbers before calibration");
});

test("agentCost streams a 5 MB transcript", async () => {
  const d = tempDir();
  const f = join(d, "big.jsonl");
  const filler = `${JSON.stringify({ type: "user", text: "x".repeat(1000) })}\n`;
  const chunk = filler.repeat(5200);
  writeFileSync(f, `${usageLine("a", "opus", iso(T0), { output: 1000 })}\n${chunk}${usageLine("b", "opus", iso(T0 + 120_000), { output: 1000 })}\n`);
  assert.ok(statSync(f).size > 5 * 1024 * 1024);
  let calls = 0;
  const c = await agentCost(f, (l) => (calls++, parse(l)), { usdOf });
  assert.equal(c.tok, 2000);
  assert.equal(c.min, 2);
  assert.equal(calls, 2, "only lines with usage reach the parser");
});

test("costFromResponse: the final request's usage", () => {
  const c = costFromResponse({ resolvedModel: "claude-haiku-5-5", totalDurationMs: 90_000, usage: { input_tokens: 2, output_tokens: 574, cache_read_input_tokens: 3887, cache_creation_input_tokens: 1507, cache_creation: { ephemeral_5m_input_tokens: 1507, ephemeral_1h_input_tokens: 0 } } }, { usdOf });
  assert.equal(c.model, "haiku");
  assert.equal(c.tok, 5970);
  assert.equal(c.min, 1.5);
  assert.equal(costFromResponse({ status: "async_launched" }, { usdOf }), null);
});

// ---------- the log join ----------

test("joinAgentLog joins kind and cost in either order", () => {
  const now = T0;
  const t = S(now) - 60;
  const a = joinAgentLog([{ t, e: "kind", id: "a1", role: "build" }, { t, e: "cost", id: "a1", model: "opus", usd: 1, min: 3, tok: 9 }], now);
  const b = joinAgentLog([{ t, e: "cost", id: "a1", model: "opus", usd: 1, min: 3, tok: 9 }, { t, e: "kind", id: "a1", role: "build" }], now);
  for (const r of [a, b]) {
    assert.deepEqual(r.joined.map((j) => [j.id, j.role, j.model, j.usd]), [["a1", "build", "opus", 1]]);
    assert.equal(r.keep.length, 0);
  }
});

test("joinAgentLog keeps done lines for 3 days, the newest 30, so a continued agent counts only its increase (W3.3 m12)", () => {
  const now = T0;
  const done = (id, ageS) => ({ t: S(now) - ageS, e: "done", id, role: "build", usd: 1, tok: 10, end: S(now) - ageS });
  const r = joinAgentLog([done("d7h", 7 * 3600), done("d4d", 4 * 86_400), ...Array.from({ length: 35 }, (_, i) => done(`n${i}`, 8 * 3600 + i))], now);
  const ids = r.keep.map((l) => l.id);
  assert.ok(ids.includes("d7h"), "a done line 7 hours old is kept");
  assert.ok(!ids.includes("d4d"), "one 4 days old is not");
  assert.equal(ids.length, 30);
  // A continued agent's cost 7 hours later still joins with its role, as an increase.
  const c = joinAgentLog([done("d7h", 7 * 3600), { t: S(now) - 60, e: "cost", id: "d7h", model: "opus", usd: 0.5, min: 2, tok: 5 }], now);
  assert.deepEqual(c.joined.map((j) => [j.id, j.role]), [["d7h", "build"]]);
});

test("joinAgentLog keeps unjoined lines under 6 hours, joins a lone cost as any after 30 minutes", () => {
  const now = T0;
  const r = joinAgentLog(
    [
      { t: S(now) - 7 * 3600, e: "kind", id: "old", role: "plan" },
      { t: S(now) - 60, e: "kind", id: "k1", role: "plan" },
      { t: S(now) - 60, e: "cost", id: "c1", model: "sonnet", usd: 0.2, min: 1, tok: 5 },
      { t: S(now) - 40 * 60, e: "cost", id: "c2", model: "haiku", usd: 0.1, min: 1, tok: 5 },
      { t: S(now) - 60, e: "prompt", s: "0123abcd" },
      { t: S(now) - 60, e: "stop", id: "s1", p: "0123abcd", s: "0123abcd", n: 0 },
      { t: S(now) - 60, e: "bogus" },
      { t: S(now) - 60, e: "kind", id: "../etc", role: "plan" },
    ],
    now,
  );
  assert.deepEqual(r.joined.map((j) => [j.id, j.role]), [["c2", "any"]]);
  assert.deepEqual(r.keep.map((l) => l.id ?? l.e).sort(), ["c1", "k1", "prompt", "s1"]);
  assert.deepEqual(r.prompts, [S(now) - 60]);
});

// ---------- costs.json, kinds and the fallback chain ----------

test("parseCosts drops bad parts and never throws", () => {
  assert.deepEqual(parseCosts(null).kinds, {});
  const c = parseCosts({ v: 1, kinds: { "opus/build": [[1, 2], [-1, 2], "x"], "bad/kind": [[1, 1]], "opus/plan": "x" }, any: [[1, 1]], cal: [1, -1, "x"], wk: { p5: 3, pw: 1 }, rd: [[1, 2, 3, 4, 5, 0], [1]], ag: [[1, 2, 3]], cu: 5, updated: "2026-12-22T10:00:00Z" });
  assert.deepEqual(c.kinds, { "opus/build": [[1, 2]] });
  assert.deepEqual(c.cal, [1]);
  assert.equal(c.rd.length, 1);
  assert.equal(c.cu, 5);
  assert.deepEqual(parseCosts({ v: 2 }).any, []);
});

test("addSamples keeps 15 per kind and 24 kinds at most", () => {
  let c = parseCosts(null);
  c = addSamples(c, Array.from({ length: 20 }, (_, i) => ({ model: "opus", role: "build", usd: i, min: 1 })));
  assert.equal(c.kinds["opus/build"].length, 15);
  assert.equal(c.kinds["opus/build"][14][0], 19);
  const roles = ["plan", "build", "review", "check", "mech", "any"];
  const models = ["fable", "opus", "sonnet", "haiku", "other"];
  const many = models.flatMap((m) => roles.map((r) => ({ model: m, role: r, usd: 1, min: 1 })));
  c = addSamples(c, many);
  assert.ok(Object.keys(c.kinds).length <= 24);
  assert.ok(c.kinds["opus/build"], "the kind with most samples stays");
});

const stableCal = [0.5, 0.55, 0.6, 0.5, 0.45];

test("costOf: the kind, then the same model, then any, then none; points only when stable", () => {
  const c = parseCosts({ v: 1, kinds: { "opus/build": [[1, 10], [2, 20], [3, 30]], "sonnet/plan": [[0.1, 1]], "sonnet/review": [[0.2, 2], [0.3, 3]], "haiku/mech": [[0.01, 1]] }, any: [[1, 1], [2, 2], [3, 3], [4, 4]], cal: [] });
  const k = costOf(c, "opus/build");
  assert.equal(k.source, "opus/build");
  assert.equal(k.usd, 2);
  assert.equal(k.min, 20);
  assert.equal(k.points, null);
  assert.equal(costOf(c, "sonnet/build").source, "sonnet (any role)");
  assert.equal(costOf(c, "haiku/mech").source, "any");
  assert.equal(costOf(parseCosts(null), "opus/build"), null);
  const s = costOf({ ...c, cal: stableCal }, "opus/build");
  assert.equal(s.ppd, 0.5);
  assert.equal(s.points, 1);
});

test("calibration: stable needs 5 samples whose newest 5 agree within a factor of 2; the median is used", () => {
  assert.equal(calibration({ cal: stableCal.slice(0, 4) }).stable, false);
  assert.equal(calibration({ cal: [0.5, 0.5, 0.5, 0.5, 1.2] }).stable, false);
  assert.equal(calibration({ cal: [0.5, 0.5, 0.5, 0.5, 0.9] }).stable, true);
  const c = calibration({ cal: [5, 0.5, 0.55, 0.6, 0.5, 0.45], wk: { p5: 30, pw: 3 } });
  assert.equal(c.stable, true);
  assert.equal(c.ppd, 0.5, "the median of the newest five, the samples that passed");
  assert.ok(Math.abs(c.ppdWeek - 0.05) < 1e-9);
  // After a move to a smaller plan the new level is used at once, not held down by older samples.
  assert.equal(calibration({ cal: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 2, 2, 2, 2, 2] }).ppd, 2);
  assert.equal(calibration({ cal: [] }).ppd, null);
});

// ---------- calibrate ----------

const RESET = S(T0) + 4 * 3600;
const WRESET = S(T0) + 5 * 86400;
/** A reading `m` minutes after T0 at `five` % (week = five / 10). */
const rd = (m, five, over = {}) => ({ t: S(T0) + m * 60, five, fiveReset: RESET, week: Math.floor(five / 10), weekReset: WRESET, held: false, ...over });
/**
 * Feed readings one by one, each a refresh, the last one 2 hours later so every span settles. Agent
 * runs are new once; prompts stay in the log, so every refresh passes them again.
 */
const run = (readings, agents = [], busyIn = null) => {
  let s = parseCosts(null);
  const prompts = agents.filter((a) => a.e === "prompt");
  const runs = agents.filter((a) => a.e !== "prompt");
  readings.forEach((r, i) => {
    s = calibrate(s, r, null, i === 0 ? [...runs, ...prompts] : prompts, busyIn);
  });
  return calibrate(s, rd(readings.at(-1).t / 60 - S(T0) / 60 + 120, readings.at(-1).five, { held: true }), null, prompts, busyIn);
};
const agent = (endMin, min, usd) => ({ t: S(T0) + endMin * 60, min, usd });

test("calibrate: a span gaining 3 points with $1 of agents gives 3 points per dollar", () => {
  const s = run([rd(0, 10), rd(15, 13)], [agent(15, 15, 1)]);
  assert.deepEqual(s.cal, [3]);
  assert.equal(s.wk.p5, 3);
});

test("calibrate: spans are joined until they gain 3 points", () => {
  const s = run([rd(0, 10), rd(15, 11), rd(30, 12), rd(45, 13)], [agent(45, 45, 1.5)]);
  assert.deepEqual(s.cal, [2]);
});

test("calibrate: a long agent is spread over three spans in proportion to time", () => {
  const s = run([rd(0, 10), rd(20, 13), rd(40, 16), rd(60, 19)], [agent(60, 60, 3)]);
  assert.deepEqual(s.cal, [3, 3, 3]);
  assert.ok(Math.abs(dollarsIn([[600, 30, 3]], 0, 300) - 0.5) < 1e-9);
  assert.ok(Math.abs(dollarsIn([[1800, 30, 3]], 0, 900) - 1.5) < 1e-9);
});

test("calibrate: a prompt, two busy sessions, a held reading, too few dollars or a new window give no sample", () => {
  const base = [rd(0, 10), rd(15, 13)];
  const ag = [agent(15, 15, 1)];
  assert.deepEqual(run(base, [...ag, { t: S(T0) + 5 * 60, e: "prompt" }]).cal, []);
  assert.deepEqual(run(base, ag, () => 2).cal, []);
  assert.deepEqual(run(base, ag, () => 1).cal, [3]);
  assert.deepEqual(run(base, ag, () => { throw new Error("x"); }).cal, []);
  assert.deepEqual(run([rd(0, 10), rd(15, 13, { held: true })], ag).cal, []);
  assert.deepEqual(run(base, [agent(15, 15, 0.4)]).cal, []);
  assert.deepEqual(run([rd(0, 10), rd(15, 13, { fiveReset: RESET + 5 * 3600 })], ag).cal, []);
  assert.deepEqual(run([rd(0, 13), rd(15, 10)], ag).cal, []);
});

test("calibrate: busyIn gets the span in milliseconds", () => {
  const seen = [];
  run([rd(0, 10), rd(15, 13)], [agent(15, 15, 1)], (a, b) => (seen.push([a, b]), 0));
  assert.deepEqual(seen, [[T0, T0 + 15 * 60_000]]);
});

test("calibrate: a span is not judged until its end is an hour old, so a late cost still counts", () => {
  let s = parseCosts(null);
  s = calibrate(s, rd(0, 10), null, []);
  s = calibrate(s, rd(15, 13), null, []);
  s = calibrate(s, rd(30, 13), null, []);
  assert.deepEqual(s.cal, []);
  s = calibrate(s, rd(50, 13), null, [agent(15, 15, 1)]); // the retried cost arrives late
  s = calibrate(s, rd(80, 13), null, []);
  assert.deepEqual(s.cal, [3]);
  s = calibrate(s, rd(200, 13), null, []);
  assert.deepEqual(s.cal, [3], "a span is sampled once");
});

test("readingOf takes the 5h and week windows and the held flag", () => {
  const limits = { fetched_at: iso(T0), five_hour: { used: 40, resets_at: iso(T0 + 3600_000) }, seven_day: { used: 20, resets_at: iso(T0 + 86400_000) }, held: { five_hour: 41 } };
  const r = readingOf(limits);
  assert.equal(r.five, 40);
  assert.equal(r.week, 20);
  assert.equal(r.held, true);
  assert.equal(readingOf({ fetched_at: iso(T0) }), null);
});

// ---------- fan-out ----------

const cost = (usd, min, ppd = 1) => ({ usd, min, ppd, points: usd * ppd });

test("fanoutSlots: calibrated slots across used %, reset distance and cost", () => {
  // room (100 - 40) * 0.85 = 51; each agent 10 points: 5.
  assert.equal(fanoutSlots({ used: 40, resetsInMin: 200, cost: cost(10, 30), cap: 6, mode: "open" }), 5);
  // Only spend before the reset counts: 15 of 30 minutes, 5 points each: 10, capped at 6.
  assert.equal(fanoutSlots({ used: 40, resetsInMin: 15, cost: cost(10, 30), cap: 6, mode: "open" }), 6);
  assert.equal(fanoutSlots({ used: 40, resetsInMin: 15, cost: cost(10, 30), cap: 12, mode: "open" }), 10);
  // Expensive agents: at least 1.
  assert.equal(fanoutSlots({ used: 90, resetsInMin: 200, cost: cost(50, 30), cap: 6, mode: "open" }), 1);
  // Tiny agents count as 0.25 points: capped.
  assert.equal(fanoutSlots({ used: 0, resetsInMin: 200, cost: cost(0.01, 30), cap: 12, mode: "open" }), 12);
  assert.equal(fanoutSlots({ used: 40, resetsInMin: null, cost: cost(10, 30), cap: 6, mode: "open" }), 5);
});

test("fanoutSlots: the cap is shared with other sessions' agents, and their spend comes off the room", () => {
  assert.equal(fanoutSlots({ used: 0, resetsInMin: 200, cost: cost(1, 30), cap: 6, mode: "open", others: { agents: 2, usdPerHour: 0 } }), 4);
  // Others spend $20 an hour at 1 point per dollar over the agent's 30 minutes: 10 points.
  // room (100 - 40 - 10) * 0.85 = 42.5; agents 10 points: 4.
  assert.equal(fanoutSlots({ used: 40, resetsInMin: 200, cost: cost(10, 30), cap: 12, mode: "open", others: { agents: 0, usdPerHour: 20 } }), 4);
  assert.equal(fanoutSlots({ used: 0, resetsInMin: 200, cost: cost(1, 30), cap: 6, mode: "open", others: { agents: 6, usdPerHour: 0 } }), 0);
});

test("fanoutSlots: fixed 3 and 2 before calibration, minus other agents; none for tighter modes", () => {
  assert.equal(fanoutSlots({ used: 10, resetsInMin: 100, cost: null, cap: 6, mode: "open" }), 3);
  assert.equal(fanoutSlots({ used: 10, resetsInMin: 100, cost: { usd: 1, min: 1, ppd: null, points: null }, cap: 6, mode: "steady" }), 2);
  assert.equal(fanoutSlots({ used: 10, resetsInMin: 100, cost: null, cap: 6, mode: "open", others: { agents: 2 } }), 1);
  assert.equal(fanoutSlots({ used: 10, resetsInMin: 100, cost: null, cap: 2, mode: "open" }), 2);
  assert.equal(fanoutSlots({ used: 10, resetsInMin: 100, cost: null, cap: 1, mode: "open" }), 1);
  assert.equal(fanoutSlots({ used: 10, resetsInMin: 100, cost: null, cap: 6, mode: "tight" }), null);
  assert.equal(fanoutSlots({ used: 10, resetsInMin: 100, cost: null, cap: 0, mode: "open" }), null);
  assert.equal(fanoutSlots({ used: 10, resetsInMin: 100, cost: null, cap: 2.5, mode: "open" }), null);
});

// ---------- handlers ----------

const limitsAt = (nowMs, five = 20, week = 10) => ({ version: 1, fetched_at: iso(nowMs), fable_fetched_at: iso(nowMs), five_hour: { used: five, resets_at: iso(nowMs + 3 * 3600_000) }, seven_day: { used: week, resets_at: iso(nowMs + 3 * 86400_000) }, fable: null, last_error: null });

test("onHook: slotsFor gives the fixed slots with nothing measured, and a prompt event only for user prompts", () => {
  const dir = tempDir();
  const r = onHook(ctxFor(dir, { input: { hook_event_name: "PostToolUse", session_id: "sess-1" } }));
  assert.equal(r.extra.slotsFor({ used: 10, resetsInMin: 100, mode: "open", cap: 6, build: "opus" }), 3);
  assert.equal(r.extra.slotsFor({ used: 10, resetsInMin: 100, mode: "steady", cap: 6 }), 2);
  assert.equal(existsSync(join(dir, "agents.log")), false);
  onHook(ctxFor(dir, { input: { hook_event_name: "UserPromptSubmit", session_id: "sess-1", prompt: "secret words" } }));
  const log = readFileSync(join(dir, "agents.log"), "utf8");
  assert.deepEqual(parseLog(log).map((l) => [l.e, l.s]), [["prompt", shortHash("sess-1")]]);
  assert.ok(!log.includes("secret") && !log.includes("sess-1"));
  // A background agent's completion notice is not a user prompt: no event.
  onHook(ctxFor(dir, { input: { hook_event_name: "UserPromptSubmit", session_id: "sess-1", task_notification: true } }));
  assert.equal(readFileSync(join(dir, "agents.log"), "utf8"), log);
  const off = tempDir();
  onHook(ctxFor(off, { cfg: cfg({ transcripts: "off" }), input: { hook_event_name: "UserPromptSubmit", session_id: "s" } }));
  assert.equal(existsSync(join(off, "agents.log")), false);
});

test("onHook: with stable calibration, slots come from the measured build cost and other sessions", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "costs.json"), JSON.stringify({ v: 1, kinds: { "opus/build": [[10, 30], [10, 30], [10, 30]] }, any: [], cal: [1, 1, 1, 1, 1], wk: { p5: 0, pw: 0 } }));
  const r = onHook(ctxFor(dir, { others: { sessions: 1, agents: 1, usdPerHour: 0, busyIn: () => 0 } }));
  assert.equal(r.extra.slotsFor({ used: 40, resetsInMin: 200, mode: "open", cap: 12, build: "opus" }), 5);
  assert.equal(r.extra.slotsFor({ used: 40, resetsInMin: 200, mode: "open", cap: 3, build: "opus" }), 2);
  // No build model given: worked out from the line (opus builds by default).
  const r2 = onHook(ctxFor(dir, { limits: limitsAt(T0), nowMs: T0 }));
  assert.equal(r2.extra.slotsFor({ used: 40, resetsInMin: 200, mode: "open", cap: 12 }), 5);
});

/** A fake projects folder with one agent transcript. */
function projectsWith(id, lines) {
  const projects = join(tempDir(), "projects");
  const sub = join(projects, "-tmp-some-project", "sess-uuid-1", "subagents");
  mkdirSync(sub, { recursive: true });
  const file = join(sub, `agent-${id}.jsonl`);
  writeFileSync(file, lines.length ? `${lines.join("\n")}\n` : "");
  return { projects, file };
}

test("agentCost drops a line past the line cap without building it, and stops at its time limit (W3.3 m4)", async () => {
  const d = tempDir();
  const f = join(d, "long.jsonl");
  const long = `{"usage":1,"pad":"${"x".repeat(MAX_LINE_CHARS + 10)}"}`;
  writeFileSync(f, `${usageLine("a", "opus", iso(T0), { output: 1000 })}\n${long}\n${usageLine("b", "opus", iso(T0 + 60_000), { output: 500 })}\n`);
  let calls = 0;
  const c = await agentCost(f, (l) => (calls++, parse(l)), { usdOf });
  assert.equal(c.tok, 1500);
  assert.equal(calls, 2, "the long line never reaches the parser");
  // Out of time before the end: unreadable for now, priced at a later refresh.
  const many = join(d, "many.jsonl");
  writeFileSync(many, `${usageLine("a", "opus", iso(T0), { output: 1 })}\n`.repeat(5000));
  let t = 0;
  assert.equal(await agentCost(many, parse, { usdOf, clock: () => (t += 30_000) }), null);
});

test("findAgentFile follows no link: not a linked subagents folder, workflows folder or file (W3.3 m7)", { skip: process.platform === "win32" ? "links need rights on Windows" : false }, async () => {
  const { projects, file } = projectsWith("ln1", [usageLine("k", "opus", iso(T0), { output: 1 })]);
  const stop = { p: shortHash("-tmp-some-project"), s: shortHash("sess-uuid-1"), id: "ln1" };
  assert.equal(findAgentFile(projects, stop), file);
  const outside = join(tempDir(), "elsewhere");
  mkdirSync(outside);
  writeFileSync(join(outside, "agent-ln2.jsonl"), "");
  const sess2 = join(projects, "-tmp-some-project", "sess-uuid-2");
  mkdirSync(sess2);
  symlinkSync(outside, join(sess2, "subagents"));
  assert.equal(findAgentFile(projects, { p: stop.p, s: shortHash("sess-uuid-2"), id: "ln2" }), null, "linked subagents folder");
  const sub = join(projects, "-tmp-some-project", "sess-uuid-1", "subagents");
  symlinkSync(join(outside, "agent-ln2.jsonl"), join(sub, "agent-ln3.jsonl"));
  assert.equal(findAgentFile(projects, { ...stop, id: "ln3" }), null, "linked file");
  mkdirSync(join(sub, "workflows"));
  symlinkSync(outside, join(sub, "workflows", "wf_1"));
  assert.equal(findAgentFile(projects, { ...stop, id: "ln2" }), null, "linked workflow folder");
});

test("end to end: kind from the agent hook, cost at the stop, joined at refresh; nothing private stored", async () => {
  const dir = tempDir();
  const { projects, file } = projectsWith("abc123", [usageLine("m/r", "claude-opus-5-5", iso(T0), { input: 1000, output: 1000 })]);
  onAgentCall(ctxFor(dir, { input: { tool_input: { description: "[build] Secret Project Name", prompt: "TOP SECRET PROMPT" }, tool_response: { agentId: "abc123", status: "completed" } } }));
  const r = await agentStop(ctxFor(dir, { input: { agent_id: "abc123", agent_transcript_path: file, last_assistant_message: "PRIVATE" } }));
  assert.deepEqual(r, { out: "", code: 0 });
  const log = readFileSync(join(dir, "agents.log"), "utf8");
  await onRefresh({ ...ctxFor(dir, { nowMs: T0 + 60_000, limits: limitsAt(T0 + 60_000) }), prev: null, ok: true }, { parse, usdOf, projects });
  const costs = JSON.parse(readFileSync(join(dir, "costs.json"), "utf8"));
  assert.equal(costs.kinds["opus/build"].length, 1);
  assert.ok(Math.abs(costs.kinds["opus/build"][0][0] - usdOf({ model: "opus", input: 1000, output: 1000 })) < 1e-4);
  for (const text of [log, readFileSync(join(dir, "costs.json"), "utf8"), readFileSync(join(dir, "agents.log"), "utf8")]) {
    for (const bad of ["Secret", "SECRET", "PRIVATE", projects, dir, "sess-uuid-1", "-tmp-some-project"]) assert.ok(!text.includes(bad), `${bad} stored`);
  }
  if (!NO_MODES) assert.equal(statSync(join(dir, "costs.json")).mode & 0o777, 0o600);
});

test("a stop before the usage is written is retried at refresh, then joined", async () => {
  const dir = tempDir();
  const { projects, file } = projectsWith("late1", []);
  onAgentCall(ctxFor(dir, { input: { tool_input: { description: "[review] x" }, tool_response: { agentId: "late1", status: "completed" } } }));
  await agentStop(ctxFor(dir, { input: { agent_id: "late1", agent_transcript_path: file } }));
  const pending = parseLog(readFileSync(join(dir, "agents.log"), "utf8")).find((l) => l.e === "stop");
  assert.deepEqual([pending.p, pending.s, pending.n], [shortHash("-tmp-some-project"), shortHash("sess-uuid-1"), 0]);
  assert.equal(findAgentFile(projects, pending), file);
  assert.deepEqual(pathHashes(file), { p: pending.p, s: pending.s });
  // The usage line lands after the stop.
  writeFileSync(file, `${usageLine("m", "claude-sonnet-5-5", iso(T0), { output: 2000 })}\n`);
  await onRefresh({ ...ctxFor(dir, { nowMs: T0 + 60_000 }), limits: null, prev: null, ok: false }, { parse, usdOf, projects });
  const costs = JSON.parse(readFileSync(join(dir, "costs.json"), "utf8"));
  assert.equal(costs.kinds["sonnet/review"].length, 1);
  assert.deepEqual(parseLog(readFileSync(join(dir, "agents.log"), "utf8")).map((l) => [l.e, l.role]), [["done", "review"]]);
});

test("a stop whose transcript never gets usage is dropped after the bounded retries", async () => {
  const dir = tempDir();
  const { projects, file } = projectsWith("never1", []);
  await agentStop(ctxFor(dir, { input: { agent_id: "never1", agent_transcript_path: file } }));
  for (let i = 1; i <= STOP_TRIES; i++) {
    await onRefresh({ ...ctxFor(dir, { nowMs: T0 + i * 60_000 }), prev: null, ok: false }, { parse, usdOf, projects });
    const left = parseLog(readFileSync(join(dir, "agents.log"), "utf8")).filter((l) => l.e === "stop");
    assert.equal(left.length, i < STOP_TRIES ? 1 : 0, `after ${i} tries`);
  }
});

test("transcripts=off: the handlers write nothing and refresh drops costs.json and agents.log", async () => {
  const dir = tempDir();
  const off = { cfg: cfg({ transcripts: "off" }) };
  const { file } = projectsWith("x1", [usageLine("m", "opus", iso(T0), { output: 10 })]);
  onAgentCall(ctxFor(dir, { ...off, input: { tool_input: { description: "[build]" }, tool_response: { agentId: "x1" } } }));
  assert.deepEqual(await agentStop(ctxFor(dir, { ...off, input: { agent_id: "x1", agent_transcript_path: file } })), { out: "", code: 0 });
  assert.equal(existsSync(join(dir, "agents.log")), false);
  writeFileSync(join(dir, "agents.log"), "{}\n");
  writeFileSync(join(dir, "costs.json"), "{}\n");
  await onRefresh({ ...ctxFor(dir, off), prev: null, ok: true }, { parse, usdOf });
  assert.equal(existsSync(join(dir, "agents.log")), false);
  assert.equal(existsSync(join(dir, "costs.json")), false);
});

test("agentStop and onAgentCall ignore bad input", async () => {
  const dir = tempDir();
  for (const input of [null, {}, { agent_id: "../x", agent_transcript_path: "/a/b.jsonl" }, { agent_id: "a", agent_transcript_path: "/etc/passwd" }]) {
    assert.deepEqual(await agentStop(ctxFor(dir, { input })), { out: "", code: 0 });
  }
  onAgentCall(ctxFor(dir, { input: { tool_response: { agentId: "a b" } } }));
  onAgentCall(ctxFor(dir, { input: null }));
  assert.equal(existsSync(join(dir, "agents.log")), false);
});

test("a 40 KB log is read from its tail and stays under the cap after the rewrite", async () => {
  const dir = tempDir();
  const t = S(T0) - 60;
  const lines = [];
  for (let i = 0; lines.join("\n").length < 40 * 1024; i++) lines.push(JSON.stringify({ t, e: "kind", id: `agent${i}`, role: "build" }));
  writeFileSync(join(dir, "agents.log"), `${lines.join("\n")}\n`);
  await onRefresh({ ...ctxFor(dir), prev: null, ok: false }, { parse, usdOf, projects: join(dir, "none") });
  const after = readFileSync(join(dir, "agents.log"), "utf8");
  assert.ok(Buffer.byteLength(after) <= 16 * 1024, `${Buffer.byteLength(after)} bytes`);
  const kept = parseLog(after);
  assert.ok(kept.length > 100);
  assert.equal(kept.at(-1).id, `agent${lines.length - 1}`, "the newest lines are kept");
  if (!NO_MODES) assert.equal(statSync(join(dir, "agents.log")).mode & 0o777, 0o600);
});

test("refresh calibrates over good readings and costs.json stays small", async () => {
  const dir = tempDir();
  let prev = null;
  // Twenty quiet agents and readings over 5 hours: one sample a span.
  for (let i = 0; i <= 20; i++) {
    const nowMs = T0 + i * 15 * 60_000;
    const limits = limitsAt(T0, 10 + 3 * i, 5);
    limits.fetched_at = iso(nowMs);
    writeFileSync(join(dir, "agents.log"), `${JSON.stringify({ t: S(nowMs), e: "kind", id: `a${i}`, role: "build" })}\n${JSON.stringify({ t: S(nowMs), e: "cost", id: `a${i}`, model: "opus", usd: 1, min: 15, tok: 10 })}\n`);
    await onRefresh({ ...ctxFor(dir, { nowMs, limits }), prev, ok: true }, { parse, usdOf, projects: join(dir, "none") });
    prev = limits;
  }
  const raw = readFileSync(join(dir, "costs.json"), "utf8");
  assert.ok(Buffer.byteLength(raw) < 8 * 1024);
  const costs = parseCosts(JSON.parse(raw));
  assert.ok(costs.cal.length >= 5, `${costs.cal.length} samples`);
  assert.ok(costs.cal.every((x) => x === 3));
  assert.equal(calibration(costs).stable, true);
  assert.equal(costOf(costs, "opus/build").points, 3);
});

test("cost command and show lines", () => {
  const dir = tempDir();
  assert.match(costCommand(ctxFor(dir, { cfg: cfg({ transcripts: "off" }) })).out, /transcripts=on/);
  assert.match(costCommand(ctxFor(dir)).out, /No agent costs measured yet/);
  assert.match(showLines(ctxFor(dir))[0], /not stable yet/);
  writeFileSync(join(dir, "costs.json"), JSON.stringify({ v: 1, kinds: { "opus/build": [[1, 10], [2, 20], [3, 30]], "haiku/mech": [[0.01, 1]] }, any: [[1, 10], [2, 20], [3, 30], [0.01, 1]], cal: [], wk: { p5: 0, pw: 0 } }));
  const out = costCommand(ctxFor(dir)).out;
  assert.match(out, /opus\/build\s+2\.00\s+1\.00 to 3\.00\s+20\s+3\s+measured/);
  assert.match(out, /haiku\/mech .*uses any/);
  assert.match(out, /not stable yet/);
  assert.doesNotMatch(out, /% of 5h/);
  writeFileSync(join(dir, "costs.json"), JSON.stringify({ v: 1, kinds: { "opus/build": [[1, 10], [2, 20], [3, 30]] }, any: [], cal: [2, 2, 2, 2, 2], wl: [[30, 3]] }));
  const stable = costCommand(ctxFor(dir)).out;
  assert.match(stable, /% of 5h\s+% of week/);
  assert.match(stable, /measured\s+4\.0\s+0\.4/);
  assert.match(showLines(ctxFor(dir))[0], /1 of 1 kinds measured.*calibration stable/);
  for (const t of [out, stable, showLines(ctxFor(dir))[0]]) assert.ok(!t.includes("—"), "no em dashes");
});

// ---------- fix round (R1.5) ----------

const refreshAt = (dir, nowMs, projects, over = {}) => onRefresh({ ...ctxFor(dir, { nowMs, ...over }), prev: null, ok: false }, { parse, usdOf, projects });
const logOf = (dir) => parseLog(readFileSync(join(dir, "agents.log"), "utf8"));

test("two stops that never get usage do not stop refresh, and the healthy pair still joins", async () => {
  const dir = tempDir();
  const { projects } = projectsWith("s1", []);
  writeFileSync(join(projects, "-tmp-some-project", "sess-uuid-1", "subagents", "agent-s2.jsonl"), "");
  const p = shortHash("-tmp-some-project");
  const sh = shortHash("sess-uuid-1");
  const t = S(T0);
  writeFileSync(join(dir, "agents.log"), [
    { t, e: "stop", id: "s1", p, s: sh, n: 0 },
    { t, e: "stop", id: "s2", p, s: sh, n: 0 },
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
  for (let i = 1; i <= STOP_TRIES + 2; i++) {
    if (i === STOP_TRIES) {
      const more = [{ t: S(T0 + i * 60_000), e: "kind", id: "ok1", role: "plan" }, { t: S(T0 + i * 60_000), e: "cost", id: "ok1", model: "opus", usd: 1, min: 2, tok: 5 }];
      writeFileSync(join(dir, "agents.log"), readFileSync(join(dir, "agents.log"), "utf8") + more.map((l) => JSON.stringify(l)).join("\n") + "\n");
    }
    await refreshAt(dir, T0 + i * 60_000, projects);
    const stops = logOf(dir).filter((l) => l.e === "stop");
    assert.equal(stops.length, i < STOP_TRIES ? 2 : 0, `after ${i} refreshes`);
  }
  assert.equal(JSON.parse(readFileSync(join(dir, "costs.json"), "utf8")).kinds["opus/plan"].length, 1);
});

test("a stop is not priced until it has settled, so a usage line written after the stop counts", async () => {
  const dir = tempDir();
  const { projects, file } = projectsWith("part1", [usageLine("k1", "claude-opus-5-5", iso(T0 - 60_000), { output: 1000 })]);
  onAgentCall(ctxFor(dir, { input: { tool_input: { description: "[build]" }, tool_response: { agentId: "part1", status: "completed" } } }));
  await agentStop(ctxFor(dir, { input: { agent_id: "part1", agent_transcript_path: file } }));
  assert.deepEqual(logOf(dir).map((l) => l.e), ["kind", "stop"], "the hook only records the stop");
  await refreshAt(dir, T0 + 30_000, projects);
  assert.deepEqual(logOf(dir).filter((l) => l.e === "stop").map((l) => l.n), [0], "too young: not priced, no try counted");
  writeFileSync(file, `${readFileSync(file, "utf8")}${usageLine("k2", "claude-opus-5-5", iso(T0), { output: 2000 })}\n`);
  await refreshAt(dir, T0 + 90_000, projects);
  const costs = JSON.parse(readFileSync(join(dir, "costs.json"), "utf8"));
  assert.ok(Math.abs(costs.kinds["opus/build"][0][0] - usdOf({ model: "opus", output: 3000 })) < 1e-3);
});

test("a continued agent counts only its increase, with its own role and minutes", async () => {
  const dir = tempDir();
  const { projects, file } = projectsWith("cont1", [JSON.stringify({ type: "user", timestamp: iso(T0) }), usageLine("k1", "claude-opus-5-5", iso(T0 + 10 * 60_000), { output: 2000 })]);
  onAgentCall(ctxFor(dir, { input: { tool_input: { description: "[build]" }, tool_response: { agentId: "cont1", status: "completed" } } }));
  await agentStop(ctxFor(dir, { nowMs: T0 + 10 * 60_000, input: { agent_id: "cont1", agent_transcript_path: file } }));
  await refreshAt(dir, T0 + 12 * 60_000, projects);
  // An hour later the agent is continued: more lines in the same transcript, a second stop, no new kind line.
  writeFileSync(file, `${readFileSync(file, "utf8")}${JSON.stringify({ type: "user", timestamp: iso(T0 + 70 * 60_000) })}\n${usageLine("k2", "claude-opus-5-5", iso(T0 + 75 * 60_000), { output: 3000 })}\n`);
  await agentStop(ctxFor(dir, { nowMs: T0 + 75 * 60_000, input: { agent_id: "cont1", agent_transcript_path: file } }));
  await refreshAt(dir, T0 + 77 * 60_000, projects);
  const costs = JSON.parse(readFileSync(join(dir, "costs.json"), "utf8"));
  const a = usdOf({ model: "opus", output: 2000 });
  const b = usdOf({ model: "opus", output: 3000 });
  const k = costs.kinds["opus/build"];
  assert.equal(k.length, 2);
  assert.ok(Math.abs(k[0][0] - a) < 1e-3 && Math.abs(k[1][0] - b) < 1e-3, JSON.stringify(k));
  assert.deepEqual([k[0][1], k[1][1]], [10, 5]);
  assert.ok(Math.abs(costs.ag.reduce((s, r) => s + r[2], 0) - (a + b)) < 1e-3, "calibration dollars are the real spend");
  // A third stop with nothing new adds nothing.
  await agentStop(ctxFor(dir, { nowMs: T0 + 80 * 60_000, input: { agent_id: "cont1", agent_transcript_path: file } }));
  await refreshAt(dir, T0 + 82 * 60_000, projects);
  assert.equal(JSON.parse(readFileSync(join(dir, "costs.json"), "utf8")).kinds["opus/build"].length, 2);
});

test("a stop older than 6 hours is dropped without a read; duplicate stops of one id count once", async () => {
  const dir = tempDir();
  const { projects } = projectsWith("dup1", [usageLine("k", "opus", iso(T0), { output: 10 })]);
  const p = shortHash("-tmp-some-project");
  const sh = shortHash("sess-uuid-1");
  writeFileSync(join(dir, "agents.log"), [
    { t: S(T0) - 7 * 3600, e: "stop", id: "old1", p, s: sh, n: 0 },
    { t: S(T0), e: "stop", id: "dup1", p, s: sh, n: 0 },
    { t: S(T0), e: "stop", id: "dup1", p, s: sh, n: 1 },
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
  await refreshAt(dir, T0 + 31 * 60_000, projects);
  assert.equal(JSON.parse(readFileSync(join(dir, "costs.json"), "utf8")).any.length, 1);
  assert.ok(!logOf(dir).some((l) => l.id === "old1"));
});

test("the log rewrite keeps lines a hook appended meanwhile", () => {
  const dir = tempDir();
  const path = join(dir, "agents.log");
  writeFileSync(path, `${JSON.stringify({ t: 1, e: "prompt", s: "0123abcd" })}\n`);
  const size = statSync(path).size;
  writeFileSync(path, `${readFileSync(path, "utf8")}${JSON.stringify({ t: 2, e: "kind", id: "late", role: "mech" })}\n`);
  rewriteLog(path, [{ t: 1, e: "kind", id: "kept", role: "plan" }], size);
  assert.deepEqual(parseLog(readFileSync(path, "utf8")).map((l) => l.id), ["kept", "late"]);
});

test("prompts closer than a minute apart are kept as one at the rewrite", () => {
  const t = S(T0) - 600;
  const r = joinAgentLog([0, 10, 50, 70, 200].map((d) => ({ t: t + d, e: "prompt", s: "0123abcd" })), T0);
  assert.deepEqual(r.keep.map((l) => l.t - t), [0, 70, 200]);
  assert.equal(r.prompts.length, 5);
});

test("agentCost keeps the highest numbers per key, so a shrinking repeat adds nothing", async () => {
  const d = tempDir();
  const f = join(d, "a.jsonl");
  writeFileSync(f, [400, 100, 400].map((o) => usageLine("k", "opus", iso(T0), { output: o })).join("\n") + "\n");
  assert.equal((await agentCost(f, parse, { usdOf })).tok, 400);
});

test("calibrate: weekly sums add both or neither; an old span start or a broken busyIn gives no sample", () => {
  const ag = [agent(15, 15, 1)];
  const s = run([rd(0, 10), rd(15, 13, { weekReset: WRESET + 6 * 86400 })], ag);
  assert.deepEqual(s.cal, [3]);
  assert.deepEqual(s.wk, { p5: 0, pw: 0 });
  const ok = run([rd(0, 10), rd(15, 30)], [agent(15, 15, 2)]);
  assert.deepEqual(ok.wk, { p5: 20, pw: 2 });
  assert.deepEqual(run([rd(0, 10), rd(15, 13)], ag, () => NaN).cal, []);
  // The start reading is older than the prompts the log keeps: the span cannot be checked.
  let c = parseCosts(null);
  c = calibrate(c, rd(0, 10), null, []);
  c = calibrate(c, rd(15, 10), null, ag);
  c = calibrate(c, rd(15 + 6 * 60 + 30, 13), null, []);
  c = calibrate(c, rd(15 + 8 * 60, 13), null, []);
  assert.deepEqual(c.cal, []);
});

test("costs.json stays under 10 KB in the worst case (widest values, every list full)", () => {
  const big = () => [999.999, 1439.9];
  const roles = ["plan", "build", "review", "check", "mech", "any"];
  const kinds = {};
  for (const m of ["fable", "opus", "sonnet", "haiku"]) for (const r of roles) kinds[`${m}/${r}`] = Array.from({ length: 15 }, (_, i) => big(i));
  const raw = {
    v: 1, kinds, any: Array.from({ length: 15 }, (_, i) => big(i)), cal: Array.from({ length: 15 }, () => 123.4567),
    wl: Array.from({ length: 15 }, () => [100, 100]),
    rd: Array.from({ length: 60 }, (_, i) => [1766400000 + i, 100, 1766500000, 100, 1767000000, 1]),
    ag: Array.from({ length: 80 }, (_, i) => [1766400000 + i, 1439.9, 999.999]), cu: 1766400000, updated: "2026-12-22T10:00:00.000Z",
  };
  const parsed = parseCosts(raw);
  assert.equal(Object.keys(parsed.kinds).length, 24);
  const bytes = Buffer.byteLength(`${JSON.stringify(parsed)}\n`);
  assert.ok(bytes < 10 * 1024, `${bytes} bytes`);
  assert.equal(parseCosts({ v: 1, any: [[1000.5, 1], [1, 1440]] }).any.length, 0, "values past the bounds are dropped");
});
