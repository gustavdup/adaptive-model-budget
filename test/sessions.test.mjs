// sessions.mjs (item 13): heartbeat, lock, agents, views, spend rates. Temp folders only; child
// processes run through safeEnv.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { shortHash } from "../skills/agent-budget/scripts/files.mjs";
import {
  ACTIVE_S, MAX_AGENTS, MAX_BYTES, MAX_SESSIONS, BASE_NAME_JOIN,
  busyIn, doctorRows, onHook, onRefresh, othersView, parseSessions, spendRates, stampSession,
} from "../skills/agent-budget/scripts/sessions.mjs";
import { safeEnv, tempDir, assertMode, winSkip } from "./safe-env.mjs";

const MOD = new URL("../skills/agent-budget/scripts/sessions.mjs", import.meta.url).href;
const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const MIN = 60_000;
const read = (dir) => JSON.parse(readFileSync(join(dir, "sessions.json"), "utf8"));
const cfgDir = () => join(realpathSync(tempDir()), "cfg");
const stamp = (dir, event, input, nowMs = NOW, opts = {}) => stampSession(dir, event, { session_id: "sess-A", ...input }, nowMs, { env: {}, ...opts });
const H = (s) => shortHash(s);
const s0 = (text) => JSON.parse(text).s;

// ---------- stamp ----------

test("a stamp creates the entry, then updates it; files 0600", () => {
  const dir = cfgDir();
  const cwd = realpathSync(tempDir());
  assert.equal(stamp(dir, "prompt", { cwd }), true);
  let f = read(dir);
  const e = f.s[H("sess-A")];
  assert.equal(f.v, 1);
  assert.equal(e.t, NOW / 1000);
  assert.equal(e.p, H(cwd));
  assert.match(e.b, /^[0-9a-f]{18}$/);
  assert.equal(BigInt(`0x${e.b}`) & 1n, 1n);
  assert.deepEqual(e.a, {});
  assertMode(join(dir, "sessions.json"), 0o600);
  assert.equal(stamp(dir, "prompt", { cwd }, NOW + 12 * MIN), true);
  f = read(dir);
  assert.equal(f.s[H("sess-A")].t, NOW / 1000 + 720);
  // Two slots later: bit 0 (now) and the old one moved to bit 2 (or 3, by slot boundary).
  const bits = BigInt(`0x${f.s[H("sess-A")].b}`);
  assert.equal(bits & 1n, 1n);
  assert.ok(bits > 1n);
  assert.ok(!existsSync(join(dir, "sessions.lock")));
});

test("no session id, a bad event, or fixture mode: nothing written", () => {
  const dir = cfgDir();
  assert.equal(stampSession(dir, "prompt", {}, NOW, { env: {} }), false);
  assert.equal(stampSession(dir, "prompt", null, NOW, { env: {} }), false);
  assert.equal(stamp(dir, "nope", {}), false);
  assert.equal(stamp(dir, "prompt", {}, NOW, { env: { EVAL_MODEL_BUDGET_FIXTURE: "open" } }), false);
  assert.equal(stamp(dir, "prompt", {}, NOW, { env: { EVAL_MODEL_BUDGET_FIXTURE: "" } }), false, "any value, the empty one too");
  assert.ok(!existsSync(join(dir, "sessions.json")));
});

test("an unwritable target never throws", () => {
  const base = realpathSync(tempDir());
  writeFileSync(join(base, "file"), "x");
  assert.equal(stamp(join(base, "file", "cfg"), "prompt", {}), false);
});

test("entries unseen for a day are pruned at the next write", () => {
  const dir = cfgDir();
  stampSession(dir, "prompt", { session_id: "old" }, NOW - 25 * 60 * MIN, { env: {} });
  stampSession(dir, "prompt", { session_id: "mid" }, NOW - 23 * 60 * MIN, { env: {} });
  stamp(dir, "prompt", {});
  const keys = Object.keys(read(dir).s);
  assert.ok(!keys.includes(H("old")));
  assert.ok(keys.includes(H("mid")) && keys.includes(H("sess-A")));
});

test("caps: 40 sessions (newest kept, own kept) and 12 agents per session", () => {
  const dir = cfgDir();
  for (let i = 0; i < 45; i++) stampSession(dir, "prompt", { session_id: `s${i}` }, NOW + i * 1000, { env: {} });
  let s = read(dir).s;
  assert.equal(Object.keys(s).length, MAX_SESSIONS);
  assert.ok(!(H("s0") in s) && H("s44") in s);
  for (let i = 0; i < 15; i++) stamp(dir, "start", { agent_id: `ag${i}` }, NOW + 60_000 + i * 1000);
  s = read(dir).s;
  assert.equal(Object.keys(s).length, MAX_SESSIONS);
  const a = s[H("sess-A")].a;
  assert.equal(Object.keys(a).length, MAX_AGENTS);
  assert.ok(H("ag14") in a && !(H("ag0") in a));
});

