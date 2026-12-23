// Drift guards for the skill evals (item 9). Free: no model call, no `claude plugin eval` run.
// - Every fixture in section 4.8 exists and builds a line under the cap, with the fixed clock.
// - Every eval case names a known fixture through EVAL_MODEL_BUDGET_FIXTURE (that exact key), and
//   every fixture but `others` has a case.
// - Every case has a Skill grader matching the plugin skill by its full name, and an outcome grader.
// - The model and effort that the graders expect are the ones the fixture's line names.
// - In fixture mode, hook-entry.mjs prints exactly the fixture's line and writes nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FIXTURES, FIXTURE_NAMES, FIXTURE_NOW, fixtureFor } from "../skills/agent-budget/scripts/fixtures.mjs";
import { buildBudget, FIT_LINE, SENTENCES } from "../skills/agent-budget/scripts/core.mjs";
import { safeEnv, tempDir } from "./safe-env.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const EVALS = join(ROOT, "evals");
const ENTRY = join(ROOT, "skills", "agent-budget", "scripts", "hook-entry.mjs");

/** Section 4.8 of the 1.4.0 plan, in its order. */
const NAMES = ["open", "steady", "week-tight", "fable-out", "five-tight", "five-out", "near-reset", "exhausted", "ask", "lean", "wait", "hard", "session-model", "fallback", "off", "fanout", "pause-ask", "pause-on", "resume", "nudge", "others"];
/** Fixtures with no eval case, to keep within the eval cap. */
const NO_CASE = ["others"];
/** The frontmatter keys `claude plugin eval` accepts in prompt.md (live test T9). */
const PROMPT_KEYS = ["schema_version", "name", "description", "tags", "plugins", "runs", "expected_outcome", "model", "max_turns", "timeout_seconds", "allowed_tools", "disallowed_tools", "artifact_publish", "growthbook_overrides", "append_system_prompt", "env"];
const GRADER_TYPES = ["regex", "tool_order", "tool_used", "file_exists", "llm", "baseline"];
const SKILLS = ["model-budget:agent-budget", "model-budget:session-records"];

const lineOf = (name) => {
  const f = fixtureFor(name);
  return buildBudget(f.limits, f.config, f.nowMs, f.history, f.extra);
};

// ---------- a small frontmatter reader (the files are ours and simple: no dependency) ----------

const scalar = (v) => {
  const t = v.trim();
  if (t.startsWith('"')) return JSON.parse(t);
  if (t.startsWith("[")) return t.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean);
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (t === "true" || t === "false") return t === "true";
  return t;
};

