// The skill matches on the line's words: every fixed fragment in QUOTES must be in SKILL.md word for
// word, and must be what the line (or the 1.4.0 sentence template) really says. Replaces the old
// quote test in review6.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { QUOTES, SENTENCES, buildBudget, resolveConfig } from "../skills/agent-budget/scripts/core.mjs";

const skill = readFileSync(fileURLToPath(new URL("../skills/agent-budget/SKILL.md", import.meta.url)), "utf8");
const NOW = Date.parse("2026-12-22T12:00:00Z");
const H = 60;
const D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
const win = (used, mins) => ({ used, resets_at: iso(NOW + mins * 60_000) });
const limits = (w = {}) => ({ version: 1, fetched_at: iso(NOW - 60_000), five_hour: win(10, 4 * H), seven_day: win(10, 4 * D), fable: win(10, 4 * D), last_error: null, ...w });
const line = (w, cfg = resolveConfig(null)) => buildBudget(limits(w), cfg, NOW).line;

/** Where each quote shows: a line, or a 1.4.0 template. */
const WHERE = {
  delegateBigger: () => line({}),
  delegateAlways: () => line({}, resolveConfig({ delegate: "always" })),
  hard: () => line({}),
  down: () => line({ seven_day: win(80, 4 * D) }),
  fiveTight: () => line({ five_hour: win(80, 2 * H) }),
  fiveOut: () => line({ five_hour: win(93, 4 * H) }),
  fiveOutNear: () => line({ five_hour: win(93, 6) }),
  fiveReached: () => line({ five_hour: win(100, 3 * H) }),
  whenOutAsk: () => line({ seven_day: win(93, 3 * D) }),
  whenOutLean: () => line({ seven_day: win(93, 3 * D) }, resolveConfig({ when_out: "lean" })),
  whenOutWait: () => line({ seven_day: win(93, 3 * D) }, resolveConfig({ when_out: "wait" })),
  fanout: () => SENTENCES.fanout(6),
  pauseAsk: () => SENTENCES.pauseAsk(96, "14:07"),
  pauseOn: () => SENTENCES.pauseOn(96, "14:07"),
  resume: () => SENTENCES.resume(),
  nudge: () => SENTENCES.nudge(68),
  others: () => SENTENCES.others(2, 3),
};
/** Sentences with forms: every fragment must be in every form. */
const FORMS = {
  others: [SENTENCES.others(1, 1), SENTENCES.others(1, 3), SENTENCES.others(2, 1), SENTENCES.others(2, 3), SENTENCES.others(150, 0)],
  fanout: [SENTENCES.fanout(2), SENTENCES.fanout(12)],
};

test("every quote has a place where it shows", () => {
  assert.deepEqual(Object.keys(WHERE).sort(), Object.keys(QUOTES).sort());
  for (const [k, frags] of Object.entries(QUOTES)) {
    assert.ok(Array.isArray(frags) && frags.length > 0, k);
    for (const f of frags) assert.ok(typeof f === "string" && f.length > 0, k);
  }
});

test("SKILL.md quotes every fragment the line really uses", () => {
  for (const [k, frags] of Object.entries(QUOTES)) {
    const text = WHERE[k]();
    for (const f of frags) {
      assert.ok(text.includes(f), `${k}: the line does not say "${f}": ${text}`);
      assert.ok(skill.includes(f), `${k}: SKILL.md does not quote "${f}"`);
    }
  }
});

test("every fragment is in every form of its sentence", () => {
  for (const [k, forms] of Object.entries(FORMS)) for (const text of forms) for (const f of QUOTES[k]) assert.ok(text.includes(f), `${k}: "${f}" not in ${text}`);
});

