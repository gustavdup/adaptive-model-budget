// Tests for 1.3.0: effort that follows the picked model, the enough-left rule, 5h advice that
// looks at the reset time, the 5h floor, when_out, the hard and session-model sentences, the line
// cap, the agent hook and the Fable name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { safeEnv, tempDir } from "./safe-env.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BLOCKS, emptyHistory, maxBlockUse } from "../skills/agent-budget/scripts/history.mjs";
import {
  BURST, DEFAULT_EFFORT, FIT_LINE, NEAR_RESET_MIN, SENTENCES, SPARE_MARGIN, WINDOW_MIN, budgetWindow, buildBudget, burnBound, effortFor, fullConfig, leanFloor,
  pacedWindows, parseLimits, resolveConfig, rolesFor, spareWindows, windowsFromUsage,
} from "../skills/agent-budget/scripts/core.mjs";
import { OWN_FILES, agentHook, applySettings, writeAtomic } from "../skills/agent-budget/scripts/budget.mjs";

process.env.TZ = "UTC";
const MIN = 60_000;
const H = 60;
const D = 24 * H;
const WEEK = WINDOW_MIN.seven_day;
const NOW = Date.parse("2026-12-10T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const winAt = (t) => (used, inMin, severity) => ({ used, resets_at: iso(t + inMin * MIN), ...(severity ? { severity } : {}) });
const win = winAt(NOW);
const limitsAt = (t, over = {}) => {
  const w = winAt(t);
  return { version: 1, fetched_at: iso(t - MIN), fable_fetched_at: iso(t - MIN), five_hour: w(20, 3 * H), seven_day: w(20, 4 * D), fable: w(20, 4 * D), last_error: null, ...over };
};
const limits = (over = {}) => limitsAt(NOW, over);
const cfg = resolveConfig(null);
const line = (over, config = cfg, history = null) => buildBudget(limits(over), config, NOW, history).line;
const SCRIPT = join(fileURLToPath(new URL("../skills/agent-budget/scripts/", import.meta.url)), "budget.mjs");
const cli = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv(dir) });
const tmp = () => tempDir("model-budget-test-");
const HARD = "Hard tasks: plan and review one effort level up.";
const DOWN = "Session model: if yours is dearer than the build model, build in a subagent too, and tell the user once to switch model.";
const ASK = "Before a large task, ask the user once: go on lean, or wait for the reset.";
const DELEGATE = /Medium and large tasks: review in a subagent; (for large ones, plan on the plan model first|large: plan first)\./;

// ---------- effort follows the picked model ----------

test("a Fable limit that is used up does not lower the effort of the Opus that stands in", () => {
  assert.match(line({ fable: win(100, 4 * D) }), /Fable 100% exhausted\. Plan opus high, build opus medium, review opus high, mechanical sonnet low\./);
});

test("with Fable nearly out, only the role still on Fable uses the out row", () => {
  assert.match(line({ fable: win(92, 4 * D) }), /Plan opus high, build opus medium, review opus high, final check fable low, mechanical sonnet low\./);
});

test("a tight week still lowers the effort of every role", () => {
  assert.match(line({ seven_day: win(80, 4 * D) }), /Plan opus medium, build opus medium, review opus medium, final check fable medium, mechanical sonnet low\./);
});

test("effortFor uses the Fable mode only for the roles the config puts on Fable", () => {
  const all = { plan: "fable", build: "fable", review: "fable", final_check: "fable", mechanical: "sonnet" };
  assert.deepEqual(effortFor("out", "open", DEFAULT_EFFORT, all), { ...DEFAULT_EFFORT.out, mechanical: "low" });
  const none = { plan: "opus", build: "opus", review: "opus", final_check: "none", mechanical: "sonnet" };
  assert.deepEqual(effortFor("exhausted", "open", DEFAULT_EFFORT, none), DEFAULT_EFFORT.open);
  // Without the models, the default ones are used.
  assert.equal(effortFor("exhausted", "open").plan, "high");
  assert.equal(effortFor("open", "open").review, "high");
});

test("a pace step between open and steady on the week counts when an effort row differs", () => {
  // 55 % with a day to go is on pace for 64 %: steady becomes open. With the default rows that
  // changes nothing and is undone. With a build effort that differs, it must stand.
  const over = { seven_day: win(55, D) };
  assert.match(line(over), /week 55% steady \(resets in 1d\)/);
  const custom = resolveConfig({ effort: { steady: { build: "low" } } });
  const l = line(over, custom);
  assert.match(l, /week 55% open \(on pace for 64%, resets in 1d\)/);
  assert.match(l, /build opus medium/);
});

// ---------- enough left ----------

test("burnBound: a multiple of the rate so far, once half the window has gone", () => {
  assert.equal(burnBound(50, WEEK / 2 + 1, WEEK), null, "under half gone");
  assert.equal(burnBound(50, WEEK / 2, WEEK), 50 * BURST);
  assert.ok(Math.abs(burnBound(88, 2 * H, WEEK) - (88 / (WEEK - 2 * H)) * BURST * 2 * H) < 1e-9);
  assert.equal(burnBound(50, 0, WEEK), null, "past the reset");
  assert.equal(burnBound(50, WEEK + 1, WEEK), null, "a reset time that does not fit the window");
  assert.equal(burnBound(50, 60, null), null, "pace off");
});

