// Guards on the tests themselves: no test may walk the real ~/.claude/projects folder.
// - Every test file that imports a script that can read transcripts also imports safe-env.mjs, which
//   points this process's CLAUDE_CONFIG_DIR at an empty temp folder.
// - Every in-process refresh() call passes its own temp env.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PROCESS_CLAUDE_DIR, PROCESS_CWD } from "./safe-env.mjs";
import { projectsDir } from "../skills/agent-budget/scripts/transcripts.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const files = readdirSync(HERE).filter((f) => f.endsWith(".test.mjs"));
/** Scripts whose code can read transcripts (or reach a module that does). */
const READERS = ["budget.mjs", "costs.mjs", "sessions.mjs", "records.mjs", "pause.mjs", "transcripts.mjs", "doctor.mjs", "gate.mjs", "hook-entry.mjs"];

test("safe-env points this process's CLAUDE_CONFIG_DIR at a temp folder", () => {
  assert.equal(process.env.CLAUDE_CONFIG_DIR, PROCESS_CLAUDE_DIR);
  const rel = relative(resolve(tmpdir()), resolve(PROCESS_CLAUDE_DIR));
  assert.ok(rel && !rel.startsWith("..") && !rel.startsWith("/"), `${PROCESS_CLAUDE_DIR} is not under ${tmpdir()}`);
  assert.equal(projectsDir(), join(PROCESS_CLAUDE_DIR, "projects"));
});

test("safe-env moves this process into an empty temp folder, so no hook sees the checkout (W3.3 m2)", () => {
  assert.equal(realpathSync(process.cwd()), realpathSync(PROCESS_CWD));
  assert.ok(!relative(resolve(tmpdir()), resolve(PROCESS_CWD)).startsWith(".."));
  assert.deepEqual(readdirSync(PROCESS_CWD), []);
});

test("every test file that imports a transcript-reading script imports safe-env.mjs", () => {
  const bad = [];
  for (const f of files) {
    const text = readFileSync(join(HERE, f), "utf8");
    const reads = READERS.some((s) => text.includes(`from "../skills/agent-budget/scripts/${s}"`));
    if (reads && !/from "\.\/safe-env\.mjs"/.test(text)) bad.push(f);
  }
  assert.deepEqual(bad, []);
});

test("every in-process refresh() call in the tests passes its own env", () => {
  const bad = [];
  for (const f of files.filter((f) => f !== "guard.test.mjs")) {
    readFileSync(join(HERE, f), "utf8")
      .split("\n")
      .forEach((l, i) => {
        if (/(^|[^\w."])refresh\(/.test(l) && !/env:\s*safeEnv\(/.test(l)) bad.push(`${f}:${i + 1}`);
      });
  }
  assert.deepEqual(bad, []);
});