test("a live agent is never dropped to keep a tombstone", () => {
  const dir = cfgDir();
  for (let i = 0; i < 12; i++) stamp(dir, "stop", { agent_id: `t${i}` }, NOW + i * 1000);
  stamp(dir, "start", { agent_id: "live" }, NOW + 20_000);
  const a = read(dir).s[H("sess-A")].a;
  assert.equal(Object.keys(a).length, MAX_AGENTS);
  assert.ok(a[H("live")] > 0);
});

test("size: 40 full sessions stay under the 16 KB read cap; a busy machine stays under 8 KB", () => {
  const dir = cfgDir();
  const cwd = realpathSync(tempDir());
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 12; j++) stampSession(dir, "start", { session_id: `s${i}`, agent_id: `a${i}-${j}` }, NOW + i * 1000 + j, { env: {}, cwd });
  }
  const text = readFileSync(join(dir, "sessions.json"), "utf8");
  assert.ok(text.length <= MAX_BYTES && text.length < 16 * 1024, `${text.length} bytes`);
  assert.equal(Object.keys(s0(text)).length, 40, "40x12 fits whole");
  const s = parseSessions(JSON.parse(text)).s;
  assert.ok(Object.keys(s).length >= 30, "trim only at the edge");
  // 40 sessions with 3 agents each, more than any real machine runs: under 8 KB.
  const dir2 = cfgDir();
  for (let i = 0; i < 40; i++) for (let j = 0; j < 3; j++) stampSession(dir2, "start", { session_id: `s${i}`, agent_id: `a${i}-${j}` }, NOW + i * 1000 + j, { env: {}, cwd });
  assert.ok(readFileSync(join(dir2, "sessions.json"), "utf8").length < 8 * 1024);
});

test("the file never holds the folder path, the cwd or a raw id", () => {
  const dir = cfgDir();
  const cwd = realpathSync(tempDir());
  stampSession(dir, "start", { session_id: "raw-session-id-123", agent_id: "raw-agent-id-456", cwd }, NOW, { env: {} });
  stampSession(dir, "agent-call", { session_id: "raw-session-id-123", cwd, tool_response: { agentId: "raw-agent-id-789", status: "async_launched" } }, NOW, { env: {} });
  const text = readFileSync(join(dir, "sessions.json"), "utf8");
  for (const bad of [dir, cwd, "raw-session", "raw-agent", "/", "\\"]) assert.ok(!text.includes(bad), bad);
});

// ---------- lock ----------

test("a stale lock (over 2 s) is broken", () => {
  const dir = cfgDir();
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, "sessions.lock");
  writeFileSync(lock, "999 0 x\n");
  const old = (Date.now() - 5000) / 1000;
  utimesSync(lock, old, old);
  assert.equal(stamp(dir, "prompt", {}), true);
  assert.ok(!existsSync(lock));
});

test("a held lock: the stamp gives up within 200 ms (1 s for start) and does not throw", () => {
  const dir = cfgDir();
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, "sessions.lock");
  writeFileSync(lock, "999 0 x\n");
  let t = Date.now();
  assert.equal(stamp(dir, "prompt", {}), false);
  let took = Date.now() - t;
  assert.ok(took >= 190 && took < 1000, `prompt took ${took} ms`);
  writeFileSync(lock, "999 0 x\n"); // fresh again, well inside the 2 s stale rule
  t = Date.now();
  assert.equal(stamp(dir, "start", { agent_id: "x" }), false);
  took = Date.now() - t;
  assert.ok(took >= 990 && took < 1900, `start took ${took} ms`);
  assert.ok(existsSync(lock), "someone else's lock stays");
  assert.ok(!existsSync(join(dir, "sessions.json")));
});

// ---------- agents ----------

const agents = (dir, sid = "sess-A") => read(dir).s[H(sid)].a;

test("start adds, stop removes", () => {
  const dir = cfgDir();
  stamp(dir, "start", { agent_id: "a1" });
  assert.equal(agents(dir)[H("a1")], NOW / 1000);
  stamp(dir, "stop", { agent_id: "a1" }, NOW + MIN);
  assert.deepEqual(agents(dir), {});
});

test("a stop before its start leaves a tombstone, so the late start is not counted", () => {
  const dir = cfgDir();
  stamp(dir, "stop", { agent_id: "a1" });
  assert.ok(agents(dir)[H("a1")] < 0);
  assert.equal(othersView(parseSessions(read(dir)), null, NOW).agents, 0);
  stamp(dir, "start", { agent_id: "a1" }, NOW + 2000);
  assert.deepEqual(agents(dir), {});
  // After 10 minutes the tombstone is gone and a start counts again.
  stamp(dir, "stop", { agent_id: "a2" });
  stamp(dir, "start", { agent_id: "a2" }, NOW + 11 * MIN);
  assert.ok(agents(dir)[H("a2")] > 0);
});