test("burnBound: a sure record is the biggest block, plus half, for every block still to come", () => {
  const sure = { points: 4, sure: true };
  assert.equal(burnBound(10, 10 * H, WEEK, sure), 4 * 1.5 * 3);
  assert.equal(burnBound(10, 4 * H, WEEK, sure), 4 * 1.5 * 1);
  assert.equal(burnBound(10, 1, WEEK, sure), 4 * 1.5 * 1, "a block's use can all come in its last minute");
  assert.equal(burnBound(10, 6 * D, WEEK, sure), 4 * 1.5 * 36, "a sure record answers early in the week too");
});

test("burnBound: a record that is not sure only ever raises the rate bound", () => {
  const rate = (88 / (WEEK - 2 * H)) * BURST * 2 * H;
  assert.equal(burnBound(88, 2 * H, WEEK, { points: 1, sure: false }), rate, "the rate bound is larger");
  assert.equal(burnBound(88, 2 * H, WEEK, { points: 20, sure: false }), 30, "the block bound is larger");
  assert.equal(burnBound(10, 6 * D, WEEK, { points: 1, sure: false }), null, "no rate bound yet, so no answer");
});

test("a week with more left than can be used before its reset is open, and the line says why", () => {
  const b = buildBudget(limits({ seven_day: win(85, H) }), cfg, NOW);
  assert.deepEqual([b.seven_day.mode, b.seven_day.used_mode, b.seven_day.spare], ["open", "tight", true]);
  assert.match(b.line, /week 85% open \(enough left, resets in 1h\) · Fable 20% open\. Plan fable high, build opus medium, review fable high/);
  assert.doesNotMatch(b.line, /Session model|ask the user|cannot run out/);
});

test("even a week at the out threshold is open in its last minutes", () => {
  const b = buildBudget(limits({ seven_day: win(93, 20) }), cfg, NOW);
  assert.equal(b.seven_day.mode, "open");
  assert.match(b.line, /mechanical sonnet low/);
  assert.doesNotMatch(b.line, /ask the user/);
});

test("without history the rule only fits in the last hour or two", () => {
  // 12 times the average rate is a wide margin: 88 % with 2 hours to go could still reach 100 %.
  assert.deepEqual([buildBudget(limits({ seven_day: win(88, 2 * H) }), cfg, NOW).seven_day.mode], ["tight"]);
  const b = buildBudget(limits({ seven_day: win(88, 2 * D) }), cfg, NOW);
  assert.deepEqual([b.seven_day.mode, b.seven_day.spare], ["tight", false]);
  assert.match(b.line, /week 88% tight \(resets in 2d\)/);
});

test("enough left never applies at 100 %, with Claude's critical warning, or with pace off", () => {
  assert.equal(buildBudget(limits({ seven_day: win(100, 30) }), cfg, NOW).seven_day.mode, "exhausted");
  assert.equal(buildBudget(limits({ seven_day: win(60, 30, "critical") }), cfg, NOW).seven_day.mode, "out");
  assert.equal(buildBudget(limits({ seven_day: win(85, H) }), resolveConfig({ pace: "off" }), NOW).seven_day.mode, "tight");
  // Without the bound, budgetWindow is as before.
  assert.equal(budgetWindow(win(85, H), NOW, undefined, WEEK).mode, "tight");
});

test("a window on pace for 100 % or more is never spare", () => {
  const args = (paceOf) => budgetWindow(win(85, H), NOW, undefined, WEEK, NOW, 130, paceOf, false, () => 5);
  assert.equal(args(null).spare, true);
  assert.deepEqual([args(() => 105).spare, args(() => 105).mode], [false, "tight"]);
});

test("a window needs a margin to become spare, and keeps it while any room is left", () => {
  const w = (burn, was) => budgetWindow(win(85, H), NOW, undefined, WEEK, NOW, 130, null, false, () => burn, was);
  assert.equal(w(15 - SPARE_MARGIN, false).spare, true);
  assert.equal(w(13, false).spare, false, "2 points to spare is not enough to start");
  assert.equal(w(13, true).spare, true, "but enough to stay");
  assert.equal(w(15, true).spare, false, "nothing to spare");
});

test("limits.json remembers the spare windows, so one point does not flip the mode", () => {
  // 90 % with an hour to go: the rate bound leaves about 3.5 points.
  const first = buildBudget(limits({ seven_day: win(90, H) }), cfg, NOW);
  assert.equal(first.seven_day.mode, "open");
  assert.deepEqual(spareWindows(first), { seven_day: win(90, H).resets_at });
  // One point more leaves about 2.5: not enough to start, enough to stay.
  const next = limits({ seven_day: win(91, H) });
  assert.equal(buildBudget(next, cfg, NOW).seven_day.mode, "out");
  const kept = parseLimits({ ...next, spare: spareWindows(first) });
  assert.deepEqual(kept.spare, { seven_day: win(90, H).resets_at });
  assert.equal(buildBudget(kept, cfg, NOW).seven_day.mode, "open");
  // A spare note for another week's window does not count.
  assert.equal(buildBudget(parseLimits({ ...next, spare: { seven_day: iso(NOW - 7 * D * MIN) } }), cfg, NOW).seven_day.mode, "out");
  assert.equal(parseLimits({ ...next, spare: { seven_day: "soon", other: iso(NOW) } }).spare, undefined);
});

