// Tests for the fixes from the review of 1.2.3: the stale fallback keeping a pace step, reset times
// that differ slightly, the line cap, a carried Fable window, a held jump at the week rollover,
// failures after a long break, and failures in a row shown at any age.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WEEK_MS, recordReading } from "../skills/agent-budget/scripts/history.mjs";
import { buildBudget, holdDrops, parseLimits, resolveConfig } from "../skills/agent-budget/scripts/core.mjs";

process.env.TZ = "UTC";
const UTC = () => 0;
const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
const sum = (a) => a.reduce((s, x) => s + x, 0);
const RESET = Date.parse("2026-11-19T04:00:00Z");
const NEXT = RESET + WEEK_MS;
const NOW = RESET + 3 * D;
const win = (used, resetMs) => ({ used, resets_at: iso(resetMs) });
const limits = (over = {}) => ({ version: 1, fetched_at: iso(NOW - 2 * MIN), fable_fetched_at: iso(NOW - 2 * MIN), five_hour: win(20, NOW + 2 * H), seven_day: win(10, NEXT), fable: win(10, NEXT), last_error: null, ...over });
const cfg = resolveConfig(null);
const read = (h, at, used, reset = NEXT) => recordReading(h, { at: iso(at), used, resets_at: iso(reset) }, UTC);

test("a stale fallback keeps the step that pace had added", () => {
  // The fresh line had week 60 % tight by pace; the reading is now 50 minutes old.
  const l = limits({ fetched_at: iso(NOW - 50 * MIN), seven_day: win(60, NEXT), paced: { seven_day: iso(NEXT) } });
  const b = buildBudget(parseLimits(l), cfg, NOW);
  assert.equal(b.status, "stale");
  assert.equal(b.roles.review, "opus");
  assert.equal(b.roles.final_check, "fable");
  // With pace off, the step is not kept.
  assert.equal(buildBudget(parseLimits(l), resolveConfig({ pace: "off" }), NOW).roles.review, "fable");
});

test("pace hysteresis holds when the reset time differs slightly between answers", () => {
  const t = RESET + 3.5 * D;
  // 62 % at half the week is on pace for 124 %: tight only when pace had already tightened it.
  const l = limits({ fetched_at: iso(t), seven_day: win(62, NEXT + 137), five_hour: null, fable: null, paced: { seven_day: iso(NEXT) } });
  assert.match(buildBudget(parseLimits(l), cfg, t).line, /week 62% tight/);
});

test("the instruction to tell the user survives the line cap", () => {
  const raw = { colour: "blue", thresholds: { tight: 200 } };
  const c = resolveConfig(raw);
  assert.equal(c.problems.length, 2);
  const err = { at: iso(NOW - 2 * MIN), message: `could not find the claude command at /Users/someone/with/a/very/long/path/${"x".repeat(150)}/claude (set MODEL_BUDGET_CLAUDE to its full path)`, count: 2 };
  const l = limits({ fetched_at: iso(NOW - 70 * MIN), five_hour: win(95, NOW + H), last_error: err });
  const b = buildBudget(parseLimits(l), c, NOW);
  assert.ok(b.line.length < 600, `${b.line.length} characters`);
  assert.match(b.line, /5h nearly out/);
  assert.match(b.line, /Settings have 2 problems, defaults used for them, and checks keep failing: tell the user once, and offer to show the model budget\.$/);
});

test("a Fable window carried over from the last answer keeps its hold", () => {
  const prev = parseLimits(limits({ fable: win(50, NEXT), held: { fable: 10 } }));
  const next = { ...limits(), fable: prev.fable };
  const out = holdDrops(prev, next, NOW);
  assert.equal(out.fable.used, 50);
  assert.deepEqual(out.held, { fable: 10 });
});

test("a held jump still counts when the week rolls over before it is confirmed", () => {
  let h = read(null, NEXT - 10 * H, 30);
  h = read(h, NEXT - 2 * H, 45); // held
  h = read(h, NEXT + 2 * H, 3, NEXT + WEEK_MS); // the new week
  assert.equal(sum(h.weeks[0].v), 15);
  assert.equal(sum(h.current.v), 3);
});

test("two failures in a row from last night wait for the first retry", () => {
  const err = { at: iso(NOW - 10 * H), message: "offline", count: 2 };
  const b = buildBudget(parseLimits(limits({ fetched_at: iso(NOW - 12 * H), last_error: err })), cfg, NOW);
  assert.doesNotMatch(b.line, /failed|tell the user/);
});

test("three or more failures in a row are shown at any age, saying how old, with the instruction", () => {
  // A user who prompts rarely must still hear of a broken check (Q8).
  const err = { at: iso(NOW - 10 * H), message: "offline", count: 4 };
  const b = buildBudget(parseLimits(limits({ fetched_at: iso(NOW - 12 * H), last_error: err })), cfg, NOW);
  assert.match(b.line, /; the last 4 checks failed \(newest 10 h ago\): offline\)\. Fallback:/);
  assert.match(b.line, /Checks keep failing: tell the user once, and offer to show the model budget\.$/);
  // Three, 2 days old: still shown. Under an hour old: no age.
  const old = buildBudget(parseLimits(limits({ fetched_at: iso(NOW - 3 * D), last_error: { ...err, count: 3, at: iso(NOW - 2 * D) } })), cfg, NOW);
  assert.match(old.line, /the last 3 checks failed \(newest 2 d ago\): offline/);
  const recent = buildBudget(parseLimits(limits({ fetched_at: iso(NOW - 70 * MIN), last_error: { ...err, count: 3, at: iso(NOW - 30 * MIN) } })), cfg, NOW);
  assert.match(recent.line, /the last 3 checks failed: offline/);
  // A good check after the failures ends the news.
  const ok = buildBudget(parseLimits(limits({ fetched_at: iso(NOW - 2 * MIN), last_error: { ...err, at: iso(NOW - 10 * H) } })), cfg, NOW);
  assert.doesNotMatch(ok.line, /failed|tell the user/);
});

test("two failures in a row show for an hour, three or more at any age, with the instruction to tell the user", () => {
  const err = (count, agoMin) => ({ at: iso(NOW - agoMin * MIN), message: "could not find the claude command", count });
  const stale = buildBudget(limits({ fetched_at: iso(NOW - 70 * MIN), last_error: err(2, 25) }), cfg, NOW);
  assert.match(stale.line, /the last 2 checks failed: could not find the claude command/);
  assert.match(stale.line, /Checks keep failing: tell the user once, and offer to show the model budget\.$/);
  // One failure, 25 minutes old: not news.
  const once = buildBudget(limits({ fetched_at: iso(NOW - 70 * MIN), last_error: err(1, 25) }), cfg, NOW);
  assert.doesNotMatch(once.line, /failed|tell the user/);
  // A reading 20 minutes old (still trusted) also says so once checks keep failing.
  const fresh = buildBudget(limits({ fetched_at: iso(NOW - 20 * MIN), last_error: err(3, 2) }), cfg, NOW);
  assert.match(fresh.line, /Reading 20 min old; the last 3 checks failed: .*Checks keep failing: tell the user once/);
  // No reading at all.
  const none = buildBudget({ ...limits(), fetched_at: null, five_hour: null, seven_day: null, fable: null, last_error: err(2, 30) }, cfg, NOW);
  assert.match(none.line, /^Budget: no usage reading yet; the last 2 checks failed/);
});
