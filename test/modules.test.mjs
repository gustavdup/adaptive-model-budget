// Every script module loads, and every 1.4.0 module has the exports its contract names (section 4.3 of
// the 1.4.0 plan). The two entry scripts are started as child processes, never imported: an entry
// that exits would stop the test runner.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tempDir } from "./safe-env.mjs";

const SCRIPTS = fileURLToPath(new URL("../skills/agent-budget/scripts/", import.meta.url));
const ENTRIES = ["hook-entry.mjs", "gate.mjs"];

/** Exports each module must have. A function name maps to "function"; a value to its type. */
const CONTRACT = {
  "files.mjs": ["readJson", "writeAtomic", "renameRetry", "readTail", "readStdin", "appendLine", "gitDirs", "projectRoot", "projectSlug", "excludePath", "progressDir", "stampSeen", "shortHash"],
  "sessions.mjs": ["parseSessions", "stampSession", "othersView", "busyIn", "spendRates", "doctorRows", "onRefresh", "onHook"],
  "prices.mjs": ["normalizeModel", "priceOf", "usdOf"],
  "costs.mjs": ["agentCost", "costOf", "joinAgentLog", "calibrate", "fanoutSlots", "parseCosts", "onRefresh", "onHook", "onAgentCall", "agentStop", "costCommand", "showLines"],
  "pause.mjs": ["pauseWindows", "pauseState", "gateDecision", "wakeTime", "parsePause", "parseGrace", "onRefresh", "onHook", "agentStart", "pauseCommand", "showLines"],
  "records.mjs": ["contextUse", "nudgeDue", "reinjectText", "progressCount", "parseRecords", "onRefresh", "onHook", "recordsCommand", "sessionStart", "preCompact"],
  "doctor.mjs": ["gatherFacts", "doctorReport", "doctorCommand"],
  "fixtures.mjs": ["fixtureFor"],
  "transcripts.mjs": ["usageFromLine", "mergeUsage", "scanTranscripts", "eventFromLine", "transcriptFiles", "projectsDir"],
  "fetch.mjs": ["findClaude", "resolveClaude", "cmdLine", "childEnv", "askClaude", "fetchLimits"],
  "budget.mjs": ["main", "writeAtomic", "hook", "agentHook", "refresh", "makeCtx"],
  "core.mjs": ["buildBudget", "resolveConfig", "fullConfig", "pauseLevel"],
  "job.mjs": ["installJob", "uninstallJob", "jobStatus", "copyScripts", "syncJobScripts"],
  "history.mjs": ["recordReading", "parseHistory"],
};
const VALUES = {
  "prices.mjs": ["PRICES", "PRICES_AS_OF"],
  "fixtures.mjs": ["FIXTURES"],
  "budget.mjs": ["SAFE_FALLBACK", "OWN_FILES", "HOOK_COMMANDS", "MODULES"],
  "core.mjs": ["QUOTES", "SENTENCES", "SETTINGS", "FIT_DROP", "VERSION"],
  "job.mjs": ["SCRIPT_FILES"],
};

test("every script module except the entries can be imported", async () => {
  const all = readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs") && !ENTRIES.includes(f));
  assert.ok(all.length >= 14);
  for (const f of all) await import(new URL(`../skills/agent-budget/scripts/${f}`, import.meta.url).href);
});

test("every module has the exports its contract names", async () => {
  for (const [file, names] of Object.entries(CONTRACT)) {
    const m = await import(new URL(`../skills/agent-budget/scripts/${file}`, import.meta.url).href);
    for (const n of names) assert.equal(typeof m[n], "function", `${file} exports ${n}`);
  }
  for (const [file, names] of Object.entries(VALUES)) {
    const m = await import(new URL(`../skills/agent-budget/scripts/${file}`, import.meta.url).href);
    for (const n of names) assert.ok(Object.hasOwn(m, n), `${file} exports ${n}`);
  }
});

test("the stubs say they are not built (until wave 1 builds them)", async () => {
  // Each check passes once the function is built too: then it must simply not say "not built".
  const stubs = { "costs.mjs": "costCommand", "pause.mjs": "pauseCommand", "records.mjs": "recordsCommand", "doctor.mjs": "doctorCommand", "sessions.mjs": "othersView", "prices.mjs": "usdOf", "fixtures.mjs": "fixtureFor", "transcripts.mjs": "usageFromLine", "fetch.mjs": "resolveClaude" };
  for (const [file, name] of Object.entries(stubs)) {
    const m = await import(new URL(`../skills/agent-budget/scripts/${file}`, import.meta.url).href);
    try {
      await m[name]();
    } catch (e) {
      if (/not built/.test(e.message)) assert.match(e.message, new RegExp(`${name}: not built$`));
    }
  }
});

test("the entry scripts start and exit 0", () => {
  const dir = join(tempDir(), "cfg");
  for (const [file, args] of [["gate.mjs", []], ["hook-entry.mjs", ["agent-stop"]]]) {
    const r = spawnSync(process.execPath, [join(SCRIPTS, file), ...args], { encoding: "utf8", env: safeEnv(dir), input: "{}" });
    assert.equal(r.status, 0, file);
    assert.equal(r.stdout, "", file);
  }
});

test("the gate exits 0 with no output, in fixture mode too", () => {
  const dir = join(tempDir(), "cfg");
  for (const extra of [{}, { EVAL_MODEL_BUDGET_FIXTURE: "open" }]) {
    const r = spawnSync(process.execPath, [join(SCRIPTS, "gate.mjs")], { encoding: "utf8", env: safeEnv(dir, extra), input: '{"agent_id":"a1","tool_name":"Bash"}' });
    assert.deepEqual([r.status, r.stdout], [0, ""]);
  }
});
