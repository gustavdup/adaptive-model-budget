// Every CLI run in the tests uses this environment, so no test can touch a real job or real files:
// - HOME is an empty temp folder, so no real launchd plist (or ~/.config, or ~/.claude) is found.
//   On Windows homedir() ignores HOME, so USERPROFILE, HOMEDRIVE, HOMEPATH, APPDATA and LOCALAPPDATA
//   point into the same temp folder;
// - PATH is an empty temp folder, so no real `crontab` can run, wherever node is installed
//   (node itself is started by its absolute path). Any other-case key (`Path` on Windows) is removed;
// - MODEL_BUDGET_NO_JOB=1, so job.mjs starts no process at all. On Windows an empty PATH does not
//   hide system tools, so this is the real guard. Tests that drive the fake crontab clear it on purpose;
// - CLAUDE_CONFIG_DIR points into the temp HOME, so no real transcripts are read.
// Importing this file has two side effects beyond cleaning up its own temp folders on exit: it points
// this test process's own CLAUDE_CONFIG_DIR at an empty temp folder, and moves its working folder to
// another (PROCESS_CWD). So an in-process call that falls
// back to process.env (refresh, a module's onRefresh) can never read the real ~/.claude/projects.
// Each such call should still pass `env: safeEnv(dir)`; test/guard.test.mjs checks both.
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import assert from "node:assert/strict";

const made = [];
process.on("exit", () => {
  try {
    process.chdir(tmpdir()); // Windows cannot remove the working folder
  } catch {}
  for (const d of made) {
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

/** A temp folder that is removed when the test process exits. */
export function tempDir(prefix = "model-budget-test-") {
  const d = mkdtempSync(join(tmpdir(), prefix));
  made.push(d);
  return d;
}

/** The temp folder this process's CLAUDE_CONFIG_DIR points at (set on import). */
export const PROCESS_CLAUDE_DIR = join(tempDir("model-budget-claude-"), ".claude");
process.env.CLAUDE_CONFIG_DIR = PROCESS_CLAUDE_DIR;

/**
 * This test process also works in an empty temp folder (set on import). A hook run with no cwd of its
 * own (a child without `cwd`, an in-process hook with no input) then sees that folder, never the
 * checkout, so the pause's tidy-up can never remove the repo's own `.session/agents/PAUSE`.
 */
export const PROCESS_CWD = tempDir("model-budget-cwd-");
process.chdir(PROCESS_CWD);

export function safeEnv(dir, extra = {}) {
  const home = tempDir("model-budget-home-");
  const path = tempDir("model-budget-path-");
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.toUpperCase() === "PATH" && k !== "PATH") delete env[k];
  const root = parse(home).root;
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    HOMEDRIVE: root.replace(/[\\/]+$/, ""),
    HOMEPATH: home.slice(root.length - 1),
    APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"),
    PATH: path,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    MODEL_BUDGET_DIR: dir,
    MODEL_BUDGET_CLAUDE: "/nonexistent/claude",
    MODEL_BUDGET_NO_JOB: "1",
    ...extra,
  };
}

/** True where file modes mean little (Windows), so mode asserts are skipped there. */
export const NO_MODES = process.platform === "win32";

/** Asserts a file's permission bits (`mode & 0o777`). Skipped on Windows, where modes mean little. */
export function assertMode(file, mode, message) {
  if (NO_MODES) return;
  assert.equal(statSync(file).mode & 0o777, mode, message);
}

/** The options for a test that cannot run on Windows: `test(name, winSkip(reason), fn)`. */
export function winSkip(reason) {
  return { skip: process.platform === "win32" ? reason : false };
}