test("a spare window is not one that pace moved tighter", () => {
  const b = buildBudget(limits({ seven_day: win(85, H) }), cfg, NOW);
  assert.deepEqual(pacedWindows(b), {});
  assert.deepEqual(spareWindows(buildBudget(limits(), cfg, NOW)), {}, "early in the week nothing is spare");
});

test("the Fable window uses the rate so far, never the weekly history", () => {
  const b = buildBudget(limits({ fable: win(80, 2 * H) }), cfg, NOW);
  assert.deepEqual([b.fable.mode, b.fable.used_mode], ["open", "tight"]);
  assert.match(b.line, /Fable 80% open \(enough left\)\. Plan fable high/);
  // 92 % with 2 hours to go: 12 times the rate so far could still reach 100 %.
  assert.equal(buildBudget(limits({ fable: win(92, 2 * H) }), cfg, NOW).fable.mode, "out");
  // A calm weekly history says nothing about Fable.
  const calm = { ...emptyHistory(), weeks: [flatWeek(1), flatWeek(1)] };
  assert.equal(buildBudget(limits({ fable: win(92, 2 * H) }), cfg, NOW, calm).fable.mode, "out");
});

function flatWeek(v = 1, c = 1) {
  return { v: new Array(BLOCKS).fill(v), c: new Array(BLOCKS).fill(c) };
}
const historyOf = (weeks) => ({ ...emptyHistory(), weeks });

test("maxBlockUse gives the biggest block, and is sure with two good weeks", () => {
  assert.equal(maxBlockUse(emptyHistory()), null);
  assert.deepEqual(maxBlockUse(historyOf([flatWeek(2)])), { points: 2, sure: false });
  assert.deepEqual(maxBlockUse(historyOf([flatWeek(2), flatWeek(3)])), { points: 3, sure: true });
  const h = historyOf([flatWeek(2), flatWeek(3)]);
  h.current.v[7] = 9;
  assert.deepEqual(maxBlockUse(h), { points: 9, sure: true }, "this week counts too");
  assert.equal(maxBlockUse(historyOf([flatWeek(0), flatWeek(0)])), null, "nothing ever used");
  assert.deepEqual(maxBlockUse(historyOf([flatWeek(0.2), flatWeek(0.2)])), { points: 1, sure: true }, "never under one point");
});

test("maxBlockUse errs high: sparse weeks, rises spread over a gap, and a held jump all count", () => {
  // A week with too few readings to be good still holds a real 15-point block.
  const sparse = { v: new Array(BLOCKS).fill(0), c: new Array(BLOCKS).fill(0) };
  sparse.v[10] = 15;
  sparse.c[10] = 1;
  assert.deepEqual(maxBlockUse(historyOf([flatWeek(1), flatWeek(1), sparse])), { points: 15, sure: true });
  // A 9-point rise spread over three half-seen blocks may all have come in one of them.
  const gap = flatWeek(1);
  [[4, 2.25], [5, 4.5], [6, 2.25]].forEach(([b, v]) => { gap.v[b] = v; gap.c[b] = 0.5; });
  assert.deepEqual(maxBlockUse(historyOf([flatWeek(1), gap])), { points: 9, sure: true });
  // A run that wraps from the last block to the first is one run.
  const wrap = flatWeek(1);
  [[BLOCKS - 1, 3], [0, 4]].forEach(([b, v]) => { wrap.v[b] = v; wrap.c[b] = 0.5; });
  assert.equal(maxBlockUse(historyOf([flatWeek(1), wrap])).points, 7);
  // A jump of more than 10 points waits for the next reading: it counts already.
  const held = historyOf([flatWeek(1), flatWeek(1)]);
  held.last = { at: iso(NOW), used: 40, resets_at: iso(NOW + D * MIN), held: 58 };
  assert.equal(maxBlockUse(held).points, 18);
  // A week where every block is half seen does not loop for ever, and counts once.
  assert.equal(maxBlockUse(historyOf([flatWeek(1, 0.5)])).points, BLOCKS);
});

test("with history, the week is open as soon as the user's biggest blocks cannot fill it", () => {
  // 76 % with 10 hours to go. No history: 12 times the rate so far is far more than the 24 left.
  assert.equal(buildBudget(limits({ seven_day: win(76, 10 * H) }), cfg, NOW).seven_day.mode, "tight");
  // Never more than 2 points in a block: at most 9 more in the 3 blocks left.
  const calm = buildBudget(limits({ seven_day: win(76, 10 * H) }), cfg, NOW, historyOf([flatWeek(2), flatWeek(2)]));
  assert.deepEqual([calm.seven_day.mode, calm.seven_day.spare], ["open", true]);
  // One block of 12 on record: 54 more is possible.
  const burst = flatWeek(2);
  burst.v[20] = 12;
  assert.equal(buildBudget(limits({ seven_day: win(76, 10 * H) }), cfg, NOW, historyOf([flatWeek(2), burst])).seven_day.mode, "tight");
  // One week of history is not sure: the wide rate bound still counts.
  assert.equal(buildBudget(limits({ seven_day: win(76, 10 * H) }), cfg, NOW, historyOf([flatWeek(2)])).seven_day.mode, "tight");
});

test("this week's own biggest block stops an early all-clear", () => {
  // 85 % with an hour to go is spare by the rate alone. A 10-point block this week says otherwise.
  const h = emptyHistory();
  h.current.v[3] = 10;
  h.current.c[3] = 1;
  assert.equal(buildBudget(limits({ seven_day: win(85, H) }), cfg, NOW, h).seven_day.mode, "tight");
});