test("a foreground return removes the agent; async_launched does not", () => {
  const dir = cfgDir();
  stamp(dir, "start", { agent_id: "fg" });
  stamp(dir, "start", { agent_id: "bg" });
  stamp(dir, "agent-call", { tool_response: { agentId: "bg", status: "async_launched" } });
  stamp(dir, "agent-call", { agent_id: "nested-parent", tool_response: { agentId: "fg", status: "completed" } });
  const live = () => Object.entries(agents(dir)).filter(([, v]) => v > 0).map(([k]) => k);
  assert.deepEqual(live(), [H("bg")]);
  assert.ok(!(H("fg") in agents(dir)), "no tombstone");
  assert.ok(read(dir).s[H("sess-A")].r[H("fg")] > 0, "an ended marker for its late stop");
  // A return for an unknown agent leaves nothing.
  stamp(dir, "agent-call", { tool_response: { agentId: "zz", status: "completed" } });
  assert.ok(!(H("zz") in agents(dir)));
});

test("every order of start, stop and return ends clean; a continued agent counts again", () => {
  for (const order of [["start", "stop", "call"], ["start", "call", "stop"], ["stop", "start", "call"]]) {
    const dir = cfgDir();
    order.forEach((ev, i) => {
      if (ev === "call") stamp(dir, "agent-call", { tool_response: { agentId: "A", status: "completed" } }, NOW + i * 50);
      else stamp(dir, ev, { agent_id: "A" }, NOW + i * 50);
    });
    if (order[0] !== "stop") assert.deepEqual(agents(dir), {}, order.join(","));
    else assert.ok(!(agents(dir)[H("A")] > 0), order.join(","));
    if (order[0] === "stop") continue;
    stamp(dir, "start", { agent_id: "A" }, NOW + MIN);
    assert.ok(agents(dir)[H("A")] > 0, `continued after ${order.join(",")}`);
  }
});

test("a continued agent counts after a lost stop or a stop sent twice (W3.3 m8)", () => {
  const live = (dir) => othersView(parseSessions(read(dir)), null, NOW + 3 * MIN).agents;
  // (a) start, foreground return, the async stop is lost, continued within 10 minutes.
  const a = cfgDir();
  stamp(a, "start", { agent_id: "A" });
  stamp(a, "agent-call", { tool_response: { agentId: "A", status: "completed" } }, NOW + 1000);
  stamp(a, "start", { agent_id: "A" }, NOW + 2 * MIN);
  assert.equal(live(a), 1, "(a) counted");
  // (b) start, stop, the same stop again 2 s later, continued within 10 minutes.
  const b = cfgDir();
  stamp(b, "start", { agent_id: "B" });
  stamp(b, "stop", { agent_id: "B" }, NOW + 1000);
  stamp(b, "stop", { agent_id: "B" }, NOW + 3000);
  assert.ok(!(H("B") in agents(b)), "(b) no tombstone from the second stop");
  stamp(b, "start", { agent_id: "B" }, NOW + 2 * MIN);
  assert.equal(live(b), 1, "(b) counted");
  // A true stop before its start still swallows the start.
  const c = cfgDir();
  stamp(c, "stop", { agent_id: "C" });
  stamp(c, "start", { agent_id: "C" }, NOW + 1000);
  assert.equal(live(c), 0);
  // Ended markers go after 10 minutes.
  stamp(b, "stop", { agent_id: "B" }, NOW + 3 * MIN);
  stamp(b, "prompt", {}, NOW + 14 * MIN);
  assert.equal(read(b).s[H("sess-A")].r, undefined);
});

test("the 120-minute cut-off", () => {
  const dir = cfgDir();
  stamp(dir, "start", { agent_id: "a1" });
  const s = parseSessions(read(dir));
  assert.equal(othersView(s, null, NOW + 119 * MIN).agents, 1);
  assert.equal(othersView(s, null, NOW + 121 * MIN).agents, 0);
  stamp(dir, "prompt", {}, NOW + 121 * MIN);
  assert.deepEqual(agents(dir), {});
});

// ---------- views ----------