test("the quotes the old review6 test checked are all here", () => {
  const old = [
    "Hard tasks: plan and review one effort level up",
    "Medium and large tasks: review in a subagent; for large ones, plan on the plan model first",
    "Every task: plan on the plan model, then review in a subagent",
    "Session model: if yours is dearer than the build model",
    "No new parallel fan-outs",
    "5h nearly out: finish what is running; one subagent at a time, no plan or final check",
    "5h nearly out, but it resets in",
    "5h limit reached",
    "Before a large task, ask the user once: go on lean, or wait for the reset",
    "For a large task, go on lean and say so in one line",
    "Do not start a large task: tell the user when the limit resets",
  ];
  const all = Object.values(QUOTES).flat();
  for (const q of old) assert.ok(all.includes(q), q);
  // Two that are not fragments of one sentence: the pace note and the agent hook's first words.
  assert.match(line({ seven_day: win(85, H) }), /enough left/);
  assert.match(skill, /"enough left"/);
  assert.match(skill, /"Budget update"/);
});

test("the 1.4.0 sentences have the lengths the line cap was worked out with", () => {
  assert.equal(SENTENCES.fanout(6), " Parallel agents: up to 6.");
  assert.equal(SENTENCES.fanout(6).length, 26);
  assert.equal(SENTENCES.fanout(12).length, 27);
  assert.equal(SENTENCES.pauseAsk(96, "14:07"), " 5h at 96%: ask the user once: pause the subagents until 14:07, or let them run?");
  assert.equal(SENTENCES.pauseAsk(96, "14:07").length, 80);
  assert.equal(SENTENCES.pauseOn(96, "14:07"), " 5h at 96%: subagents must checkpoint and stop; start none. Resume after 14:07.");
  assert.equal(SENTENCES.pauseOn(96, "14:07").length, 79);
  assert.equal(SENTENCES.resume(), " 5h limit has reset: resume the paused agents from their progress files.");
  assert.equal(SENTENCES.resume().length, 72);
  assert.equal(SENTENCES.nudge(68), " Context 68%: update the session record now.");
  assert.equal(SENTENCES.nudge(68).length, 44);
  assert.equal(SENTENCES.others(2, 3), " 2 other sessions, 3 agents running.");
  assert.equal(SENTENCES.others(1, 1), " 1 other session, 1 agent running.");
  assert.equal(SENTENCES.others(1, 1).length, 34);
  assert.equal(SENTENCES.others(150, 120), " 99 other sessions, 99 agents running.");
  assert.equal(SENTENCES.others(150, 120).length, 38);
});

test("the skill holds the words other code and the eval graders point at", () => {
  // records.mjs's session-start sentence and the resume wake-up name these.
  assert.ok(skill.includes("unfinished agent checkpoint"), "unfinished agent checkpoint");
  assert.match(skill, /^## Resume paused work$/m);
  const records = readFileSync(fileURLToPath(new URL("../skills/agent-budget/scripts/records.mjs", import.meta.url)), "utf8");
  assert.ok(records.includes("unfinished agent checkpoint"));
  assert.ok(records.includes('section "Resume paused work"'));
  // The fanout and resume eval cases match these word for word. The blocks live in SKILL.md
  // itself (D6: a reference the model must Read was skipped), and only there.
  const fanout = readFileSync(fileURLToPath(new URL("../skills/agent-budget/references/fan-out.md", import.meta.url)), "utf8");
  for (const q of ["Hard rules (they come before the task):", "If a tool call is refused for a Budget pause", 'Continue from the last "next:" line']) {
    assert.ok(skill.includes(q), q);
    assert.ok(!fanout.includes(q), `fan-out.md keeps a second copy of: ${q}`);
  }
  assert.match(skill, /^### Brief blocks$/m);
  assert.ok(fanout.includes('under "Brief blocks"'));
  assert.ok(skill.includes("word for word"));
});

test("package.json eval script: capped cost, one run, no real servers or mcp grants", () => {
  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"));
  const s = pkg.scripts.eval;
  for (const f of ["--max-cost-usd 2", "--runs 1", "--no-publish", "--trust-plugin", "--model sonnet"]) assert.ok(s.includes(f), f);
  assert.doesNotMatch(s, /--allow-real-servers|--mocks off|mcp__/);
});