test("the stale fallback ignores enough left", () => {
  const b = buildBudget(limits({ fetched_at: iso(NOW - 60 * MIN), seven_day: win(85, H) }), cfg, NOW);
  assert.equal(b.status, "stale");
  assert.match(b.line, /Fallback: Plan opus medium, build opus medium, review opus medium, final check fable medium/);
});

// ---------- the 5h window and its reset time ----------

test("leanFloor: the 5h mode, at most out, while tight or worse with the reset not near", () => {
  assert.equal(leanFloor("steady", 200), null);
  assert.equal(leanFloor("tight", 200), "tight");
  assert.equal(leanFloor("out", NEAR_RESET_MIN + 1), "out");
  assert.equal(leanFloor("exhausted", 200), "out");
  assert.equal(leanFloor("out", NEAR_RESET_MIN), null);
  assert.equal(leanFloor(null, 200), null);
});

test("5h nearly out with the reset hours off: lean effort, cheap mechanical, and the large-task question", () => {
  const l = line({ five_hour: win(93, 4 * H) });
  assert.match(l, /Plan fable medium, build opus low, review fable medium, mechanical haiku low\./);
  assert.match(l, new RegExp(` 5h nearly out: finish what is running; one subagent at a time, no plan or final check\\. ${ASK}$`));
  assert.doesNotMatch(l, /Hard tasks/);
});

test("5h nearly out with the reset minutes off: nothing is cut, and the line says to wait", () => {
  const l = line({ five_hour: win(93, 6) });
  assert.match(l, /Plan fable high, build opus medium, review fable high, mechanical sonnet low\./);
  assert.match(l, / 5h nearly out, but it resets in 6m: small steps and no new subagents until then\.$/);
  assert.doesNotMatch(l, /ask the user|Hard tasks/);
});

test("5h tight: lean effort and no fan-outs while the reset is far, nothing when it is near", () => {
  const far = line({ five_hour: win(80, 2 * H) });
  assert.match(far, /Plan fable medium, build opus medium, review fable medium, mechanical sonnet low\./);
  assert.match(far, / No new parallel fan-outs\.$/);
  const near = line({ five_hour: win(80, 10) });
  assert.match(near, /Plan fable high, build opus medium, review fable high, mechanical sonnet low\./);
  assert.match(near, new RegExp(`${HARD}$`));
});

test("5h limit reached: the reset time is given when it is near, and there is no question", () => {
  assert.match(line({ five_hour: win(100, 12) }), / 5h limit reached, resets in 12m: start no new subagents until then\.$/);
  const far = line({ five_hour: win(100, 3 * H) });
  assert.match(far, / 5h limit reached: start no new subagents\.$/);
  assert.doesNotMatch(far, /Medium and large tasks|ask the user|Hard tasks/);
});

test("the 5h floor never changes the plan, build or review models", () => {
  const r = rolesFor("open", "open", cfg.roles, "out");
  assert.deepEqual(r, { plan: "fable", build: "opus", review: "fable", final_check: "none", mechanical: "haiku" });
});

test("the stale fallback keeps the 5h floor and advice", () => {
  const b = buildBudget(limits({ fetched_at: iso(NOW - 60 * MIN), five_hour: win(93, 3 * H) }), cfg, NOW);
  assert.equal(b.status, "stale");
  assert.match(b.line, /Fallback: Plan opus medium, build opus low, review fable medium, mechanical haiku low\./);
  assert.match(b.line, new RegExp(`5h nearly out: finish what is running; one subagent at a time, no plan or final check\\. ${ASK}$`));
  assert.equal(b.alert, true);
});

// ---------- when_out ----------

test("when_out picks the large-task sentence", () => {
  const over = { seven_day: win(93, 3 * D) };
  assert.match(line(over), new RegExp(`${ASK}$`));
  assert.match(line(over, resolveConfig({ when_out: "lean" })), / For a large task, go on lean and say so in one line\.$/);
  assert.match(line(over, resolveConfig({ when_out: "wait" })), / Do not start a large task: tell the user when the limit resets\.$/);
});

test("no large-task sentence while nothing is nearly out, or when the week is used up", () => {
  assert.doesNotMatch(line({}), /large task[,:]/);
  assert.doesNotMatch(line({ seven_day: win(80, 4 * D) }), /ask the user once: go on lean/);
  assert.doesNotMatch(line({ seven_day: win(100, 4 * D) }), /ask the user once: go on lean/);
  // Fable nearly out blocks nothing: Opus stands in.
  assert.doesNotMatch(line({ fable: win(95, 4 * D) }), /ask the user once: go on lean/);
});

test("when_out is a setting: checked, written out and set", () => {
  assert.equal(cfg.when_out, "ask");
  const bad = resolveConfig({ when_out: "never" });
  assert.equal(bad.when_out, "ask");
  assert.deepEqual(bad.problems, ["when_out must be ask, lean, wait"]);
  assert.equal(fullConfig(resolveConfig({ when_out: "wait" })).when_out, "wait");
  assert.equal(applySettings({}, ["when_out=lean"]).when_out, "lean");
  assert.throws(() => applySettings({}, ["when_out=later"]), /when_out must be ask, lean, wait/);
});

// ---------- the hard and session-model sentences ----------