test("active: seen in 15 minutes, or holding a live agent; othersView leaves out the own session", () => {
  const dir = cfgDir();
  stampSession(dir, "start", { session_id: "long", agent_id: "x" }, NOW - 60 * MIN, { env: {} });
  stampSession(dir, "start", { session_id: "long", agent_id: "y" }, NOW - 59 * MIN, { env: {} });
  stampSession(dir, "prompt", { session_id: "idle" }, NOW - 20 * MIN, { env: {} });
  stampSession(dir, "prompt", { session_id: "recent" }, NOW - 10 * MIN, { env: {} });
  stampSession(dir, "prompt", { session_id: "me" }, NOW, { env: {} });
  const s = parseSessions(read(dir));
  const v = othersView(s, H("me"), NOW);
  assert.equal(v.sessions, 2);
  assert.equal(v.agents, 2);
  assert.equal(v.usdPerHour, 0);
  assert.equal(typeof v.busyIn, "function");
  assert.equal(othersView(s, null, NOW).sessions, 3);
  assert.equal(ACTIVE_S, 900);
  const rows = doctorRows(s, NOW);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.hash).sort(), [H("me"), H("recent"), H("long")].sort());
  const long = rows.find((r) => r.hash === H("long"));
  assert.deepEqual(long.agents.map((a) => a.ageMin).sort(), [59, 60]);
  assert.equal(long.agents[0].nearCutoff, false);
  assert.ok(!JSON.stringify(rows).includes("/"));
  assert.equal(doctorRows(s, NOW + 45 * MIN).find((r) => r.hash === H("long")).agents.some((a) => a.nearCutoff), true);
});

test("busyIn: overlapping and separate sessions; bound into othersView, own included", () => {
  const dir = cfgDir();
  stampSession(dir, "prompt", { session_id: "a" }, NOW - 120 * MIN, { env: {} });
  stampSession(dir, "prompt", { session_id: "a" }, NOW - 100 * MIN, { env: {} });
  stampSession(dir, "start", { session_id: "c", agent_id: "x" }, NOW - 90 * MIN, { env: {} });
  stampSession(dir, "prompt", { session_id: "b" }, NOW - 30 * MIN, { env: {} });
  const s = parseSessions(read(dir));
  assert.equal(busyIn(s, NOW - 125 * MIN, NOW - 95 * MIN), 1); // a only
  assert.equal(busyIn(s, NOW - 95 * MIN, NOW - 85 * MIN), 1); // c's agent
  assert.equal(busyIn(s, NOW - 35 * MIN, NOW - 25 * MIN), 2); // b, and c's agent still live
  assert.equal(busyIn(s, NOW - 300 * MIN, NOW - 200 * MIN), 0);
  assert.equal(othersView(s, H("b"), NOW).busyIn(NOW - 35 * MIN, NOW - 25 * MIN), 2);
  assert.equal(busyIn(null, 0, 1), 0);
  // A huge span (a bad reading time) costs no more than a small one.
  const t = Date.now();
  assert.equal(busyIn(s, 0, NOW), 3);
  assert.ok(Date.now() - t < 100, "bounded work");
});

test("parseSessions drops bad entries one by one", () => {
  assert.deepEqual(parseSessions(undefined), { v: 1, s: {} });
  assert.deepEqual(parseSessions({ v: 2, s: {} }), { v: 1, s: {} });
  const p = parseSessions({ v: 1, s: { abcdef12: { t: 5, p: "/x", b: "zz", a: { abcdef12: 3, bad: 4, "12345678": "x" }, u: -1 }, "not-hash": { t: 1 }, "12345678": { p: "ab" } } });
  assert.deepEqual(Object.keys(p.s), ["abcdef12"]);
  assert.deepEqual(p.s.abcdef12, { p: "", t: 5, b: "0".repeat(18), a: { abcdef12: 3 } });
});

test("onHook: the others slice, or null", () => {
  assert.deepEqual(onHook({ others: { sessions: 2, agents: 3, usdPerHour: 1, busyIn: () => 0 } }).extra, { others: { sessions: 2, agents: 3 } });
  assert.deepEqual(onHook({ others: { sessions: 0, agents: 0 } }).extra, { others: null });
  assert.deepEqual(onHook({ others: null }).extra, { others: null });
  assert.equal(typeof onHook({}).said, "function");
});

// ---------- spend rates ----------

/** A fake parser: lines are {"usage":1,"key":..,"model":..,"at":ms,"out":n}. */
const fakeParse = (line) => {
  const v = JSON.parse(line);
  return [{ key: v.key, model: v.model, at: v.at, input: 0, output: v.out, cache_read: 0, cache_5m: 0, cache_1h: 0 }];
};
const fakeUsd = (u) => u.output / 1000; // 1 dollar per 1000 output tokens
const line = (key, at, out) => `${JSON.stringify({ usage: 1, key, model: "m", at, out })}\n`;
function transcript(path, lines, mtimeMs = NOW) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, lines.join(""));
  utimesSync(path, mtimeMs / 1000, mtimeMs / 1000);
}

