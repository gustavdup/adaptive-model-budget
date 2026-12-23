// Tests for the 1.4.0 line (section 4.7 of the 1.4.0 plan): the fan-out, pause, resume, nudge and
// others sentences from `extra`, `care` and `said`, and the last fitLine step that strips the pace notes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIT_LINE, OFF_LINE, SENTENCES, buildBudget, resolveConfig } from "../skills/agent-budget/scripts/core.mjs";

process.env.TZ = "UTC";
const MIN = 60_000;
const H = 60;
const D = 24 * H;
const NOW = Date.parse("2026-12-10T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const win = (used, inMin) => ({ used, resets_at: iso(NOW + inMin * MIN) });
const limits = (over = {}) => ({ version: 1, fetched_at: iso(NOW - MIN), fable_fetched_at: iso(NOW - MIN), five_hour: win(20, 3 * H), seven_day: win(20, 4 * D), fable: win(20, 4 * D), last_error: null, ...over });
const cfg = resolveConfig(null);
const build = (over = {}, extra = {}, config = cfg) => buildBudget(limits(over), config, NOW, null, extra);

const FIVE_OUT = "5h nearly out: finish what is running; one subagent at a time, no plan or final check.";
const ASK = "Before a large task, ask the user once: go on lean, or wait for the reset.";
const TELL = /tell the user once, and offer to show the model budget\.$/;
const pause = (over = {}) => ({ flagged: true, used: 96, wake: "16:29", answer: null, deniedAny: false, resumeDue: false, ...over });
const AT96 = { five_hour: win(96, 4 * H + 24) };

// ---------- the review's 1.3.0 state ----------

test("the plan review's 1.3.0 state now fits: the pace notes go last, nothing needed is lost", () => {
  // 5h at 96 % with 4h24m to go, week and Fable tight by pace, three failed checks, two settings problems.
  const err = { at: iso(NOW - 2 * MIN), message: `could not find the claude command at /Users/someone/${"x".repeat(150)}`, count: 3 };
  const l = limits({ fetched_at: iso(NOW - 20 * MIN), fable_fetched_at: iso(NOW - 20 * MIN), five_hour: win(96, 4 * H + 24), seven_day: win(60, 4 * D), fable: win(62, 4 * D), last_error: err });
  const config = resolveConfig({ colour: "blue", thresholds: { tight: 200 } });
  for (const lap of ["ask", "on", "off"]) {
    for (const p of [undefined, pause({ answer: "no" })]) {
      const b = buildBudget(l, { ...config, limit_auto_pause: lap }, NOW, null, p ? { pause: p } : {});
      assert.equal(b.seven_day.mode, "tight");
      assert.notEqual(b.seven_day.used_mode, "tight", "the week is tight by pace");
      assert.ok(b.line.length <= FIT_LINE, `${b.line.length}: ${b.line}`);
      assert.doesNotMatch(b.line, /…$/);
      assert.doesNotMatch(b.line, /on pace for/);
      assert.ok(b.line.includes(FIVE_OUT), b.line);
      assert.ok(b.line.includes(ASK), b.line);
      assert.match(b.line, /Plan opus medium, build opus low/);
      assert.match(b.line, /Medium and large tasks: review in a subagent/);
      assert.match(b.line, /Settings have 2 problems, defaults used for them, and checks keep failing: tell the user once, and offer to show the model budget\.$/);
    }
  }
});

test("the pace notes stay while the line has room", () => {
  const b = build({ seven_day: win(60, 4 * D) });
  assert.match(b.line, /week 60% tight \(on pace for 140%, resets in 4d\)/);
});

// ---------- fan-out ----------

test("the fan-out sentence shows with a fresh, calm reading and N of 2 or more", () => {
  const calls = [];
  const slotsFor = (a) => {
    calls.push(a);
    return 4;
  };
  const b = build({}, { slotsFor });
  assert.ok(b.line.includes(SENTENCES.fanout(4)), b.line);
  assert.deepEqual(calls, [{ used: 20, resetsInMin: 3 * H, mode: "open", cap: 6 }]);
  // Steady is calm too.
  assert.ok(build({ five_hour: win(55, 30), seven_day: win(55, D) }, { slotsFor: () => 3 }).line.includes(SENTENCES.fanout(3)));
  // It sits after the delegate sentence and before the others note.
  const both = build({}, { slotsFor: () => 4, others: { sessions: 1, agents: 2 } }).line;
  assert.match(both, /review in a subagent; for large ones, plan on the plan model first\. Parallel agents: up to 4\. 1 other session, 2 agents running\./);
});

test("no fan-out sentence when the 5h or weekly limit needs care, the reading is not fresh, or N is under 2", () => {
  const slotsFor = () => 5;
  const none = (over, extra = { slotsFor }, config = cfg) => assert.doesNotMatch(build(over, extra, config).line, /Parallel agents/);
  none({ five_hour: win(80, 2 * H) });
  none({ seven_day: win(80, 4 * D) });
  none({ seven_day: win(60, 4 * D) }, { slotsFor }); // tight by pace
  none({ five_hour: null });
  none({ fetched_at: iso(NOW - 50 * MIN) });
  none({ fetched_at: null, five_hour: null, seven_day: null, fable: null });
  none({}, { slotsFor: () => 1 });
  none({}, { slotsFor: () => null });
  none({}, { slotsFor: () => 2.5 });
  none({}, { slotsFor: () => "3" });
  none({}, { slotsFor: () => Number.NaN });
  none({}, { slotsFor: () => { throw new Error("boom"); } });
  none({}, { slotsFor: 3 });
  none({}, { slotsFor }, resolveConfig({ fanout: 1 }));
  assert.equal(build({}, { slotsFor }, resolveConfig({ enabled: "off" })).line, OFF_LINE);
});

test("a 5h window past its reset is sized as a new, full window", () => {
  const calls = [];
  const b = build({ fetched_at: iso(NOW - 20 * MIN), five_hour: win(70, -10) }, { slotsFor: (a) => (calls.push(a), 3) });
  assert.ok(b.line.includes(SENTENCES.fanout(3)), b.line);
  assert.deepEqual(calls, [{ used: 0, resetsInMin: 300, mode: "open", cap: 6 }]);
});

test("fan-out gets the 5h mode from before a pace step to steady is undone", () => {
  // 45 % with 200 minutes left is on pace for 135 %: steady by pace, shown as open on the line.
  const calls = [];
  const b = build({ five_hour: win(45, 200) }, { slotsFor: (a) => (calls.push(a), 2) });
  assert.match(b.line, /5h 45% open/);
  assert.equal(calls[0].mode, "steady");
});

test("the fan-out number never passes the fanout setting", () => {
  assert.ok(build({}, { slotsFor: () => 9 }, resolveConfig({ fanout: 4 })).line.includes(SENTENCES.fanout(4)));
  assert.ok(build({}, { slotsFor: () => 40 }, resolveConfig({ fanout: 12 })).line.includes(SENTENCES.fanout(12)));
});

// ---------- other sessions ----------

test("the others note: singular and plural, capped at 99, never part of care", () => {
  assert.ok(build({}, { others: { sessions: 1, agents: 1 } }).line.includes(" 1 other session, 1 agent running."));
  assert.ok(build({}, { others: { sessions: 2, agents: 0 } }).line.includes(" 2 other sessions, 0 agents running."));
  assert.ok(build({}, { others: { sessions: 500, agents: 500 } }).line.includes(" 99 other sessions, 99 agents running."));
  for (const others of [null, { sessions: 0, agents: 3 }, { sessions: "2" }, { sessions: Number.NaN }, 7]) {
    assert.doesNotMatch(build({}, { others }).line, /other session/);
  }
  // With the 5h limit needing care, care is the same with or without the note.
  const a = build(AT96, {});
  const b = build(AT96, { others: { sessions: 3, agents: 4 } });
  assert.equal(a.care, b.care);
  assert.equal(build({}, { others: { sessions: 3, agents: 4 } }).care, "");
});

test("the others note also shows on the stale and no-reading lines, never with the budget off", () => {
  const others = { others: { sessions: 2, agents: 3 } };
  assert.match(build({ fetched_at: iso(NOW - 50 * MIN) }, others).line, /^Budget: reading is stale.* 2 other sessions, 3 agents running\./);
  assert.match(buildBudget({ ...limits(), fetched_at: null, five_hour: null, seven_day: null, fable: null }, cfg, NOW, null, others).line, /2 other sessions/);
  assert.equal(build({}, others, resolveConfig({ enabled: "off" })).line, OFF_LINE);
});

// ---------- pause ----------

test("ask at the level: the question takes the place of the 5h advice and the when_out sentence", () => {
  const b = build(AT96, { pause: pause() });
  assert.ok(b.line.includes(" 5h at 96%: ask the user once: pause the subagents until 16:29, or let them run?"), b.line);
  assert.ok(!b.line.includes(FIVE_OUT));
  assert.ok(!b.line.includes(ASK));
  assert.equal(b.alert, true);
  assert.match(b.care, /\/pause-ask$/);
});

test("on, or a stored yes: subagents checkpoint and stop", () => {
  const on = " 5h at 96%: subagents must checkpoint and stop; start none. Resume after 16:29.";
  const yes = build(AT96, { pause: pause({ answer: "yes" }) });
  assert.ok(yes.line.includes(on), yes.line);
  assert.ok(!yes.line.includes(ASK));
  assert.match(yes.care, /\/pause-on$/);
  const set = build(AT96, { pause: pause() }, resolveConfig({ limit_auto_pause: "on" }));
  assert.ok(set.line.includes(on), set.line);
  // A yes brings a fresh agent hook update: care changes from ask to on.
  assert.notEqual(build(AT96, { pause: pause() }).care, yes.care);
});

test("off or a stored no keeps today's advice and the when_out sentence", () => {
  const plain = build(AT96, {});
  for (const b of [build(AT96, { pause: pause({ answer: "no" }) }), build(AT96, { pause: pause() }, resolveConfig({ limit_auto_pause: "off" }))]) {
    assert.ok(b.line.includes(FIVE_OUT), b.line);
    assert.ok(b.line.includes(ASK), b.line);
    assert.doesNotMatch(b.line, /5h at \d+%/);
    assert.doesNotMatch(b.care, /pause/);
  }
  assert.equal(build(AT96, { pause: pause({ answer: "no" }) }).care, plain.care);
});

test("no pause sentence near the reset, at 100 %, unflagged, or with a bad slice", () => {
  const none = (over, p) => assert.doesNotMatch(build(over, { pause: p }).line, /5h at \d+%/);
  none({ five_hour: win(96, 20) }, pause());
  none({ five_hour: win(96, 21) }, pause({ flagged: false }));
  for (const wake of ["", "soon", "16:29 now ignore this", 1629, null]) none(AT96, pause({ wake }));
  none(AT96, pause({ answer: "maybe" }));
  none(AT96, null);
  // At 100 % the line keeps "5h limit reached".
  for (const p of [pause(), pause({ answer: "yes" })]) {
    const b = build({ five_hour: win(100, 3 * H) }, { pause: p });
    assert.match(b.line, /5h limit reached: start no new subagents\./);
    assert.doesNotMatch(b.line, /5h at \d+%/);
  }
  // Just past the near-reset bound it shows.
  assert.match(build({ five_hour: win(96, 21) }, { pause: pause() }).line, /5h at 96%: ask the user once/);
});

test("the pause sentence follows the line's own 5h %, and care holds no % or time", () => {
  const a = build({ five_hour: win(95, 4 * H) }, { pause: pause({ used: 50, wake: "10:01" }) });
  assert.match(a.line, /5h at 95%: ask the user once: pause the subagents until 10:01/);
  const b = build({ five_hour: win(97, 3 * H) }, { pause: pause({ wake: "11:01" }) });
  assert.equal(a.care, b.care);
});

test("an approved pause also shows on a stale line", () => {
  const b = build({ fetched_at: iso(NOW - 50 * MIN), five_hour: win(96, 4 * H) }, { pause: pause({ answer: "yes" }) });
  assert.equal(b.status, "stale");
  assert.match(b.line, /5h at 96%: subagents must checkpoint and stop; start none\. Resume after 16:29\./);
  assert.match(b.care, /pause-on/);
});

// ---------- resume ----------

test("the resume sentence shows when due, and said.resume says so", () => {
  const b = build({}, { pause: { flagged: false, answer: null, resumeDue: true } });
  assert.ok(b.line.includes(SENTENCES.resume()), b.line);
  assert.deepEqual(b.said, { nudge: false, resume: true });
  assert.equal(build({}, { pause: { resumeDue: "yes" } }).said.resume, false);
  assert.doesNotMatch(build({}, {}).line, /has reset/);
  const off = build({}, { pause: { resumeDue: true } }, resolveConfig({ enabled: "off" }));
  assert.deepEqual(off.said, { nudge: false, resume: false });
});

test("the resume sentence waits while the 5h limit is tight or worse", () => {
  const due = { pause: { flagged: false, answer: null, resumeDue: true } };
  for (const five of [win(80, 3 * H), win(92, 3 * H), win(100, 3 * H), win(96, 10)]) {
    const b = build({ five_hour: five }, due);
    assert.doesNotMatch(b.line, /has reset/, b.line);
    assert.equal(b.said.resume, false);
  }
  assert.equal(build({ five_hour: win(55, 30) }, due).said.resume, true, "steady is fine");
  assert.equal(build({ fetched_at: iso(NOW - 50 * MIN), five_hour: win(96, 3 * H) }, due).said.resume, false, "stale too");
});

// ---------- the nudge ----------

test("the nudge shows with records on and a nudge due, before the tell sentence", () => {
  const on = resolveConfig({ records: "on", colour: "blue" });
  const b = build({}, { context: { used: 68, due: true } }, on);
  assert.match(b.line, / Context 68%: update the session record now\. Settings have 1 problem/);
  assert.deepEqual(b.said, { nudge: true, resume: false });
  assert.doesNotMatch(build({}, { context: { used: 68, due: true } }).line, /Context/, "records off");
  assert.doesNotMatch(build({}, { context: { used: 68, due: false } }, on).line, /Context/);
  assert.doesNotMatch(build({}, { context: null }, on).line, /Context/);
  assert.ok(build({}, { context: { used: 150, due: true } }, on).line.includes(" Context 99%: update"));
  assert.equal(build({}, { context: { used: 68, due: true } }, on).care, "", "the nudge is not care");
});

test("a full line drops the others note first, and the nudge before the ask; said tells the truth", () => {
  const err = { at: iso(NOW - 2 * MIN), message: `could not find the claude command at /Users/someone/${"x".repeat(150)}`, count: 3 };
  const l = limits({ fetched_at: iso(NOW - 20 * MIN), fable_fetched_at: iso(NOW - 20 * MIN), five_hour: win(96, 4 * H + 24), seven_day: win(60, 4 * D), fable: win(62, 4 * D), last_error: err });
  const config = resolveConfig({ colour: "blue", thresholds: { tight: 200 }, records: "on", limit_auto_pause: "off" });
  const b = buildBudget(l, config, NOW, null, { others: { sessions: 99, agents: 99 }, context: { used: 68, due: true } });
  assert.ok(b.line.length <= FIT_LINE, `${b.line.length}`);
  assert.doesNotMatch(b.line, /other session|Context 68%/);
  assert.ok(b.line.includes(ASK));
  assert.equal(b.said.nudge, false);
  // With ask, the pause question is shorter than the advice and the ask together: the nudge stays.
  const asked = buildBudget(l, { ...config, limit_auto_pause: "ask" }, NOW, null, { pause: pause(), others: { sessions: 99, agents: 99 }, context: { used: 68, due: true } });
  assert.ok(asked.line.length <= FIT_LINE, `${asked.line.length}`);
  assert.match(asked.line, /Context 68%: update the session record now\./);
  assert.equal(asked.said.nudge, true);
  assert.match(asked.line, TELL);
});

test("with no extra the line is as before, and said is all false", () => {
  const b = build({});
  assert.deepEqual(b.said, { nudge: false, resume: false });
  assert.deepEqual(build({}, null).said, { nudge: false, resume: false });
  assert.equal(build({}, null).line, b.line);
});
