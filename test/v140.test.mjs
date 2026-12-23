// 1.4.0 CLI and hooks (W1.2): hook commands fail open on bad input, 2 MB stdin and an unwritable
// config folder; each stamping command stamps the right event before its own work; ctx.others is built
// for this session; hooks.json is the exec form through hook-entry.mjs; config set refuses a pair that
// would not take effect (bug 4); show lists the new settings and the modules' lines.
// Temp folders only; every child process runs under safeEnv. main() is never called in-process.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOOK_COMMANDS, MODULES, SAFE_FALLBACK, STAMP_EVENTS, applySettings, liveBudget, makeCtx, runHook, selfHashOf, showText, stripInput, writeAtomic } from "../skills/agent-budget/scripts/budget.mjs";
import { VERSION, buildBudget, fullConfig, resolveConfig } from "../skills/agent-budget/scripts/core.mjs";
import { shortHash } from "../skills/agent-budget/scripts/files.mjs";
import { safeEnv, tempDir } from "./safe-env.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SCRIPTS = join(ROOT, "skills", "agent-budget", "scripts");
const BUDGET = join(SCRIPTS, "budget.mjs");
const ENTRY = join(SCRIPTS, "hook-entry.mjs");
const tmp = () => realpathSync(tempDir());
const run = (script, dir, args, input = "") => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv(dir), cwd: tmp(), input, maxBuffer: 8 * 1024 * 1024 });

const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
/** A fresh reading, so no hook starts a background refresh. */
const fresh = () => ({ version: 1, fetched_at: iso(NOW - 60_000), five_hour: { used: 40, resets_at: iso(NOW + 100 * 60_000) }, seven_day: { used: 20, resets_at: iso(NOW + 3 * 86_400_000) }, fable: null, last_error: null });
function freshDir() {
  const dir = tmp();
  writeFileSync(join(dir, "limits.json"), JSON.stringify(fresh()));
  return dir;
}
/** showText in process never asks the real launchd or cron. */
const noJob = () => "off";
const noSpawn = () => assert.fail("no background refresh with a fresh reading");

// ---------- fail open ----------

const BAD_INPUTS = ["not json", "", "null", "[1,2]", "42", '"text"', '{"session_id":5,"cwd":7,"agent_id":[],"tool_response":"x","tool_input":null}', '{"session_id":"s","cwd":"/nonexistent/folder/here","tool_response":{"status":{"x":1},"agentId":{}}}', "{".repeat(5000)];

test("each hook command exits 0 on bad input, through budget.mjs and hook-entry.mjs", () => {
  const dir = freshDir();
  for (const cmd of HOOK_COMMANDS) {
    for (const input of BAD_INPUTS) {
      for (const script of [BUDGET, ENTRY]) {
        const r = run(script, dir, [cmd], input);
        const what = `${script.endsWith("hook-entry.mjs") ? "entry" : "budget"} ${cmd} ${JSON.stringify(input.slice(0, 30))}`;
        assert.equal(r.status, 0, what);
        assert.doesNotMatch(r.stdout + r.stderr, /not built|Error|model-budget:/, what);
        if (cmd === "hook") assert.match(r.stdout, /^Budget: [^\n]*\n$/, what);
      }
    }
  }
});

test("each hook command exits 0 with 2 MB of stdin (over the 1 MB cap: no input)", () => {
  const dir = freshDir();
  const big = `{"session_id":"s","pad":"${"a".repeat(2 * 1024 * 1024)}"}`;
  for (const cmd of HOOK_COMMANDS) {
    for (const script of [BUDGET, ENTRY]) {
      // The child stops reading at the cap, so the parent may see EPIPE: only status and stdout count.
      const r = run(script, dir, [cmd], big);
      assert.equal(r.status, 0, `${script} ${cmd}`);
      if (cmd === "hook") assert.match(r.stdout, /^Budget: [^\n]*\n$/);
      else assert.equal(r.stdout, "", `${script} ${cmd}`);
    }
  }
  // Over the cap means no input, so no session could be stamped.
  assert.equal(existsSync(join(dir, "sessions.json")), false);
});