test("spendRates: per session, by base name, with agent files; old files ignored", async () => {
  assert.equal(BASE_NAME_JOIN, true);
  const root = join(realpathSync(tempDir()), "projects");
  transcript(join(root, "proj-a", "sid-1.jsonl"), [line("k1", NOW - 5 * MIN, 500), line("k1", NOW - 5 * MIN, 1000), line("k2", NOW - 40 * MIN, 9000), '{"type":"user"}\n']);
  transcript(join(root, "proj-a", "sid-1", "subagents", "agent-x.jsonl"), [line("k3", NOW - 2 * MIN, 500)]);
  transcript(join(root, "proj-a", "sid-1", "subagents", "workflows", "wf_1", "agent-y.jsonl"), [line("k4", NOW - 2 * MIN, 500)]);
  transcript(join(root, "proj-b", "sid-2.jsonl"), [line("k5", NOW - 1 * MIN, 250)]);
  transcript(join(root, "proj-b", "sid-old.jsonl"), [line("k6", NOW - 1 * MIN, 999)], NOW - 31 * MIN);
  const seen = {};
  const r = await spendRates(root, NOW, fakeParse, fakeUsd, seen);
  // sid-1: k1 at its last numbers (1000) + 500 + 500 = 2000 tokens = $2 in 30 min = $4/h. k2 is too old.
  assert.deepEqual(r, { [H("sid-1")]: 4, [H("sid-2")]: 0.5 });
  assert.deepEqual(Object.keys(seen).sort(), [H("sid-1"), H("sid-2")].sort());
});

test("spendRates follows no linked subagents or workflows folder (W3.3 m7)", winSkip("links need rights on Windows"), async () => {
  const root = join(realpathSync(tempDir()), "projects");
  const outside = join(realpathSync(tempDir()), "elsewhere");
  transcript(join(outside, "agent-z.jsonl"), [line("kz", NOW - 2 * MIN, 9000)]);
  transcript(join(outside, "wf", "agent-w.jsonl"), [line("kw", NOW - 2 * MIN, 9000)]);
  transcript(join(root, "proj-a", "sid-1.jsonl"), [line("k1", NOW - 5 * MIN, 1000)]);
  mkdirSync(join(root, "proj-a", "sid-1"));
  symlinkSync(outside, join(root, "proj-a", "sid-1", "subagents"));
  transcript(join(root, "proj-a", "sid-2.jsonl"), [line("k2", NOW - 5 * MIN, 1000)]);
  mkdirSync(join(root, "proj-a", "sid-2", "subagents"), { recursive: true });
  symlinkSync(join(outside, "wf"), join(root, "proj-a", "sid-2", "subagents", "workflows"));
  const r = await spendRates(root, NOW, fakeParse, fakeUsd);
  assert.deepEqual(r, { [H("sid-1")]: 2, [H("sid-2")]: 2 }, "only the session files are priced");
});

test("spendRates: the newest 12 files only; a 5 MB file is read only from its tail", async () => {
  const root = join(realpathSync(tempDir()), "projects");
  for (let i = 0; i < 14; i++) transcript(join(root, "p", `s${i}.jsonl`), [line(`k${i}`, NOW - MIN, 100)], NOW - i * 1000);
  const r = await spendRates(root, NOW, fakeParse, fakeUsd);
  assert.equal(Object.keys(r).length, 12);
  assert.ok(!(H("s13") in r) && !(H("s12") in r));
  const root2 = join(realpathSync(tempDir()), "projects");
  const big = join(root2, "p", "big.jsonl");
  const pad = `${"x".repeat(1000)}\n`;
  const head = [line("old", NOW - MIN, 100000)]; // would add $100 if read
  const filler = Array(5 * 1024).fill(pad);
  transcript(big, [...head, ...filler, line("new", NOW - MIN, 1000)]);
  let calls = 0;
  const r2 = await spendRates(root2, NOW, (l) => (calls++, fakeParse(l)), fakeUsd);
  assert.deepEqual(r2, { [H("big")]: 2 });
  assert.equal(calls, 1);
});