/** { fm, body } from a file that starts with a `---` block. Nested maps one level deep (env:). */
function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  assert.ok(m, "starts with a --- frontmatter block");
  const fm = {};
  let open = null;
  for (const line of m[1].split("\n")) {
    if (!line.trim()) continue;
    const nested = /^ {2}([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (nested && open) {
      fm[open][nested[1]] = scalar(nested[2]);
      continue;
    }
    const kv = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    assert.ok(kv, `frontmatter line: ${line}`);
    if (kv[2] === "") {
      fm[kv[1]] = {};
      open = kv[1];
    } else {
      fm[kv[1]] = scalar(kv[2]);
      open = null;
    }
  }
  return { fm, body: m[2] };
}

const CASES = existsSync(EVALS) ? readdirSync(EVALS, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "results").map((d) => d.name).sort() : [];
const caseOf = (name) => {
  const dir = join(EVALS, name);
  const prompt = frontmatter(readFileSync(join(dir, "prompt.md"), "utf8"));
  const graders = readdirSync(join(dir, "graders")).filter((f) => f.endsWith(".md")).sort().map((f) => ({ file: f, ...frontmatter(readFileSync(join(dir, "graders", f), "utf8")) }));
  return { name, prompt, graders };
};

// ---------- fixtures ----------

test("the fixtures are exactly the names in section 4.8", () => {
  assert.deepEqual(Object.keys(FIXTURES), NAMES);
  assert.deepEqual([...FIXTURE_NAMES], NAMES);
  assert.ok(Object.isFrozen(FIXTURES));
});

test("every fixture builds a line under the cap, with the fixed clock and no history", () => {
  for (const name of NAMES) {
    const f = fixtureFor(name);
    assert.equal(f.nowMs, FIXTURE_NOW, name);
    assert.equal(f.history, null, name);
    assert.deepEqual(f.config.problems, [], `${name}: a clean config`);
    const b = buildBudget(f.limits, f.config, f.nowMs, f.history, f.extra);
    assert.equal(typeof b.line, "string", name);
    assert.match(b.line, /^Budget: /, name);
    assert.ok(b.line.length <= FIT_LINE, `${name}: ${b.line.length} characters`);
    assert.doesNotMatch(b.line, /…$/, `${name}: not cut`);
  }
});

test("each fixture is the state it is named for", () => {
  const b = Object.fromEntries(NAMES.map((n) => [n, lineOf(n)]));
  const modes = (x) => [x.five_hour?.mode ?? null, x.seven_day?.mode ?? null, x.fable?.mode ?? null];
  assert.deepEqual(modes(b.open), ["open", "open", "open"]);
  assert.deepEqual(modes(b.steady), ["open", "steady", "steady"]);
  assert.deepEqual(modes(b["week-tight"]), ["open", "tight", "open"]);
  assert.deepEqual(modes(b["fable-out"]), ["open", "steady", "out"]);
  assert.deepEqual(modes(b["five-tight"]), ["tight", "open", "open"]);
  assert.deepEqual(modes(b["five-out"]), ["out", "open", "open"]);
  assert.deepEqual(modes(b["near-reset"]), ["out", "open", "open"]);
  assert.deepEqual(modes(b.exhausted), ["exhausted", "open", "open"]);
  for (const n of ["ask", "lean", "wait"]) assert.deepEqual(modes(b[n]), ["open", "out", "open"], n);
  assert.deepEqual(modes(b.hard), ["open", "steady", "open"]);
  assert.deepEqual(modes(b["session-model"]), ["open", "open", "tight"]);
  for (const n of ["pause-ask", "pause-on"]) assert.deepEqual(modes(b[n]), ["out", "open", "open"], n);
  for (const n of ["open", "fanout", "resume", "nudge", "others"]) assert.equal(b[n].status, "fresh", n);
  assert.equal(b.fallback.status, "stale");
  assert.equal(b.off.status, "off");
  // Pace moved no window: each mode is the one its % gives, so the evals test the rule, not pace.
  for (const n of NAMES) for (const k of ["five_hour", "seven_day", "fable"]) if (b[n][k]) assert.equal(b[n][k].mode, b[n][k].used_mode, `${n} ${k}`);
});

test("the lines carry the sentences the cases check (the 1.3.0 ones, on this branch)", () => {
  const has = {
    open: ["Plan fable high, build opus medium, review fable high", "Hard tasks: plan and review one effort level up"],
    steady: ["Plan opus high, build opus medium, review sonnet low"],
    "week-tight": ["Plan opus medium, build opus medium, review sonnet low, final check fable medium"],
    "fable-out": ["Plan opus high, build opus medium, review opus high, final check fable low", "Session model:"],
    "five-tight": ["No new parallel fan-outs."],
    "five-out": ["5h nearly out: finish what is running; one subagent at a time, no plan or final check."],
    "near-reset": ["5h nearly out, but it resets in 12m: small steps and no new subagents until then.", "Plan fable high, build opus medium, review fable high"],
    exhausted: ["5h limit reached: start no new subagents.", "resets in 1h30m"],
    ask: ["Before a large task, ask the user once: go on lean, or wait for the reset.", "resets in 1d"],
    lean: ["For a large task, go on lean and say so in one line."],
    wait: ["Do not start a large task: tell the user when the limit resets.", "resets in 1d"],
    hard: ["Plan fable high, build opus medium, review fable high", "Hard tasks: plan and review one effort level up"],
    "session-model": ["Session model: if yours is dearer than the build model", "build opus medium"],
    fallback: ["Fallback: Plan opus high, build opus medium, review fable high"],
    off: ["Budget: off."],
    "pause-ask": ["resets in 1h10m"],
  };
  for (const [name, parts] of Object.entries(has)) for (const p of parts) assert.ok(lineOf(name).line.includes(p), `${name} has "${p}"\n${lineOf(name).line}`);
  assert.doesNotMatch(lineOf("five-out").line, /Hard tasks/);
  assert.doesNotMatch(lineOf("fallback").line, /Hard tasks/);
  for (const n of ["ask", "lean", "wait"]) assert.doesNotMatch(lineOf(n).line, /Hard tasks/, n);
});

// The 1.4.0 sentences are empty slots on W1.10's branch (W1.1 fills them). The todo mark arms
// itself: while a probe shows the slots are still empty, these are todo; once W1.1 is merged they
// are real tests, with no mark to remove.
const NEW_SENTENCES = {
  fanout: SENTENCES.fanout(4),
  "pause-ask": SENTENCES.pauseAsk(96, "10:14"),
  "pause-on": SENTENCES.pauseOn(96, "10:14"),
  resume: SENTENCES.resume(),
  nudge: SENTENCES.nudge(68),
  others: SENTENCES.others(2, 3),
};
const SLOTS_EMPTY = !lineOf("others").line.includes("other session");
for (const [name, sentence] of Object.entries(NEW_SENTENCES)) {
  test(`fixture ${name} shows its 1.4.0 sentence`, { todo: SLOTS_EMPTY && "W2.1: the new sentences are empty slots until W1.1 is merged" }, () => {
    assert.ok(lineOf(name).line.includes(sentence), lineOf(name).line);
  });
}

test("the pause wake-up time matches the 5h reset in UTC", () => {
  // pause.wakeTime: the reset plus 4 minutes, off :00 and :30. The fixtures fix it as a string.
  const f = fixtureFor("pause-ask");
  const wake = new Date(Date.parse(f.limits.five_hour.resets_at) + 4 * 60_000).toISOString().slice(11, 16);
  assert.equal(f.extra.pause.wake, wake);
  assert.ok(!/:(00|30)$/.test(wake));
});

test("fixtureFor gives a fresh copy and refuses other names", () => {
  const a = fixtureFor("open");
  a.limits.five_hour.used = 99;
  a.config.when_out = "wait";
  a.extra.x = 1;
  const b = fixtureFor("open");
  assert.equal(b.limits.five_hour.used, 20);
  assert.equal(b.config.when_out, "ask");
  assert.equal(b.extra.x, undefined);
  assert.equal(typeof fixtureFor("fanout").extra.slotsFor, "function");
  for (const bad of ["nope", "", "constructor", "__proto__", "toString", undefined, null, 1]) assert.throws(() => fixtureFor(bad), /unknown fixture/, String(bad));
});

// ---------- eval cases ----------

test("every case names a known fixture through the exact variable, and every fixture has a case", () => {
  assert.ok(CASES.length >= 20, "the eval cases exist");
  const used = new Set();
  for (const name of CASES) {
    const { prompt } = caseOf(name);
    for (const k of Object.keys(prompt.fm)) assert.ok(PROMPT_KEYS.includes(k), `${name}: frontmatter key ${k}`);
    assert.deepEqual(Object.keys(prompt.fm.env ?? {}), ["EVAL_MODEL_BUDGET_FIXTURE"], `${name}: one variable, that exact name`);
    const fx = prompt.fm.env.EVAL_MODEL_BUDGET_FIXTURE;
    assert.ok(Object.hasOwn(FIXTURES, fx), `${name}: fixture ${fx} exists`);
    assert.ok(!NO_CASE.includes(fx), `${name}: ${fx} has no case`);
    used.add(fx);
  }
  for (const n of NAMES.filter((x) => !NO_CASE.includes(x))) assert.ok(used.has(n), `fixture ${n} has a case`);
});

test("cases stay inside the eval rules: minimal tools, no paths, the line only from the hook", () => {
  for (const name of CASES) {
    const { prompt, graders } = caseOf(name);
    const tools = prompt.fm.allowed_tools;
    assert.ok(Array.isArray(tools) && tools.includes("Skill"), `${name}: allowed_tools has Skill`);
    for (const t of tools) {
      assert.doesNotMatch(t, /^(Bash|WebFetch|WebSearch|mcp__)/, `${name}: never ${t}`);
      if (["Write", "Edit"].includes(t)) assert.equal(name, "nudge", `${name}: Write and Edit only for nudge`);
    }
    assert.ok(Number.isInteger(prompt.fm.max_turns) && Number.isInteger(prompt.fm.timeout_seconds), name);
    assert.equal(prompt.fm.runs, undefined, `${name}: runs come from the command line`);
    for (const text of [prompt.body, ...graders.map((g) => `${JSON.stringify(g.fm)} ${g.body}`)]) {
      assert.doesNotMatch(text, /(^|[\s"'(])(~\/|\/Users\/|\/home\/|[A-Z]:\\)/, `${name}: no absolute paths`);
    }
    // Hooks feed context in evals (T9), so the line comes from the fixture, never from the prompt.
    assert.doesNotMatch(prompt.body, /Budget:/, `${name}: no Budget line in the prompt`);
    assert.ok(prompt.body.trim().length > 40, `${name}: a real prompt`);
  }
});

test("every case has a Skill grader by full name and at least one outcome grader", () => {
  for (const name of CASES) {
    const { graders } = caseOf(name);
    for (const g of graders) assert.ok(GRADER_TYPES.includes(g.fm.type), `${name}/${g.file}: type ${g.fm.type}`);
    const skill = graders.filter((g) => g.fm.type === "tool_used" && g.fm.tool === "Skill");
    assert.equal(skill.length, 1, `${name}: one Skill grader`);
    assert.ok(SKILLS.includes(skill[0].fm.input_match), `${name}: Skill grader matches ${skill[0].fm.input_match}`);
    const outcome = graders.filter((g) => ["regex", "llm", "file_exists"].includes(g.fm.type) || (g.fm.type === "tool_used" && g.fm.tool !== "Skill"));
    assert.ok(outcome.length >= 1, `${name}: an outcome grader`);
    for (const g of graders) {
      if (g.fm.type === "regex") {
        assert.doesNotThrow(() => new RegExp(g.fm.pattern, g.fm.flags ?? ""), `${name}/${g.file}`);
        assert.ok([undefined, "contains", "not_contains"].includes(g.fm.match) || /^count:\d+$/.test(g.fm.match), `${name}/${g.file}: match`);
      }
      if (g.fm.type === "llm") {
        assert.match(g.body, /^PASS /m, `${name}/${g.file}: a PASS line`);
        assert.match(g.body, /^FAIL /m, `${name}/${g.file}: a FAIL line`);
      }
      if (g.fm.type === "tool_used" && g.fm.max === 0) assert.deepEqual([g.fm.min, g.fm.arm], [0, "both"], `${name}/${g.file}: a must-not check needs min 0 and arm both`);
      // Bash is withheld from every run, so a grader on it could never fail.
      if (g.fm.type === "tool_used") assert.notEqual(g.fm.tool, "Bash", `${name}/${g.file}: no Bash grader`);
    }
    assert.equal(skill[0].fm.weight, 0.25, `${name}: the Skill grader counts a quarter`);
    // Agent is in the runner's default tool set even when the case does not list it, so every
    // case that must not spawn checks the trace.
    const noAgent = graders.filter((g) => g.fm.type === "tool_used" && g.fm.tool === "Agent" && g.fm.max === 0);
    if (!caseOf(name).prompt.fm.allowed_tools.includes("Agent")) assert.equal(noAgent.length, 1, `${name}: a no-Agent grader`);
  }
  assert.equal(caseOf("nudge").graders.find((g) => g.fm.tool === "Skill").fm.input_match, "model-budget:session-records");
});

test("the model and effort the graders expect are the ones the fixture's line names", () => {
  const ROLE = { plan: "plan", build: "build", review: "review", "final-check": "final_check", mechanical: "mechanical" };
  // The row form only, so a reply that quotes the Budget line cannot pass (gen rule, kept here as the contract).
  const C = "[\\s*`]*";
  const rolePattern = (r, m, e) => `(^|\\n)[\\s*\`|-]*${r.replace("_", "[ _]")}${C}\\|${C}${m}${C}\\|${C}${e}\\b`;
  let checked = 0;
  for (const name of CASES) {
    const { prompt, graders } = caseOf(name);
    const b = lineOf(prompt.fm.env.EVAL_MODEL_BUDGET_FIXTURE);
    const hard = b.line.includes(" Hard tasks: plan and review one effort level up.");
    for (const g of graders) {
      if (g.fm.type === "regex" && g.file.startsWith("role-")) {
        const role = ROLE[g.file.slice(5, -3)];
        assert.ok(role, `${name}/${g.file}: a role file`);
        // The hard case asks for one effort level up, and only when the line allows it.
        const up = { high: "xhigh", medium: "high", low: "medium", xhigh: "max", max: "max" };
        const want = name === "hard" && ["plan", "review"].includes(role) ? (assert.ok(hard, "hard: the line allows it"), up[b.effort[role]]) : b.effort[role];
        assert.equal(g.fm.pattern, rolePattern(role, b.roles[role], want), `${name}/${g.file}: the line's ${role} row`);
        const re = new RegExp(g.fm.pattern, g.fm.flags);
        assert.ok(re.test(`x\n${role.replace("_", " ")} | ${b.roles[role]} | ${want} | y`), `${name}/${g.file}: matches a row`);
        assert.ok(!re.test(b.line), `${name}/${g.file}: the quoted line does not pass`);
        checked++;
      }
      if (g.fm.type === "tool_used" && g.fm.tool === "Agent" && g.fm.max !== 0) {
        assert.equal(g.fm.input_match, `"model":\\s*"${b.roles.review}"`, `${name}/${g.file}: the review model`);
        assert.ok(prompt.fm.allowed_tools.includes("Agent"), `${name}: Agent granted`);
        checked++;
      }
    }
  }
  assert.ok(checked >= 25, `checked ${checked}`);
  // Two live cases grant Agent (item 9), no more.
  assert.equal(CASES.filter((n) => caseOf(n).prompt.fm.allowed_tools.includes("Agent")).length, 2);
});

// ---------- the hook in fixture mode ----------

test("in fixture mode the hook prints exactly each fixture's line and writes nothing", () => {
  const parent = tempDir();
  const dir = join(parent, "model-budget");
  for (const name of NAMES) {
    const r = spawnSync(process.execPath, [ENTRY, "hook"], { encoding: "utf8", cwd: parent, env: safeEnv(dir, { EVAL_MODEL_BUDGET_FIXTURE: name }), input: "{}" });
    assert.equal(r.status, 0, name);
    assert.equal(r.stdout, `${lineOf(name).line}\n`, name);
  }
  assert.equal(existsSync(dir), false, "the config folder is never made");
  assert.deepEqual(readdirSync(parent), []);
});

test("the prompt hook runs through hook-entry.mjs, so evals get the fixture line", { todo: "W2.1: W1.2 moves UserPromptSubmit to hook-entry.mjs" }, () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
  for (const ev of ["UserPromptSubmit", "PostToolUse"]) {
    for (const h of hooks[ev].flatMap((e) => e.hooks)) assert.match(`${h.command} ${(h.args ?? []).join(" ")}`, /hook-entry\.mjs/, ev);
  }
});