test("the hard-task sentence shows only while there is room to spend more", () => {
  assert.match(line({}), new RegExp(`${HARD}$`));
  assert.match(line({ seven_day: win(60, 2 * D) }), new RegExp(HARD), "week steady");
  assert.match(line({ fable: win(100, 4 * D) }), new RegExp(HARD), "Fable used up, but the week is open");
  assert.doesNotMatch(line({ seven_day: win(80, 4 * D) }), /Hard tasks/, "week tight");
  assert.doesNotMatch(line({ five_hour: win(80, 2 * H) }), /Hard tasks/, "5h floor");
  assert.doesNotMatch(line({ five_hour: win(93, 6) }), /Hard tasks/, "5h nearly out, even with the reset near");
});

test("the hard-task sentence never shows without a fresh reading", () => {
  assert.doesNotMatch(buildBudget(null, cfg, NOW).line, /Hard tasks/);
  assert.doesNotMatch(buildBudget(limits({ fetched_at: iso(NOW - 60 * MIN) }), cfg, NOW).line, /Hard tasks/);
});

test("the session-model sentence shows once the top model is being saved", () => {
  assert.doesNotMatch(line({}), /Session model/);
  assert.match(line({ seven_day: win(80, 4 * D) }), new RegExp(`${DOWN}$`));
  assert.match(line({ fable: win(92, 4 * D) }), new RegExp(DOWN));
  assert.doesNotMatch(line({ seven_day: win(80, 4 * D), five_hour: win(100, 3 * H) }), /Session model/, "no subagents at all");
});

// ---------- the line cap ----------

test("the least needed sentences are dropped before the cap can cut the instructions at the end", () => {
  const raw = { colour: "blue", thresholds: { tight: 200 } };
  const err = { at: iso(NOW - 2 * MIN), message: `could not find the claude command at /Users/someone/${"x".repeat(150)}/claude`, count: 2 };
  const l = buildBudget(limits({ fetched_at: iso(NOW - 30 * MIN), five_hour: win(93, 3 * H), seven_day: win(80, 4 * D), last_error: err }), resolveConfig(raw), NOW).line;
  assert.ok(l.length <= 600, `${l.length} characters`);
  assert.doesNotMatch(l, /…$/);
  assert.match(l, /5h nearly out: finish what is running/);
  assert.match(l, new RegExp(`${ASK} Settings have 2 problems, defaults used for them, and checks keep failing: tell the user once, and offer to show the model budget\\.$`));
  assert.doesNotMatch(l, /Session model|could not find the claude command/);
  assert.match(l, /Reading 30 min old\. Plan opus medium/);
  assert.match(l, DELEGATE, "the delegate sentence is never dropped");
});

test("a stale line with everything in it keeps its instructions too", () => {
  const err = { at: iso(NOW - 2 * MIN), message: `could not find the claude command at /Users/someone/${"x".repeat(150)}/claude`, count: 3 };
  const l = buildBudget(limits({ fetched_at: iso(NOW - 70 * MIN), five_hour: win(93, 3 * H), seven_day: win(80, 4 * D), last_error: err }), resolveConfig({ colour: "blue" }), NOW).line;
  assert.ok(l.length <= 600, `${l.length} characters`);
  assert.match(l, new RegExp(`${ASK} Settings have 1 problem, defaults used for them, and checks keep failing: tell the user once, and offer to show the model budget\\.$`));
  assert.match(l, DELEGATE);
});

test("a full line shortens the delegate sentence, and never leaves it out", () => {
  // A settings problem, a final check in every mode, two spare windows and the 5h limit nearly out.
  const full = resolveConfig({ colour: "blue", roles: { open: { final_check: "fable" }, out: { final_check: "fable" } } });
  const l = line({ five_hour: win(93, 4 * H + 59), seven_day: win(85, H), fable: win(80, 2 * H) }, full);
  assert.ok(l.length <= 600, `${l.length}: ${l}`);
  assert.match(l, DELEGATE);
  assert.match(l, /tell the user once, and offer to show the model budget\.$/);
  const always = resolveConfig({ colour: "blue", delegate: "always", roles: { open: { final_check: "fable" } } });
  assert.match(line({ five_hour: win(93, 4 * H + 59), seven_day: win(85, H), fable: win(80, 2 * H) }, always), /Every task: plan (on the plan model|first), then review in a subagent\./);
});

test("every line stays within the cap, keeps its delegate sentence, and leaves room for the agent hook", () => {
  const err = { at: iso(NOW - 2 * MIN), message: `could not find the claude command at /Users/someone/${"x".repeat(150)}/claude`, count: 2 };
  const configs = [cfg, resolveConfig({ colour: "blue", thresholds: { tight: 200 }, roles: { open: { final_check: "fable" }, steady: { final_check: "fable" } } }), resolveConfig({ when_out: "wait", delegate: "always" })];
  let seen = 0;
  for (const config of configs) {
    for (const age of [1, 30, 70]) {
      for (const five of [win(20, 3 * H), win(80, 2 * H), win(93, 4 * H + 59), win(93, 6), win(100, 3 * H), win(100, 12)]) {
        for (const week of [win(20, 4 * D), win(80, 4 * D), win(93, 4 * D), win(85, H), win(100, 2 * D)]) {
          for (const fable of [win(20, 4 * D), win(92, 4 * D), win(80, 2 * H), null]) {
            const b = buildBudget(limits({ fetched_at: iso(NOW - age * MIN), five_hour: five, seven_day: week, fable, last_error: age > 1 ? err : null }), config, NOW);
            seen++;
            assert.ok(b.line.length <= 592, `${b.line.length}: ${b.line}`);
            assert.doesNotMatch(b.line, /…$/);
            if (five.used < 100) assert.match(b.line, /(Medium and large tasks: review in a subagent|Every task: plan)/, b.line);
            if (config.problems.length) assert.match(b.line, /tell the user once, and offer to show the model budget\.$/, b.line);
          }
        }
      }
    }
  }
  assert.equal(seen, 3 * 3 * 6 * 5 * 4);
});