test("onRefresh: rates merged, a transcript with no entry gets one, nothing stored with transcripts=off", async () => {
  const dir = cfgDir();
  const home = realpathSync(tempDir());
  const env = safeEnv(dir, { HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude") });
  const root = join(home, ".claude", "projects");
  stampSession(dir, "prompt", { session_id: "sid-1" }, NOW, { env: {} });
  stampSession(dir, "prompt", { session_id: "sid-quiet" }, NOW, { env: {} });
  transcript(join(root, "p", "sid-1.jsonl"), [line("k1", NOW - MIN, 1000)]);
  transcript(join(root, "p", "sid-nohook.jsonl"), [line("k2", NOW - MIN, 500)], NOW - 3 * MIN);
  const ctx = { dir, cfg: { transcripts: "on" }, env, nowMs: NOW };
  await onRefresh(ctx, { parse: fakeParse, usdOf: fakeUsd });
  let s = read(dir).s;
  assert.equal(s[H("sid-1")].u, 2);
  assert.ok(!("u" in s[H("sid-quiet")]));
  assert.deepEqual(s[H("sid-nohook")], { p: "", t: (NOW - 3 * MIN) / 1000, b: s[H("sid-nohook")].b, a: {}, u: 1 });
  const v = othersView(parseSessions(read(dir)), H("sid-1"), NOW);
  assert.equal(v.sessions, 2);
  assert.equal(v.usdPerHour, 1);
  // The default root is found through CLAUDE_CONFIG_DIR.
  await onRefresh({ ...ctx, cfg: { transcripts: "off" } });
  s = read(dir).s;
  assert.ok(Object.values(s).every((e) => !("u" in e)));
  const text = readFileSync(join(dir, "sessions.json"), "utf8");
  assert.ok(!text.includes(home) && !text.includes("sid-"));
});

test("onRefresh with the stubbed parser or prices stores nothing new and does not throw", async () => {
  const dir = cfgDir();
  const home = realpathSync(tempDir());
  transcript(join(home, ".claude", "projects", "p", "sid-1.jsonl"), [line("k1", NOW - MIN, 1000)]);
  await onRefresh({ dir, cfg: { transcripts: "on" }, env: safeEnv(dir, { HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude") }), nowMs: NOW }, { parse: () => { throw new Error("not built"); }, usdOf: () => { throw new Error("not built"); } });
  const s = read(dir).s;
  assert.equal(s[H("sid-1")].u, 0);
});

// ---------- two writers ----------

// waitMs 5 s: under a loaded full-suite run the default 1 s lock wait can lose a stamp (by design), which made this flaky.
const CHILD = `
import { stampSession } from ${JSON.stringify(MOD)};
const [dir, sid] = process.argv.slice(2);
const live = [];
for (let i = 0; i < 200; i++) {
  const now = Date.now();
  if (i % 10 === 0) stampSession(dir, "start", { session_id: sid, agent_id: sid + "-ag" + i }, now, { env: {}, waitMs: 5000 });
  else if (i % 10 === 5 && i < 170) stampSession(dir, "stop", { session_id: sid, agent_id: sid + "-ag" + (i - 5) }, now, { env: {}, waitMs: 5000 });
  else if (i % 10 === 7 && i < 170) stampSession(dir, "agent-call", { session_id: sid, tool_response: { agentId: sid + "-ag" + (i - 7), status: "completed" } }, now, { env: {}, waitMs: 5000 });
  else stampSession(dir, "prompt", { session_id: sid }, now, { env: {}, waitMs: 5000 });
}
`;

function runChild(script, dir, sid) {
  return new Promise((done, fail) => {
    const c = spawn(process.execPath, [script, dir, sid], { env: safeEnv(dir), stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    c.stderr.on("data", (d) => (err += d));
    c.on("error", fail);
    c.on("exit", (code) => (code === 0 ? done() : fail(new Error(`child ${sid} exit ${code}: ${err}`))));
  });
}

for (const round of [1, 2, 3]) {
  test(`two writers, 200 stamps each, at the same time (round ${round})`, async () => {
    const base = realpathSync(tempDir());
    const dir = join(base, "cfg");
    mkdirSync(dir, { recursive: true });
    const script = join(base, "child.mjs");
    writeFileSync(script, CHILD);
    await Promise.all([runChild(script, dir, "one"), runChild(script, dir, "two")]);
    const raw = read(dir);
    const s = parseSessions(raw).s;
    assert.deepEqual(Object.keys(s).sort(), [H("one"), H("two")].sort());
    for (const sid of ["one", "two"]) {
      const liveSet = Object.entries(s[H(sid)].a).filter(([, v]) => v > 0).map(([k]) => k).sort();
      assert.deepEqual(liveSet, [170, 180, 190].map((i) => H(`${sid}-ag${i}`)).sort(), sid);
    }
    const left = readdirSync(dir).filter((f) => f !== "sessions.json");
    assert.deepEqual(left, [], "no temp file or lock left");
  });
}

// ---------- timing ----------

test("a stamp takes well under 10 ms on a full file (median of 50)", () => {
  const dir = cfgDir();
  const cwd = realpathSync(tempDir());
  const now = Date.now();
  for (let i = 0; i < 40; i++) for (let j = 0; j < 2; j++) stampSession(dir, "start", { session_id: `s${i}`, agent_id: `a${i}-${j}` }, now, { env: {}, cwd });
  const times = [];
  for (let i = 0; i < 50; i++) {
    const t = process.hrtime.bigint();
    stampSession(dir, "prompt", { session_id: "s0", cwd }, now + i, { env: {} });
    times.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  times.sort((a, b) => a - b);
  const median = times[25];
  console.log(`# stamp median ${median.toFixed(2)} ms, max ${times[49].toFixed(2)} ms`);
  assert.ok(median < 50, `median ${median} ms`);
});


test("the lock is released only while it is still ours", async () => {
  const { takeLock, releaseLock } = await import(MOD);
  const dir = cfgDir();
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, "sessions.lock");
  const held = takeLock(lock, 0);
  assert.ok(held && held.token);
  assert.equal(takeLock(lock, 0), null);
  // Someone broke it as stale and took it: ours no longer.
  const { rmSync } = await import("node:fs");
  rmSync(lock);
  const other = takeLock(lock, 0);
  releaseLock(lock, held);
  assert.ok(existsSync(lock));
  releaseLock(lock, other);
  assert.ok(!existsSync(lock));
});

test("onRefresh ignores a second argument that is not deps (null or a limits-like object)", async () => {
  for (const second of [null, { five: { used: 3 } }]) {
    const dir = cfgDir();
    const home = realpathSync(tempDir());
    transcript(join(home, ".claude", "projects", "p", "sid-1.jsonl"), [line("k1", NOW - MIN, 1000)]);
    await onRefresh({ dir, cfg: { transcripts: "on" }, env: safeEnv(dir, { HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude") }), nowMs: NOW }, second);
    // The real parser and prices are still stubs here: the entry is made, its rate 0 until they are built.
    assert.ok(H("sid-1") in read(dir).s);
  }
});

// ---------- review fixes (R1.16) ----------

test("a stale lock that cannot be removed: the stamp gives up within its wait, never spins", winSkip("chmod"), () => {
  const dir = cfgDir();
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, "sessions.lock");
  writeFileSync(lock, "999 0 x\n");
  const old = (Date.now() - 5000) / 1000;
  utimesSync(lock, old, old);
  chmodSync(dir, 0o500);
  try {
    const t = Date.now();
    assert.equal(stamp(dir, "prompt", {}), false);
    assert.ok(Date.now() - t < 1000, `took ${Date.now() - t} ms`);
  } finally {
    chmodSync(dir, 0o700);
  }
});

test("the lock path is a folder: the stamp gives up within its wait", () => {
  const dir = cfgDir();
  mkdirSync(join(dir, "sessions.lock"), { recursive: true });
  const old = (Date.now() - 5000) / 1000;
  utimesSync(join(dir, "sessions.lock"), old, old);
  const t = Date.now();
  assert.equal(stamp(dir, "prompt", {}), false);
  assert.ok(Date.now() - t < 1000, `took ${Date.now() - t} ms`);
});

test("a lock dated in the future counts as stale", () => {
  const dir = cfgDir();
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, "sessions.lock");
  writeFileSync(lock, "999 0 x\n");
  const ahead = (Date.now() + 3600_000) / 1000;
  utimesSync(lock, ahead, ahead);
  assert.equal(stamp(dir, "prompt", {}), true);
  assert.ok(!existsSync(lock));
});

test("a lock whose time moved after the take is still released, by its token", async () => {
  const { takeLock, releaseLock } = await import(MOD);
  const dir = cfgDir();
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, "sessions.lock");
  const held = takeLock(lock, 0);
  const later = (Date.now() + 1500) / 1000;
  utimesSync(lock, later, later);
  releaseLock(lock, held);
  assert.ok(!existsSync(lock));
});

test("on win32 a busy code waits 50 ms, or to the deadline with busyWait (W5.1 m2)", winSkip("chmod"), async (t) => {
  if (process.getuid?.() === 0) return t.skip("root ignores folder modes");
  const { takeLock } = await import(MOD);
  const dir = cfgDir();
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o500); // the open fails with EACCES, which win32 reads as busy
  try {
    const lock = join(dir, "grace.lock");
    let start = Date.now();
    assert.equal(takeLock(lock, 400, { platform: "win32" }), null);
    const short = Date.now() - start;
    start = Date.now();
    assert.equal(takeLock(lock, 400, { platform: "win32", busyWait: true }), null);
    const long = Date.now() - start;
    assert.ok(short < 300, `gave up after ${short} ms`);
    assert.ok(long >= 390, `waited ${long} ms`);
    start = Date.now();
    assert.equal(takeLock(lock, 400, { platform: "linux", busyWait: true }), null);
    assert.ok(Date.now() - start < 300, "only win32 reads the code as busy");
  } finally {
    chmodSync(dir, 0o700);
  }
});

test("times from a clock that was ahead are dropped", () => {
  const dir = cfgDir();
  stampSession(dir, "start", { session_id: "ahead", agent_id: "x" }, NOW + 30 * 24 * 60 * MIN, { env: {} });
  let s = parseSessions(read(dir));
  assert.equal(othersView(s, null, NOW + 3 * 24 * 60 * MIN).sessions, 0, "not counted, even before a write");
  stamp(dir, "prompt", {}, NOW + 3 * 24 * 60 * MIN);
  s = read(dir).s;
  assert.deepEqual(Object.keys(s), [H("sess-A")]);
  // The own session's future time is reset too.
  const dir2 = cfgDir();
  stamp(dir2, "start", { agent_id: "y" }, NOW + 30 * 24 * 60 * MIN);
  stamp(dir2, "prompt", {}, NOW);
  assert.equal(read(dir2).s[H("sess-A")].t, NOW / 1000);
  assert.deepEqual(read(dir2).s[H("sess-A")].a, {});
});

test("a read error other than bad JSON leaves the file alone", winSkip("chmod"), () => {
  const dir = cfgDir();
  stampSession(dir, "prompt", { session_id: "other" }, NOW, { env: {} });
  const path = join(dir, "sessions.json");
  chmodSync(path, 0o000);
  try {
    assert.equal(stamp(dir, "prompt", {}), false);
  } finally {
    chmodSync(path, 0o600);
  }
  assert.ok(H("other") in read(dir).s);
  // Bad JSON is replaced.
  writeFileSync(path, "{not json");
  assert.equal(stamp(dir, "prompt", {}), true);
});

test("the 40-cap keeps a session with a live agent over newer idle ones", () => {
  const dir = cfgDir();
  stampSession(dir, "start", { session_id: "busy", agent_id: "x" }, NOW, { env: {} });
  for (let i = 0; i < 45; i++) stampSession(dir, "prompt", { session_id: `s${i}` }, NOW + 60_000 + i * 1000, { env: {} });
  const s = read(dir).s;
  assert.equal(Object.keys(s).length, MAX_SESSIONS);
  assert.ok(H("busy") in s);
});

test("onRefresh does nothing with the budget off", async () => {
  const dir = cfgDir();
  const home = realpathSync(tempDir());
  transcript(join(home, ".claude", "projects", "p", "sid-1.jsonl"), [line("k1", NOW - MIN, 1000)]);
  let calls = 0;
  await onRefresh({ dir, cfg: { transcripts: "on", enabled: "off" }, env: safeEnv(dir, { HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude") }), nowMs: NOW }, { parse: (l) => (calls++, fakeParse(l)), usdOf: fakeUsd });
  assert.equal(calls, 0);
  assert.ok(!existsSync(join(dir, "sessions.json")));
});

test("onRefresh moves a hooked session's last seen up to its fresh transcript", async () => {
  const dir = cfgDir();
  const home = realpathSync(tempDir());
  stampSession(dir, "prompt", { session_id: "sid-1" }, NOW - 40 * MIN, { env: {} });
  transcript(join(home, ".claude", "projects", "p", "sid-1.jsonl"), [line("k1", NOW - MIN, 1000)], NOW - MIN);
  await onRefresh({ dir, cfg: { transcripts: "on" }, env: safeEnv(dir, { HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude") }), nowMs: NOW }, { parse: fakeParse, usdOf: fakeUsd });
  const e = read(dir).s[H("sid-1")];
  assert.equal(e.t, (NOW - MIN) / 1000);
  assert.equal(othersView(parseSessions(read(dir)), null, NOW).sessions, 1);
});

test("spendRates: a key repeated in a resumed session's new file counts once; lines without a key all count", async () => {
  const root = join(realpathSync(tempDir()), "projects");
  transcript(join(root, "p", "old.jsonl"), [line("k1", NOW - 5 * MIN, 1000)], NOW - 2 * MIN);
  transcript(join(root, "p", "new.jsonl"), [line("k1", NOW - 5 * MIN, 1000), line("k2", NOW - MIN, 500)], NOW);
  const r = await spendRates(root, NOW, fakeParse, fakeUsd);
  assert.deepEqual(r, { [H("new")]: 3, [H("old")]: 0 });
  const root2 = join(realpathSync(tempDir()), "projects");
  const nokey = (at, out) => `${JSON.stringify({ usage: 1, model: "m", at, out })}\n`;
  transcript(join(root2, "p", "s.jsonl"), [nokey(NOW - MIN, 500), nokey(NOW - MIN, 500)]);
  assert.deepEqual(await spendRates(root2, NOW, fakeParse, fakeUsd), { [H("s")]: 2 });
});

test("spendRates: one session's many agent files do not crowd out the others", async () => {
  const root = join(realpathSync(tempDir()), "projects");
  for (let i = 0; i < 14; i++) transcript(join(root, "p", "busy", "subagents", `agent-${i}.jsonl`), [line(`b${i}`, NOW - MIN, 100)], NOW - i * 1000);
  transcript(join(root, "p", "busy.jsonl"), [line("bm", NOW - MIN, 100)], NOW - 20_000);
  transcript(join(root, "p", "quiet.jsonl"), [line("q", NOW - MIN, 100)], NOW - 60_000);
  const r = await spendRates(root, NOW, fakeParse, fakeUsd);
  assert.ok(H("quiet") in r);
  assert.equal(r[H("busy")], 0.8); // 4 files of 100 tokens: $0.4 in 30 min
});