const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
test("each hook command exits 0 with an unwritable config folder", { skip: process.platform === "win32" ? "no file modes on Windows" : isRoot ? "root can write anywhere" : false }, (t) => {
  const dir = freshDir();
  chmodSync(dir, 0o500);
  t.after(() => chmodSync(dir, 0o700));
  for (const cmd of HOOK_COMMANDS) {
    for (const script of [BUDGET, ENTRY]) {
      const r = run(script, dir, [cmd], '{"session_id":"s1","agent_id":"a1","cwd":"/tmp","tool_response":{"status":"completed","agentId":"a1"}}');
      assert.equal(r.status, 0, `${script} ${cmd}`);
      if (cmd === "hook") assert.match(r.stdout, /^Budget: 5h 40% open/);
      assert.doesNotMatch(r.stdout + r.stderr, /Error|EACCES|model-budget:/, `${script} ${cmd}`);
    }
  }
});

test("a hook command with an extra argument reads and writes nothing; hook still prints one line", () => {
  const dir = tmp();
  for (const cmd of HOOK_COMMANDS) {
    const r = run(BUDGET, dir, [cmd, "x"], '{"session_id":"s1"}');
    assert.equal(r.status, 0, cmd);
    assert.equal(r.stdout, cmd === "hook" ? `${SAFE_FALLBACK}\n` : "", cmd);
  }
  assert.equal(existsSync(join(dir, "seen.json")), false, "refused before the seen stamp");
});

// ---------- seen.json ----------

test("every hook command stamps seen.json, at most once per 10 minutes, with the version and folder", () => {
  const dir = freshDir();
  for (const cmd of HOOK_COMMANDS) assert.equal(run(BUDGET, dir, [cmd], "{}").status, 0);
  const seen = JSON.parse(readFileSync(join(dir, "seen.json"), "utf8"));
  assert.deepEqual(Object.keys(seen).sort(), [...HOOK_COMMANDS].sort());
  for (const cmd of HOOK_COMMANDS) {
    assert.equal(seen[cmd].v, VERSION);
    assert.equal(realpathSync(seen[cmd].dir), realpathSync(SCRIPTS));
  }
  const at = seen.hook.at;
  run(BUDGET, dir, ["hook"], "{}");
  assert.equal(JSON.parse(readFileSync(join(dir, "seen.json"), "utf8")).hook.at, at, "not again within 10 minutes");
});

// ---------- stamps and others (in process, fakes injected) ----------

/** Fake modules that record every call, in order, into `log`. */
function fakeMods(log, { stampThrows = false, others = { sessions: 2, agents: 3 } } = {}) {
  const mod = (name, handlers) => ({ onHook: (ctx) => (log.push([`${name}.onHook`, ctx]), { extra: {}, said: () => {} }), ...handlers });
  return {
    sessions: mod("sessions", {
      stampSession: (dir, event, input, nowMs, opts) => {
        log.push(["stamp", { dir, event, input, nowMs, opts }]);
        if (stampThrows) throw new Error("stamp failed");
      },
      parseSessions: (raw) => (log.push(["parseSessions", raw]), { v: 1, s: {} }),
      othersView: (all, selfHash, nowMs) => (log.push(["othersView", selfHash]), others),
    }),
    costs: mod("costs", {
      onAgentCall: (ctx) => log.push(["costs.onAgentCall", ctx]),
      agentStop: (ctx) => (log.push(["costs.agentStop", ctx]), { out: "" }),
    }),
    pause: mod("pause", { agentStart: (ctx) => (log.push(["pause.agentStart", ctx]), { out: "" }) }),
    records: mod("records", {
      sessionStart: (ctx) => (log.push(["records.sessionStart", ctx]), { out: "" }),
      preCompact: (ctx) => (log.push(["records.preCompact", ctx]), { out: "" }),
    }),
  };
}
const names = (log) => log.map(([n]) => n);
const INPUT = { session_id: "session-123", cwd: "/tmp", agent_id: "agent-9", tool_response: { status: "completed", agentId: "agent-9" }, tool_input: { description: "[build] x" } };