/** Two good weeks of weekday use and a heavy Thursday so far, lined up with NOW and a week reset 4 days off. */
function heavyHistory() {
  const week = () => {
    const v = new Array(BLOCKS).fill(0);
    for (let day = 1; day <= 5; day++) for (const b of [2, 3, 4]) v[day * 6 + b] = 2;
    return { v, c: new Array(BLOCKS).fill(1) };
  };
  const v = new Array(BLOCKS).fill(0);
  v[4 * 6 + 1] = 8; // Thursday 04:00 to 08:00
  v[4 * 6 + 2] = 8; // Thursday 08:00 to 12:00
  return { ...emptyHistory(), weeks: [week(), week(), week()], current: { reset: iso(NOW + 4 * D * MIN), v, c: new Array(BLOCKS).fill(1) } };
}

test("1.4.0: every line with the new sentences stays within the cap and keeps what is never dropped", () => {
  const PAUSE_ASK = /5h at \d+%: ask the user once: pause the subagents until \d+:\d\d, or let them run\?/;
  const PAUSE_ON = /5h at \d+%: subagents must checkpoint and stop; start none\. Resume after \d+:\d\d\./;
  const OTHERS = SENTENCES.others(99, 99);
  const FANOUT = SENTENCES.fanout(12);
  assert.equal(OTHERS.length, 38);
  assert.equal(FANOUT.length, 27);
  // Three failed checks (any age now), two settings problems, a final check in every mode.
  const err = { at: iso(NOW - 2 * MIN), message: `could not find the claude command at /Users/someone/${"x".repeat(150)}/claude`, count: 3 };
  const roles = { open: { final_check: "fable" }, steady: { final_check: "fable" } };
  const configs = [];
  for (const limit_auto_pause of ["ask", "on", "off"]) {
    configs.push(resolveConfig({ colour: "blue", thresholds: { tight: 200 }, roles, records: "on", fanout: 12, limit_auto_pause }));
    configs.push(resolveConfig({ colour: "blue", thresholds: { tight: 200 }, roles, records: "on", fanout: 12, limit_auto_pause, when_out: "wait", delegate: "always" }));
  }
  // The longest role text: every role sonnet medium, a final check in every mode (review finding R1.1-2).
  const row = (v) => ({ plan: v, build: v, review: v, final_check: v, mechanical: v });
  const all = (v) => Object.fromEntries(["open", "steady", "tight", "out", "exhausted"].map((m) => [m, row(v)]));
  configs.push(resolveConfig({ colour: "blue", thresholds: { tight: 200 }, roles: all("sonnet"), effort: all("medium"), records: "on", fanout: 12 }));
  const rich = { others: { sessions: 99, agents: 99 }, context: { used: 68, due: true }, slotsFor: () => 12 };
  const extras = [
    {},
    { ...rich, pause: { flagged: true, used: 96, wake: "16:29", answer: null, resumeDue: false } },
    { ...rich, pause: { flagged: true, used: 96, wake: "16:29", answer: "yes", resumeDue: false } },
    { ...rich, pause: { flagged: true, used: 96, wake: "16:29", answer: "no", resumeDue: true } },
    { ...rich, pause: { flagged: false, used: 0, wake: "16:29", answer: null, resumeDue: true } },
  ];
  const seen = { cells: 0, paceNote: 0, stripped: 0, heavy: 0, ask: 0, on: 0, reached: 0, resume: 0, others: 0, fanout: 0, nudge: 0, whenOut: 0 };
  const heavy = heavyHistory();
  for (const config of configs) {
    for (const age of [1, 20, 70]) {
      // 5h: open, tight by pace, 96 % far from and near its reset, reached.
      for (const five of [win(20, 3 * H), win(70, 2 * H), win(80, 4 * H + 24), win(96, 4 * H + 24), win(96, 6), win(100, 3 * H)]) {
        // The week: open, tight by pace, out, reached. Fable: tight by pace, out, none.
        for (const week of [win(20, 4 * D), win(60, 4 * D), win(93, 4 * D), win(99, 4 * D), win(100, 2 * D)]) {
          for (const fable of [win(62, 4 * D), win(92, 4 * D), win(100, 4 * D), null]) {
            for (const history of [null, heavy]) {
              const l = limits({ fetched_at: iso(NOW - age * MIN), fable_fetched_at: iso(NOW - age * MIN), five_hour: five, seven_day: week, fable, last_error: age > 1 ? err : null });
              // The line as 1.3.0 gave it, to know what must stay.
              const before = buildBudget(l, { ...config, limit_auto_pause: "off" }, NOW, history).line;
              for (const extra of extras) {
                const b = buildBudget(l, config, NOW, history, extra);
                const t = b.line;
                seen.cells++;
                assert.ok(t.length <= FIT_LINE, `${t.length}: ${t}`);
                assert.ok(`Budget update: ${t.replace(/^Budget: /, "")}`.length <= 600, "the agent hook form fits");
                assert.doesNotMatch(t, /…$/, t);
                assert.match(t, /tell the user once, and offer to show the model budget\.$/, t);
                if (five.used < 100) assert.match(t, /(Medium and large tasks: review in a subagent|Every task: plan)/, t);
                if ([b.five_hour, b.seven_day, b.fable].some((w) => w && w.pace !== null && w.mode !== w.used_mode && !w.spare)) {
                  seen.paceNote++;
                  if (!/on pace for/.test(t)) {
                    seen.stripped++;
                    // The pace strip is the last step: everything droppable went first.
                    assert.doesNotMatch(t, /other session|Parallel agents|Hard tasks|Session model|Heavy day|checks failed|Context 68%/, t);
                    assert.match(t, /(large: plan first|Every task: plan first, then)/, t);
                  }
                }
                if (b.day?.kind === "heavy") seen.heavy++;
                // The pause sentence: 96 % far from the reset, flagged, not off and no stored no.
                const p = extra.pause;
                const pausing = five.used === 96 && Date.parse(five.resets_at) - NOW > NEAR_RESET_MIN * MIN && p?.flagged && config.limit_auto_pause !== "off" && p.answer !== "no";
                const wantOn = pausing && (config.limit_auto_pause === "on" || p.answer === "yes");
                if (pausing && !wantOn) { assert.match(t, PAUSE_ASK, t); seen.ask++; }
                else assert.doesNotMatch(t, PAUSE_ASK, t);
                if (wantOn) { assert.match(t, PAUSE_ON, t); seen.on++; }
                else assert.doesNotMatch(t, PAUSE_ON, t);
                if (five.used === 100) {
                  assert.match(t, /5h limit reached/);
                  seen.reached++;
                }
                // Without a pause sentence, the 5h advice and the when_out sentence are as before.
                for (const keep of ["5h nearly out", "No new parallel fan-outs", "5h limit reached", "Before a large task, ask the user once", "Do not start a large task"]) {
                  if (before.includes(keep) && !pausing) assert.ok(t.includes(keep), `${keep} lost: ${t}`);
                }
                if (pausing) assert.doesNotMatch(t, /Before a large task|Do not start a large task/, t);
                if (/Before a large task|Do not start a large task/.test(t)) seen.whenOut++;
                // Left out while the 5h limit is tight or worse (thresholds are the defaults here; 70 % is
                // tight by pace on a fresh line only).
                if (p?.resumeDue && five.used < 70) {
                  assert.ok(t.includes(SENTENCES.resume()), t);
                  assert.equal(b.said.resume, true);
                  seen.resume++;
                }
                else if (p?.resumeDue && five.used >= 75) assert.equal(b.said.resume, false);
                assert.equal(b.said.resume, t.includes(SENTENCES.resume()));
                assert.equal(b.said.nudge, t.includes(" Context 68%: update the session record now."));
                if (b.said.nudge) seen.nudge++;
                if (t.includes(OTHERS)) seen.others++;
                if (t.includes(FANOUT)) seen.fanout++;
              }
            }
          }
        }
      }
    }
  }
  assert.equal(seen.cells, 7 * 3 * 6 * 5 * 4 * 2 * extras.length);
  // The sweep reaches every case it is meant to prove.
  for (const [k, n] of Object.entries(seen)) assert.ok(n > 0, `${k} never seen`);
  assert.ok(seen.stripped > 0 && seen.stripped < seen.paceNote, "pace notes are stripped only when needed");
});

