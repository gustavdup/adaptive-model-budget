#!/usr/bin/env node
// model-budget: the PreToolUse gate (item 3). Pauses subagents near the 5h limit.
//
// 1. EVAL_MODEL_BUDGET_FIXTURE set to any value: exit 0 at once, no output, no read.
// 2. Fast path: read stdin (1 MB cap, 250 ms). No "agent_id" in the text: exit 0 at once, with no
//    file read and none of our modules loaded. The main session only ever takes this path.
// 3. Slow path: pause.mjs's gateRun, keyed on a non-empty top-level agent_id only, never agent_type
//    (a session started with --agent has an agent_type and no agent_id).
// 4. A deny is JSON on stdout with exit 0. Never exit 2. Any error, timeout or bad JSON: exit 0, no output.
//
// Nothing is imported statically: the fast path loads no module at all, and a broken module can never
// stop this file loading.
if (process.env.EVAL_MODEL_BUDGET_FIXTURE !== undefined) process.exit(0);
// Last resort: whatever throws, allow the call silently (exit 0, nothing on stderr).
process.on("uncaughtException", () => process.exit(0));
process.on("unhandledRejection", () => process.exit(0));

const STDIN_CAP = 1024 * 1024;
const STDIN_WAIT_MS = 250;
/** Under the hook's 3 s timeout: whatever happens, allow. */
const GIVE_UP_MS = 2_500;

function finish(text) {
  process.exitCode = 0;
  if (!text) process.exit(0);
  process.stdout.write(`${text}\n`, () => process.exit(0));
}

/** stdin as text, or null for a TTY, over the cap, a timeout or an error. */
function readStdin() {
  return new Promise((done) => {
    const s = process.stdin;
    if (!s || s.isTTY) return done(null);
    const chunks = [];
    let size = 0;
    const end = (v) => {
      clearTimeout(timer);
      s.removeAllListeners("data");
      s.removeAllListeners("end");
      try {
        s.pause();
        s.destroy();
      } catch {}
      done(v);
    };
    const timer = setTimeout(() => end(null), STDIN_WAIT_MS);
    s.on("data", (c) => {
      size += c.length;
      if (size > STDIN_CAP) return end(null);
      chunks.push(c);
    });
    s.on("end", () => end(Buffer.concat(chunks).toString("utf8")));
    s.on("error", () => end(null));
  });
}

async function run() {
  const text = await readStdin();
  if (!text || !text.includes('"agent_id"')) return "";
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    return "";
  }
  if (typeof input?.agent_id !== "string" || input.agent_id === "") return "";
  const [{ spawn }, { homedir }, { dirname, join }, { fileURLToPath }] = await Promise.all([import("node:child_process"), import("node:os"), import("node:path"), import("node:url")]);
  const here = dirname(fileURLToPath(import.meta.url));
  const { gateRun } = await import("./pause.mjs");
  const dir = process.env.MODEL_BUDGET_DIR || join(homedir(), ".config", "model-budget");
  const spawnRefresh = () => {
    const child = spawn(process.execPath, [join(here, "budget.mjs"), "refresh", "--quiet", "--force"], { detached: true, stdio: "ignore", windowsHide: true, env: process.env });
    child.on("error", () => {});
    child.unref();
  };
  let cwd = null;
  try {
    cwd = process.cwd();
  } catch {}
  return gateRun(dir, input, { cwd, spawnRefresh, scriptsDir: here });
}

setTimeout(() => process.exit(0), GIVE_UP_MS).unref();
run().then(
  (out) => finish(out),
  () => finish(""),
);