test("each stamping command stamps its event first, then builds others for this session", async () => {
  const want = { hook: "prompt", "agent-hook": "agent-call", "agent-start": "start", "agent-stop": "stop", "session-start": "session" };
  assert.deepEqual({ ...STAMP_EVENTS }, want);
  const handlerOf = { hook: "costs.onHook", "agent-hook": "costs.onHook", "agent-start": "pause.agentStart", "agent-stop": "costs.agentStop", "session-start": "records.sessionStart" };
  for (const [cmd, event] of Object.entries(want)) {
    const dir = freshDir();
    const log = [];
    await runHook(cmd, dir, { input: INPUT, nowMs: NOW, mods: fakeMods(log), spawnRefresh: noSpawn });
    const stamps = log.filter(([n]) => n === "stamp");
    assert.equal(stamps.length, 1, cmd);
    const s = stamps[0][1];
    assert.deepEqual([s.dir, s.event, s.input, s.nowMs], [dir, event, INPUT, NOW], cmd);
    assert.equal(s.opts.cwd, "/tmp", cmd);
    const order = names(log);
    assert.equal(order[0], "stamp", `${cmd}: the stamp comes first (${order})`);
    assert.ok(order.indexOf("othersView") > 0, `${cmd}: others built after the stamp`);
    assert.ok(order.indexOf(handlerOf[cmd]) > order.indexOf("othersView"), `${cmd}: the work after others`);
    // others is for this session: the short hash of its session_id, never the raw id.
    for (const [, h] of log.filter(([n]) => n === "othersView")) assert.equal(h, shortHash("session-123"), cmd);
    const ctx = log.find(([n]) => n === handlerOf[cmd])[1];
    assert.deepEqual(ctx.others, { sessions: 2, agents: 3 }, cmd);
    assert.deepEqual(ctx.input, INPUT, cmd);
    assert.equal(ctx.cwd, "/tmp", cmd);
  }
});

test("agent-stop stamps with transcripts=off too, before costs.agentStop", async () => {
  const dir = freshDir();
  writeAtomic(join(dir, "config.json"), fullConfig(resolveConfig({ transcripts: "off" })));
  const log = [];
  await runHook("agent-stop", dir, { input: INPUT, nowMs: NOW, mods: fakeMods(log) });
  const order = names(log);
  assert.equal(order[0], "stamp");
  assert.equal(log[0][1].event, "stop");
  assert.ok(order.includes("costs.agentStop"));
});

test("pre-compact never stamps; it still runs its handler", async () => {
  const log = [];
  await runHook("pre-compact", freshDir(), { input: INPUT, nowMs: NOW, mods: fakeMods(log) });
  assert.equal(names(log).includes("stamp"), false);
  assert.ok(names(log).includes("records.preCompact"));
});

test("with the budget off, no hook command stamps or runs a module", async () => {
  const dir = freshDir();
  writeAtomic(join(dir, "config.json"), fullConfig(resolveConfig({ enabled: "off" })));
  for (const cmd of HOOK_COMMANDS) {
    const log = [];
    const out = await runHook(cmd, dir, { input: INPUT, nowMs: NOW, mods: fakeMods(log), spawnRefresh: noSpawn });
    assert.deepEqual(log, [], cmd);
    if (cmd === "hook") assert.match(out, /^Budget: off\./);
    else assert.equal(out, "", cmd);
  }
  assert.equal(existsSync(join(dir, "sessions.json")), false);
});

test("a failed stamp changes nothing else: the line, the handlers and others still run", async () => {
  for (const cmd of HOOK_COMMANDS) {
    const log = [];
    const out = await runHook(cmd, freshDir(), { input: INPUT, nowMs: NOW, mods: fakeMods(log, { stampThrows: true }), spawnRefresh: noSpawn });
    if (cmd === "hook") assert.match(out, /^Budget: 5h 40% open/);
    assert.ok(names(log).includes("othersView"), cmd);
  }
});

test("a stamp that returns a promise is awaited before the work", async () => {
  const log = [];
  const mods = fakeMods(log);
  mods.sessions.stampSession = async () => {
    await new Promise((r) => setTimeout(r, 20));
    log.push(["stamp-done"]);
  };
  await runHook("agent-start", freshDir(), { input: INPUT, nowMs: NOW, mods });
  assert.ok(names(log).indexOf("stamp-done") < names(log).indexOf("othersView"));
});

test("agent-hook passes the same input to costs.onAgentCall", async () => {
  const log = [];
  await runHook("agent-hook", freshDir(), { input: INPUT, nowMs: NOW, mods: fakeMods(log), spawnRefresh: noSpawn });
  const call = log.find(([n]) => n === "costs.onAgentCall");
  assert.ok(call, "onAgentCall ran");
  assert.deepEqual(call[1].input, INPUT);
  assert.equal(call[1].input.tool_input.description, "[build] x");
});