// ---------- the agent hook ----------

const care = { five_hour: win(93, 3 * H), fable: null };

test("agentHook is silent while no limit needs care", () => {
  const dir = tmp();
  writeAtomic(join(dir, "limits.json"), limits());
  let spawned = 0;
  assert.equal(agentHook(dir, { nowMs: NOW, spawnRefresh: () => spawned++ }), "");
  assert.equal(spawned, 0);
  assert.equal(existsSync(join(dir, "agent-hook.json")), false);
});

test("agentHook gives the line again when the 5h limit needs care, and refreshes an old reading", () => {
  const dir = tmp();
  writeAtomic(join(dir, "limits.json"), limits({ ...care, fetched_at: iso(NOW - 20 * MIN) }));
  let spawned = 0;
  const text = agentHook(dir, { nowMs: NOW, spawnRefresh: () => spawned++ });
  assert.match(text, /^Budget update: 5h 93% out /);
  assert.match(text, /5h nearly out: finish what is running/);
  assert.ok(text.length <= 600, `${text.length} characters`);
  assert.equal(spawned, 1);
});

test("agentHook does not repeat the same news within 10 minutes", () => {
  const dir = tmp();
  writeAtomic(join(dir, "limits.json"), limits(care));
  const run = (t) => agentHook(dir, { nowMs: t, spawnRefresh: () => {} });
  assert.match(run(NOW), /^Budget update: /);
  for (let i = 1; i <= 25; i++) assert.equal(run(NOW + i * 1000), "", `call ${i}`);
  assert.equal(run(NOW + 9 * MIN), "");
  assert.match(run(NOW + 11 * MIN), /^Budget update: /, "after 10 minutes it is said again");
  assert.equal(run(NOW + 12 * MIN), "");
});

