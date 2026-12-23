// Security: every skill's Bash and PowerShell pre-approval is an exact rule with no wildcard.
// A `*` in a rule let `node -e <code> .../budget.mjs show` run with no prompt (1.3.0).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILLS = fileURLToPath(new URL("../skills/", import.meta.url));
const SELF = '"${CLAUDE_SKILL_DIR}/scripts/budget.mjs"';
const PLUGIN = '"${CLAUDE_PLUGIN_ROOT}/skills/agent-budget/scripts/budget.mjs"';

function skill(name) {
  const text = readFileSync(join(SKILLS, name, "SKILL.md"), "utf8");
  const end = text.indexOf("\n---", 4);
  const rules = text
    .slice(0, end)
    .split("\n")
    .map((l) => l.match(/^  - ((?:Bash|PowerShell)\((.*)\))$/))
    .filter(Boolean)
    .map((m) => ({ rule: m[1], inner: m[2] }));
  return { rules, body: text.slice(end) };
}

const names = readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

test("there are skills with pre-approved commands to check", () => {
  assert.ok(names.includes("agent-budget"));
  assert.ok(names.filter((n) => skill(n).rules.length > 0).length >= 5);
});

for (const name of names) {
  test(`${name}: every Bash and PowerShell rule is exact, with no wildcard`, () => {
    const { rules } = skill(name);
    const path = name === "agent-budget" ? SELF : PLUGIN;
    for (const { rule, inner } of rules) {
      assert.doesNotMatch(rule, /\*/, rule);
      assert.doesNotMatch(rule, /~|\b[A-Za-z]:[\\/]/, rule);
      assert.ok(inner === `node ${path}` || inner.startsWith(`node ${path} `), rule);
      assert.doesNotMatch(inner, /uninstall --yes/, "uninstall --yes is never pre-approved");
      assert.doesNotMatch(inner, /=/, "commands with free arguments are not pre-approved");
    }
    // Each Bash rule has its PowerShell twin, and the other way round.
    const bash = rules.filter((r) => r.rule.startsWith("Bash(")).map((r) => r.inner).sort();
    const ps = rules.filter((r) => r.rule.startsWith("PowerShell(")).map((r) => r.inner).sort();
    assert.deepEqual(bash, ps);
  });

  test(`${name}: each pre-approved command is written in the body in the same form`, () => {
    const { rules, body } = skill(name);
    for (const { inner } of rules) {
      // The command ends there: a closing backtick or the end of a line. Never a trailing comment,
      // which the model may copy and which then may not match the exact rule (W3.5 m1).
      const at = new RegExp(`${inner.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\`|\\n)`);
      assert.match(body, at, inner);
    }
  });
}