test("a handler's out is printed as it is; a throwing handler prints nothing", async () => {
  const log = [];
  const mods = fakeMods(log);
  mods.pause.agentStart = () => ({ out: '{"hookSpecificOutput":{}}' });
  mods.records.sessionStart = () => {
    throw new Error("boom");
  };
  assert.equal(await runHook("agent-start", freshDir(), { input: INPUT, mods }), '{"hookSpecificOutput":{}}');
  assert.equal(await runHook("session-start", freshDir(), { input: INPUT, mods }), "");
});

test("the hook's module slices reach buildBudget: said callbacks run with the said flags", async () => {
  const log = [];
  const mods = fakeMods(log);
  let flags = null;
  mods.records.onHook = () => ({ extra: { context: null }, said: (f) => (flags = f) });
  await runHook("hook", freshDir(), { input: INPUT, nowMs: NOW, mods, spawnRefresh: noSpawn });
  assert.ok(flags && typeof flags === "object" && "nudge" in flags && "resume" in flags, JSON.stringify(flags));
});

test("the modules' extra slices reach buildBudget as passed, for hook and agent-hook; unknown keys dropped", async () => {
  const others = { sessions: 2, agents: 3 };
  const pause = { flagged: true, used: 96, wake: "14:07", answer: null, deniedAny: false, resumeDue: false };
  for (const cmd of ["hook", "agent-hook"]) {
    const log = [];
    const mods = fakeMods(log);
    mods.sessions.onHook = () => ({ extra: { others, junk: 1 } });
    mods.pause.onHook = () => ({ extra: { pause } });
    mods.costs.onHook = () => {
      throw new Error("costs failed");
    };
    const seen = [];
    const build = (...a) => (seen.push(a[4]), buildBudget(...a));
    await runHook(cmd, freshDir(), { input: INPUT, nowMs: NOW, mods, spawnRefresh: noSpawn, build });
    assert.equal(seen.length, 1, cmd);
    assert.deepEqual(seen[0], { others, pause }, cmd);
  }
  // Switched off: no module runs, so buildBudget gets an empty extra.
  const dir = freshDir();
  writeAtomic(join(dir, "config.json"), fullConfig(resolveConfig({ enabled: "off" })));
  const seen = [];
  await runHook("hook", dir, { input: INPUT, nowMs: NOW, mods: fakeMods([]), spawnRefresh: noSpawn, build: (...a) => (seen.push(a[4]), buildBudget(...a)) });
  assert.deepEqual(seen, [{}]);
});

test("selfHashOf and makeCtx: others is for this session with hook input, for all without", () => {
  assert.equal(selfHashOf({ session_id: "abc" }), shortHash("abc"));
  for (const bad of [null, {}, { session_id: 5 }, { session_id: "" }, "x"]) assert.equal(selfHashOf(bad), null);
  const seen = [];
  const sessionsMod = { parseSessions: () => ({}), othersView: (all, h) => (seen.push(h), { sessions: 0, agents: 0 }) };
  const dir = tmp();
  makeCtx(dir, { input: { session_id: "abc" }, sessionsMod });
  makeCtx(dir, { sessionsMod });
  assert.deepEqual(seen, [shortHash("abc"), null]);
  // The real module, with no sessions file: nobody else is counted.
  const real = makeCtx(dir, { input: { session_id: "abc" } }).others;
  assert.equal(real.sessions, 0);
  assert.equal(real.agents, 0);
  // A module that throws: others is null, and the ctx is still built.
  const bad = { parseSessions: () => { throw new Error("x"); }, othersView: () => ({}) };
  assert.equal(makeCtx(dir, { input: { session_id: "abc" }, sessionsMod: bad }).others, null);
});

// ---------- hooks.json ----------