test("agentHook speaks again when the news changes, and once when the care has ended", () => {
  const dir = tmp();
  const run = (t = NOW) => agentHook(dir, { nowMs: t, spawnRefresh: () => {} });
  writeAtomic(join(dir, "limits.json"), limits({ five_hour: win(80, 2 * H) }));
  assert.match(run(), /No new parallel fan-outs\.$/);
  assert.equal(run(), "");
  writeAtomic(join(dir, "limits.json"), limits(care));
  assert.match(run(), /5h nearly out: finish what is running/, "tight became out");
  assert.equal(run(), "");
  writeAtomic(join(dir, "limits.json"), limits());
  assert.match(run(), /^Budget update: 5h 20% open /, "the all-clear, once");
  assert.equal(run(), "");
  assert.equal(run(NOW + 30 * MIN), "", "and no more after that");
});

test("agentHook survives a bad state file and a clock that went back", () => {
  const dir = tmp();
  writeAtomic(join(dir, "limits.json"), limits(care));
  writeFileSync(join(dir, "agent-hook.json"), "{ not json");
  assert.match(agentHook(dir, { nowMs: NOW, spawnRefresh: () => {} }), /^Budget update: /);
  assert.match(agentHook(dir, { nowMs: NOW - 60 * MIN, spawnRefresh: () => {} }), /^Budget update: /, "a state from the future is not trusted");
  assert.ok(OWN_FILES.includes("agent-hook.json"), "uninstall removes it");
});

test("agentHook starts a refresh and stays silent when there is no reading", () => {
  const dir = tmp();
  let spawned = 0;
  assert.equal(agentHook(dir, { nowMs: NOW, spawnRefresh: () => spawned++ }), "");
  assert.equal(spawned, 1);
});

test("the agent-hook command prints one JSON line for PostToolUse, or nothing, and always exits 0", () => {
  const t = Date.now();
  const w = winAt(t);
  const calm = tmp();
  writeAtomic(join(calm, "limits.json"), limitsAt(t));
  const a = cli(calm, "agent-hook");
  assert.deepEqual([a.status, a.stdout], [0, ""]);

  const low = tmp();
  writeAtomic(join(low, "limits.json"), limitsAt(t, { five_hour: w(93, 3 * H), fable: null }));
  const b = cli(low, "agent-hook");
  assert.equal(b.status, 0);
  assert.equal(b.stdout.trim().split("\n").length, 1);
  const out = JSON.parse(b.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "PostToolUse");
  assert.match(out.hookSpecificOutput.additionalContext, /^Budget update: .*5h nearly out/);
  assert.ok(out.hookSpecificOutput.additionalContext.length <= 600);
  assert.deepEqual([cli(low, "agent-hook").stdout], [""], "the second call has nothing new");

  // A broken reading: silent. The lock stands in for a check that is already running, so the
  // command starts no background refresh that would write here after the test has cleaned up.
  const bad = tmp();
  writeAtomic(join(bad, "limits.json"), "not a limits file");
  writeFileSync(join(bad, "refresh.lock"), "held by the test\n");
  const c = cli(bad, "agent-hook");
  assert.deepEqual([c.status, c.stdout], [0, ""]);
});

test("the hook commands refuse extra arguments, and still never fail", () => {
  const t = Date.now();
  const dir = tmp();
  writeAtomic(join(dir, "limits.json"), limitsAt(t, { five_hour: winAt(t)(93, 3 * H), fable: null }));
  const a = cli(dir, "agent-hook", "show");
  assert.deepEqual([a.status, a.stdout], [0, ""]);
  const h = cli(dir, "hook", "show");
  assert.equal(h.status, 0);
  assert.match(h.stdout, /^Budget: unknown\. Fallback: /);
  assert.equal(h.stdout.trim().split("\n").length, 1);
});

test("the budget says when a limit needs care", () => {
  assert.equal(buildBudget(limits(), cfg, NOW).alert, false);
  assert.equal(buildBudget(limits({ five_hour: win(80, 2 * H) }), cfg, NOW).alert, true);
  assert.equal(buildBudget(limits({ five_hour: win(80, 10) }), cfg, NOW).alert, false, "5h tight, reset near");
  assert.equal(buildBudget(limits({ seven_day: win(93, 3 * D) }), cfg, NOW).alert, true);
  assert.equal(buildBudget(limits({ seven_day: win(80, 3 * D) }), cfg, NOW).alert, false, "a tight week needs no new line mid-turn");
});

// ---------- the Fable name ----------

test("the Fable window is found under a longer name too", () => {
  const usage = (name) => ({ five_hour: { utilization: 10, resets_at: iso(NOW + H * MIN) }, model_scoped: [{ display_name: name, utilization: 33, resets_at: iso(NOW + D * MIN) }] });
  assert.equal(windowsFromUsage(usage("Fable"), null).fable.used, 33);
  assert.equal(windowsFromUsage(usage("Fable 5.2"), null).fable.used, 33);
  assert.equal(windowsFromUsage(usage("Claude Fable 5.2"), null).fable.used, 33);
  assert.equal(windowsFromUsage(usage("fable"), null).fable.used, 33);
  assert.equal(windowsFromUsage(usage("Fabled"), null).fable, null);
  assert.equal(windowsFromUsage(usage("Opus"), null).fable, null);
});