test("hooks.json: exec form, every entry through hook-entry.mjs but the gate, fail open", () => {
  const raw = readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8");
  const h = JSON.parse(raw).hooks;
  assert.doesNotMatch(raw, /\|\| true|2>\/dev\/null|"shell"/, "no shell form");
  const want = {
    UserPromptSubmit: [undefined, "hook-entry.mjs", "hook", 5],
    PostToolUse: ["Agent|Task", "hook-entry.mjs", "agent-hook", 5],
    PreToolUse: ["Bash|Edit|Write|MultiEdit|NotebookEdit", "gate.mjs", undefined, 3],
    SubagentStart: [undefined, "hook-entry.mjs", "agent-start", 3],
    SubagentStop: [undefined, "hook-entry.mjs", "agent-stop", 30],
    SessionStart: ["startup|resume|compact", "hook-entry.mjs", "session-start", 5],
    PreCompact: ["manual|auto", "hook-entry.mjs", "pre-compact", 5],
  };
  assert.deepEqual(Object.keys(h).sort(), Object.keys(want).sort());
  for (const [event, [matcher, script, cmd, timeout]] of Object.entries(want)) {
    assert.equal(h[event].length, 1, `${event}: one entry`);
    assert.equal(h[event][0].matcher, matcher, event);
    assert.equal(h[event][0].hooks.length, 1, event);
    const e = h[event][0].hooks[0];
    assert.equal(e.type, "command", event);
    assert.equal(e.command, "node", event);
    assert.equal(e.timeout, timeout, event);
    assert.equal(e.async, event === "SubagentStop" ? true : undefined, event);
    assert.equal(e.args[0], `\${CLAUDE_PLUGIN_ROOT}/skills/agent-budget/scripts/${script}`, event);
    assert.deepEqual(e.args.slice(1), cmd ? [cmd] : [], event);
    assert.ok(existsSync(join(ROOT, e.args[0].replace("${CLAUDE_PLUGIN_ROOT}/", ""))), `${event}: the script exists`);
    if (cmd) assert.ok(HOOK_COMMANDS.includes(cmd), event);
    assert.equal(e.onFailure, undefined, event);
  }
});

// ---------- config set (bug 4) ----------

const cli = (dir, ...args) => spawnSync(process.execPath, [BUDGET, ...args], { encoding: "utf8", env: safeEnv(dir), cwd: tmp() });

test("config set refuses a pair an old problem would undo, and leaves the file unchanged", () => {
  const dir = tmp();
  const text = '{"thresholds":{"steady":50,"tight":95,"out":90}}\n';
  writeFileSync(join(dir, "config.json"), text);
  const r = cli(dir, "config", "set", "thresholds.out=30");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /"thresholds\.out=30" would not take effect/);
  assert.match(r.stderr, /thresholds must rise/);
  assert.equal(readFileSync(join(dir, "config.json"), "utf8"), text);
  // A pair that fixes the problem is taken.
  const ok = cli(dir, "config", "set", "thresholds.tight=80");
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).thresholds, { steady: 50, tight: 80, out: 90 });
});

test("config set on a config.json that is not an object starts empty and saves", () => {
  for (const bad of ["[1]", '"text"', "42"]) {
    const dir = tmp();
    writeFileSync(join(dir, "config.json"), `${bad}\n`);
    const r = cli(dir, "config", "set", "pace=off");
    assert.equal(r.status, 0, `${bad}: ${r.stderr}`);
    const saved = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
    assert.equal(saved.pace, "off", bad);
    assert.equal(resolveConfig(saved).problems.length, 0, bad);
  }
});

test("applySettings checks each pair took effect, the last pair for a key wins", () => {
  assert.equal(applySettings(null, ["pace=on", "pace=off"]).pace, "off");
  assert.equal(applySettings([1], ["fanout=3"]).fanout, 3);
  const all = applySettings({}, ["all.mechanical=haiku", "effort.all.build=high"]);
  assert.ok(Object.values(all.roles).every((r) => r.mechanical === "haiku"));
  assert.ok(Object.values(all.effort).every((r) => r.build === "high"));
  // Rising together in one call is fine; an old bad file undoes a single pair.
  assert.deepEqual(applySettings({}, ["thresholds.steady=20", "thresholds.tight=30", "thresholds.out=40"]).thresholds, { steady: 20, tight: 30, out: 40 });
  assert.throws(() => applySettings({ thresholds: { steady: 50, tight: 95, out: 90 } }, ["thresholds.steady=10"]), /"thresholds\.steady=10" would not take effect/);
  // A new problem is still named as before.
  assert.throws(() => applySettings({}, ["thresholds.out=40"]), /thresholds must rise/);
  // New settings: limit_auto_pause_at and records.
  assert.equal(applySettings({}, ["limit_auto_pause_at=90", "records=on", "limit_auto_pause=on"]).limit_auto_pause_at, 90);
});

test("config set over a nested value that is not an object names no raw error and saves", () => {
  for (const [bad, pair, check] of [
    [{ roles: "x" }, "open.plan=sonnet", (c) => c.roles.open.plan === "sonnet"],
    [{ effort: 5 }, "effort.all.build=high", (c) => c.effort.tight.build === "high"],
    [{ roles: { open: [1] } }, "open.plan=sonnet", (c) => c.roles.open.plan === "sonnet"],
    [{ thresholds: "x" }, "thresholds.out=95", (c) => c.thresholds.out === 95],
  ]) {
    const dir = tmp();
    writeFileSync(join(dir, "config.json"), JSON.stringify(bad));
    const r = cli(dir, "config", "set", pair);
    assert.equal(r.status, 0, `${JSON.stringify(bad)}: ${r.stderr}`);
    assert.ok(check(resolveConfig(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")))), JSON.stringify(bad));
  }
});

// ---------- show ----------

test("show lists the new settings and the pause and cost modules' lines", () => {
  const dir = freshDir();
  writeAtomic(join(dir, "config.json"), fullConfig(resolveConfig({ fanout: 4, limit_auto_pause: "on", limit_auto_pause_at: 85, records: "on", thresholds: { steady: 50, tight: 75, out: 92 } })));
  const mods = {
    ...MODULES,
    sessions: { parseSessions: () => ({}), othersView: () => null },
    pause: { showLines: () => ["Pause: not active.", 7] },
    costs: { showLines: () => ["Cost per agent kind: none measured yet."] },
  };
  const text = showText(dir, NOW, { mods, jobState: noJob });
  assert.match(text, /^Parallel agents: at most 4 at once \(fanout\), shared by every Claude Code session on this machine\.$/m);
  assert.doesNotMatch(text, /^Pause near the 5h limit/m, "D9: the pause setting is shown once, by the pause module");
  assert.match(text, /^Session records: on /m);
  assert.match(text, /^Pause: not active\.$/m);
  assert.match(text, /^Cost per agent kind: none measured yet\.$/m);
  assert.doesNotMatch(text, /^7$/m, "only strings are shown");
});

test("show works with the real stubs and with throwing or async showLines", () => {
  const dir = freshDir();
  const real = showText(dir, NOW, { jobState: noJob });
  assert.match(real, /^Pause: ask at 95 % of the 5h limit \(ask:/m);
  assert.equal(real.match(/^Pause/gm).length, 1, "D9: one pause setting line");
  const mods = { ...MODULES, pause: { showLines: () => { throw new Error("x"); } }, costs: { showLines: async () => ["late"] } };
  const text = showText(dir, NOW, { mods, jobState: noJob });
  assert.doesNotMatch(text, /late|Error/);
});

test("the background refresh is spawned hidden on Windows", () => {
  const src = readFileSync(BUDGET, "utf8");
  const spawnCall = /function defaultSpawn\(\) \{[\s\S]*?\n\}/.exec(src)[0];
  assert.match(spawnCall, /windowsHide: true/);
});

test("show says only the setting for limit_auto_pause=off, with no level", () => {
  const dir = freshDir();
  writeAtomic(join(dir, "config.json"), fullConfig(resolveConfig({ limit_auto_pause: "off" })));
  const text = showText(dir, NOW, { jobState: noJob });
  assert.match(text, /^Pause: off \(subagents are never paused near the 5h limit\)\.$/m);
  assert.doesNotMatch(text, /off at \d+ %/);
});

// ---------- review fixes (R1.2) ----------

test("an async module failure after an async gap still exits 0, silent, for every hook command", () => {
  // A copy of the scripts with records.onHook async and rejecting late, and costs.onAgentCall slow.
  const scripts = tmp();
  for (const f of readdirSync(SCRIPTS)) if (f.endsWith(".mjs")) copyFileSync(join(SCRIPTS, f), join(scripts, f));
  const rec = readFileSync(join(scripts, "records.mjs"), "utf8").replace(
    /export const onHook = [^\n]*/,
    'export const onHook = async (ctx) => { await new Promise((r) => setTimeout(r, 30)); throw new Error("boom-async"); };\nsetTimeout(() => { throw new Error("boom-timer"); }, 40);',
  );
  writeFileSync(join(scripts, "records.mjs"), rec);
  const costs = readFileSync(join(scripts, "costs.mjs"), "utf8").replace(/export const onAgentCall = [^\n]*/, "export const onAgentCall = async (ctx) => { await new Promise((r) => setTimeout(r, 100)); };");
  writeFileSync(join(scripts, "costs.mjs"), costs);
  const dir = freshDir();
  for (const cmd of HOOK_COMMANDS) {
    for (const script of ["budget.mjs", "hook-entry.mjs"]) {
      const r = run(join(scripts, script), dir, [cmd], JSON.stringify(INPUT));
      assert.equal(r.status, 0, `${script} ${cmd}: ${r.stderr}`);
      assert.equal(r.stderr, "", `${script} ${cmd}`);
      if (cmd === "hook") assert.match(r.stdout, /^Budget: [^\n]*\n$/, `${script} ${cmd}`);
    }
  }
});

test("agent-hook gives its line before costs.onAgentCall settles, and waits for it only so long", async () => {
  const dir = freshDir();
  // An old care key and the 5h nearly out, so the agent hook has news to say.
  writeFileSync(join(dir, "limits.json"), JSON.stringify({ ...fresh(), five_hour: { used: 92, resets_at: iso(NOW + 200 * 60_000) } }));
  const log = [];
  const mods = fakeMods(log);
  mods.costs.onAgentCall = () => new Promise(() => {}); // never settles
  const outs = [];
  const t0 = Date.now();
  const out = await runHook("agent-hook", dir, { input: INPUT, nowMs: NOW, mods, spawnRefresh: () => {}, onOut: (o) => outs.push([o, Date.now() - t0]), agentCallWaitMs: 100 });
  assert.equal(outs.length, 1);
  assert.equal(outs[0][0], out);
  assert.match(out, /Budget update:/);
  assert.ok(outs[0][1] < 100, "the line came before the wait");
  assert.ok(Date.now() - t0 < 1000, "the wait is bounded");
});

test("without a usable hook input, others counts every session, this one included (the safe side)", async () => {
  for (const input of [null, {}, { session_id: 7 }]) {
    const log = [];
    await runHook("hook", freshDir(), { input, nowMs: NOW, mods: fakeMods(log), spawnRefresh: noSpawn });
    const views = log.filter(([n]) => n === "othersView").map(([, h]) => h);
    assert.ok(views.length > 0);
    assert.ok(views.every((h) => h === null), JSON.stringify(input));
  }
});

test("stripInput drops prompt text, agent prompts and reports, keeps ids, status and the description", () => {
  const raw = { session_id: "s", cwd: "/x", prompt: "P", last_assistant_message: "L", tool_input: { description: "[build] d", prompt: "TP", model: "opus" }, tool_response: { status: "completed", agentId: "a", content: [{ text: "C" }], prompt: "RP", usage: { input_tokens: 1 } } };
  const s = stripInput(raw);
  assert.deepEqual(s, { session_id: "s", cwd: "/x", tool_input: { description: "[build] d", model: "opus" }, tool_response: { status: "completed", agentId: "a", usage: { input_tokens: 1 } } });
  assert.equal(raw.prompt, "P", "the original is not changed");
  for (const bad of [null, [1], "x", 5]) assert.equal(stripInput(bad), null);
  assert.deepEqual(stripInput({ tool_input: "x" }), { tool_input: "x" });
  // A background agent's completion notice (W3.1 F3): only a flag is left, never the text.
  assert.deepEqual(stripInput({ session_id: "s", prompt: "<task-notification>\n<task-id>x</task-id>" }), { session_id: "s", task_notification: true });
  assert.deepEqual(stripInput({ session_id: "s", prompt: "please <task-notification>" }), { session_id: "s" }, "prefix only");
  assert.deepEqual(stripInput({ session_id: "s", task_notification: true }), { session_id: "s" }, "never taken from the input itself");
});

test("the hook CLI strips the prompt before any module sees it", () => {
  // Through the real CLI: a marker in the prompt never reaches a file in the config folder.
  const dir = freshDir();
  for (const cmd of HOOK_COMMANDS) run(BUDGET, dir, [cmd], JSON.stringify({ ...INPUT, prompt: "MARKER-PROMPT-77", tool_response: { status: "completed", content: "MARKER-PROMPT-77" } }));
  for (const f of readdirSync(dir)) if (f.endsWith(".json") || f.endsWith(".log")) assert.doesNotMatch(readFileSync(join(dir, f), "utf8"), /MARKER-PROMPT-77/, f);
});

test("stdin that never ends: hook commands still finish in time and exit 0", async () => {
  const dir = freshDir();
  for (const cmd of ["hook", "agent-start"]) {
    const child = spawn(process.execPath, [ENTRY, cmd], { env: safeEnv(dir), cwd: tmp(), stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.write('{"session_id":"s"'); // never ended
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const t0 = Date.now();
    const code = await new Promise((res) => {
      const kill = setTimeout(() => child.kill(), 4000);
      child.on("exit", (c) => (clearTimeout(kill), res(c)));
    });
    assert.equal(code, 0, cmd);
    assert.ok(Date.now() - t0 < 3000, `${cmd} took ${Date.now() - t0} ms`);
    assert.equal(err, "", cmd);
    if (cmd === "hook") assert.match(out, /^Budget: 5h 40% open/);
    child.stdin.destroy();
  }
});

// ---------- check and refresh give the hook's line (R1.11 B1) ----------

test("liveBudget passes the modules' slices to buildBudget, others for every session, said called", () => {
  const dir = freshDir();
  const others = { sessions: 1, agents: 2 };
  const pause = { flagged: true, used: 96, wake: "14:07", answer: "yes", deniedAny: false, resumeDue: false };
  const slotsFor = () => 4;
  const views = [];
  let saidFlags = null;
  const modules = [
    { onHook: (ctx) => (views.push(ctx.others), { extra: { others } }) },
    { onHook: () => ({ extra: { slotsFor } }) },
    { onHook: () => ({ extra: { pause }, said: (f) => (saidFlags = f) }) },
  ];
  const sessionsMod = { parseSessions: () => ({}), othersView: (all, h) => (views.push(h), { sessions: 9, agents: 9 }) };
  const seen = [];
  liveBudget(dir, { nowMs: NOW, modules, sessionsMod, build: (...a) => (seen.push(a[4]), buildBudget(...a)) });
  assert.deepEqual(seen, [{ others, slotsFor, pause }]);
  assert.equal(views[0], null, "no hook input: othersView counts this session too");
  assert.ok(saidFlags && "nudge" in saidFlags);
  // Switched off: no module runs.
  writeAtomic(join(dir, "config.json"), fullConfig(resolveConfig({ enabled: "off" })));
  const seenOff = [];
  liveBudget(dir, { nowMs: NOW, modules: [{ onHook: () => assert.fail("no module while off") }], build: (...a) => (seenOff.push(a[4]), buildBudget(...a)) });
  assert.deepEqual(seenOff, [{}]);
});

test("check and every refresh form build their printed line with the modules (CLI, copied scripts)", () => {
  // pause.onHook in the copy notes each call in a file, so the CLI path is seen end to end. The real
  // pause sentence needs W1.1's core and W1.6's pause.mjs: that check moves to W2.1.
  const scripts = tmp();
  for (const f of readdirSync(SCRIPTS)) if (f.endsWith(".mjs")) copyFileSync(join(SCRIPTS, f), join(scripts, f));
  const stub = 'import * as __fs from "node:fs"; import * as __path from "node:path";\nexport const onHook = (ctx) => { __fs.appendFileSync(__path.join(ctx.dir, "onhook.txt"), "x\\n"); return { extra: { pause: { flagged: true, used: 96, wake: "14:07", answer: "yes", deniedAny: false, resumeDue: false } } }; };\n';
  const pauseSrc = readFileSync(join(scripts, "pause.mjs"), "utf8").replace(
    /export (?:const onHook = [^\n]*|function onHook\()/,
    (m) => stub + (m.startsWith("export function") ? "function realOnHook(" : ""),
  );
  writeFileSync(join(scripts, "pause.mjs"), pauseSrc);
  const calls = (dir) => (existsSync(join(dir, "onhook.txt")) ? readFileSync(join(dir, "onhook.txt"), "utf8").split("\n").filter(Boolean).length : 0);
  for (const args of [["check"], ["refresh"], ["refresh", "--force"]]) {
    const dir = freshDir();
    const r = run(join(scripts, "budget.mjs"), dir, args);
    assert.match(r.stdout, /^Budget: /, args.join(" "));
    assert.ok(calls(dir) >= 1, `${args.join(" ")}: the modules ran for the printed line`);
  }
  // Off: check prints the off line, fetches nothing and runs no module.
  const dir = freshDir();
  writeAtomic(join(dir, "config.json"), fullConfig(resolveConfig({ enabled: "off" })));
  const c = run(join(scripts, "budget.mjs"), dir, ["check"]);
  assert.match(c.stdout, /^Budget: off\./);
  assert.equal(calls(dir), 0);
});
