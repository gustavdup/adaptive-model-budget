// The transcript scan: lines, files and shares, and how refresh runs the scan.
// Moved from history.test.mjs; the line and file tests rewritten for the 1.4.0 fixes (item 11).
import { test } from "node:test";
import assert from "node:assert/strict";
import { safeEnv, tempDir } from "./safe-env.mjs";
import { mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BLOCKS, WEEK_MS, blockIndex, sharesFromEvents } from "../skills/agent-budget/scripts/history.mjs";
import { MAX_LINE_CHARS, MEMORY_KEYS, eventFromLine, mergeUsage, scanTranscripts, transcriptFiles, usageFromLine, usageMemory } from "../skills/agent-budget/scripts/transcripts.mjs";
import { usdOf } from "../skills/agent-budget/scripts/prices.mjs";
import { loadHistory, refresh, writeAtomic } from "../skills/agent-budget/scripts/budget.mjs";

// Everything here runs in UTC, so blocks are the same on every machine.
process.env.TZ = "UTC";
const UTC = () => 0;
const H = 3_600_000;
const D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
// Thursday 2026-11-19 04:00 UTC: a weekly reset, like the real one.
const RESET = Date.parse("2026-11-19T04:00:00Z");
const NEXT = RESET + WEEK_MS;
const MON14 = Date.parse("2026-11-23T14:00:00Z");

/** A week where use falls only on weekdays 08:00 to 20:00: `perBlock` points in each of those blocks. */
function workWeek(perBlock = 2) {
  const v = new Array(BLOCKS).fill(0);
  for (let day = 1; day <= 5; day++) for (const b of [2, 3, 4]) v[day * 6 + b] = perBlock;
  return { v, c: new Array(BLOCKS).fill(1) };
}

const tmp = () => tempDir("mb-tr-");
const fakeFetch = (used, at) => async () => ({ ok: true, file: { version: 1, fetched_at: iso(at), fable_fetched_at: iso(at), five_hour: { used: 5, resets_at: iso(at + 2 * H) }, seven_day: { used, resets_at: iso(NEXT) }, fable: null, last_error: null } });

// ---------- transcripts ----------

/** A hand-made assistant line (never copied from a real transcript). */
const asst = ({ id = "msg_1", req = "req_1", at = MON14, model = "claude-opus-5-5", usage = { input_tokens: 100, output_tokens: 10 }, extra = {} } = {}) =>
  JSON.stringify({ type: "assistant", timestamp: iso(at), ...(req ? { requestId: req } : {}), message: { id, model, role: "assistant", content: [{ type: "text", text: "secret words" }], usage }, ...extra });

test("a transcript line gives only a time and a weight in dollars, counted once per reply", () => {
  const seen = new Set();
  const line = asst({ usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000 } });
  const w = usdOf({ model: "claude-opus-5-5", input: 100, output: 10, cache_read: 1000 });
  assert.deepEqual(eventFromLine(line, 0, seen), { at: MON14, weight: w });
  assert.equal(eventFromLine(line, 0, seen), null);
  assert.equal(eventFromLine('{"type":"user","message":{"content":"hi"}}', 0, seen), null);
  assert.equal(eventFromLine('not json "usage" "type":"assistant"', 0, seen), null);
  assert.equal(eventFromLine(line.replace("msg_1", "msg_2"), MON14 + 1, seen), null); // too old
});

test("usageFromLine returns only key, model, time and the five token fields", () => {
  const u = usageFromLine(asst({ usage: { input_tokens: 5, output_tokens: 7, cache_read_input_tokens: 11, cache_creation_input_tokens: 30, cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 15 } } }));
  // 30 written, 10 + 15 split: the 5 left over count as 5-minute writes.
  assert.deepEqual(u, [{ key: "msg_1/req_1", model: "claude-opus-5-5", at: MON14, input: 5, output: 7, cache_read: 11, cache_5m: 15, cache_1h: 15 }]);
  assert.ok(!JSON.stringify(u).includes("secret"));
  const plain = usageFromLine(asst({ usage: { cache_creation_input_tokens: 40 } }));
  assert.equal(plain[0].cache_5m, 40);
  assert.equal(plain[0].cache_1h, 0);
});

test("the key is message.id/requestId, or message.id alone; no id means no key", () => {
  assert.equal(usageFromLine(asst())[0].key, "msg_1/req_1");
  assert.equal(usageFromLine(asst({ req: null }))[0].key, "msg_1");
  assert.equal(usageFromLine(asst({ id: null }))[0].key, null);
  assert.equal(usageFromLine(asst({ id: "bad id with spaces" }))[0].key, null, "ids are pattern-checked");
  // Both forms deduplicate: a repeat of either is not counted twice.
  for (const req of ["req_1", null]) {
    const mem = usageMemory();
    const line = asst({ req });
    assert.equal(mergeUsage(null, usageFromLine(line), mem).length, 1);
    assert.equal(mergeUsage(null, usageFromLine(line), mem).length, 0);
  }
  // With no key a line is always counted.
  const mem = usageMemory();
  const nokey = usageFromLine(asst({ id: null }));
  assert.equal(mergeUsage(null, nokey, mem).length, 1);
  assert.equal(mergeUsage(null, nokey, mem).length, 1);
});

test("a growing repeat is counted once, at its final numbers", () => {
  const mem = usageMemory();
  const total = {};
  const grow = [1, 40, 300].map((out) => asst({ usage: { input_tokens: 100, output_tokens: out, cache_read_input_tokens: 5000 } }));
  const other = asst({ id: "msg_9", usage: { input_tokens: 1, output_tokens: 1 } });
  for (const l of [grow[0], other, grow[1], grow[2], grow[1]]) mergeUsage(total, usageFromLine(l), mem);
  assert.deepEqual(total["claude-opus-5-5"], { input: 101, output: 301, cache_read: 5000, cache_5m: 0, cache_1h: 0 });
});

test("the same id in two files is counted once; a growing repeat beyond 64 keys back is skipped", () => {
  const seen = new Set();
  const total = {};
  const line = asst({ usage: { input_tokens: 10, output_tokens: 10 } });
  mergeUsage(total, usageFromLine(line), usageMemory(seen));
  mergeUsage(total, usageFromLine(line.replace('"output_tokens":10', '"output_tokens":50')), usageMemory(seen)); // a resumed session
  assert.equal(total["claude-opus-5-5"].output, 10);
  const mem = usageMemory(new Set());
  const t2 = {};
  mergeUsage(t2, usageFromLine(asst({ id: "first", usage: { output_tokens: 1 } })), mem);
  for (let i = 0; i < MEMORY_KEYS; i++) mergeUsage(t2, usageFromLine(asst({ id: `m${i}`, usage: { output_tokens: 1 } })), mem);
  assert.equal(mem.recent.size, MEMORY_KEYS);
  mergeUsage(t2, usageFromLine(asst({ id: "first", usage: { output_tokens: 100 } })), mem);
  assert.equal(t2["claude-opus-5-5"].output, 1 + MEMORY_KEYS, "counted at its first numbers, as before");
});

test("iterations are the source of truth, each at its own model", () => {
  const usage = {
    input_tokens: 999,
    output_tokens: 999,
    iterations: [
      { type: "message", input_tokens: 100, output_tokens: 20 },
      { type: "advisor_message", model: "claude-fable-5-2", input_tokens: 50, output_tokens: 5 },
      { type: "message", input_tokens: 0, output_tokens: 0 },
    ],
  };
  const u = usageFromLine(asst({ usage }));
  assert.deepEqual(u.map((e) => [e.model, e.input, e.output]), [["claude-opus-5-5", 100, 20], ["claude-fable-5-2", 50, 5]]);
  const total = {};
  mergeUsage(total, u, usageMemory());
  assert.deepEqual(Object.keys(total).sort(), ["claude-fable-5-2", "claude-opus-5-5"]);
  // An empty list falls back to the top-level usage.
  assert.equal(usageFromLine(asst({ usage: { input_tokens: 3, iterations: [] } }))[0].input, 3);
  const w = eventFromLine(asst({ usage }), 0, usageMemory()).weight;
  const want = usdOf({ model: "claude-opus-5-5", input: 100, output: 20 }) + usdOf({ model: "claude-fable-5-2", input: 50, output: 5 });
  assert.ok(Math.abs(w - want) < 1e-12);
});

test("weights follow the model's price", () => {
  const o = eventFromLine(asst({ model: "claude-opus-5-5", usage: { output_tokens: 1000 } }), 0, usageMemory()).weight;
  const h = eventFromLine(asst({ model: "claude-haiku-5-5", usage: { output_tokens: 1000 } }), 0, usageMemory()).weight;
  assert.ok(Math.abs(o / h - 40) < 1e-9);
});

test("synthetic, zero, timeless, sidechain and non-assistant lines", () => {
  assert.equal(usageFromLine(asst({ model: "<synthetic>", usage: { input_tokens: 0, output_tokens: 0 } })), null);
  assert.equal(usageFromLine(asst({ model: "<synthetic>", usage: { input_tokens: 5 } })), null);
  assert.equal(usageFromLine(asst({ usage: { input_tokens: 0, output_tokens: 0 } })), null);
  assert.equal(usageFromLine(JSON.stringify({ type: "user", message: { usage: { input_tokens: 5 } } })), null);
  assert.equal(usageFromLine(asst({ model: null })), null, "no model: nothing to price");
  assert.ok(usageFromLine(asst({ extra: { isSidechain: true } })), "subagent lines are kept");
  const noTime = JSON.parse(asst());
  delete noTime.timestamp;
  assert.equal(usageFromLine(JSON.stringify(noTime))[0].at, null, "no time: at is null");
  assert.equal(eventFromLine(JSON.stringify(noTime), 0, usageMemory()), null, "and the scan skips it");
  assert.equal(usageFromLine(null), null);
  assert.deepEqual(mergeUsage({}, null, usageMemory()), []);
});

test("16 KB of garbage lines are harmless", async () => {
  const root = tempDir("mb-tr-");
  const now = Date.now();
  mkdirSync(join(root, "p"), { recursive: true });
  const junk = [];
  let size = 0;
  for (let i = 0; size < 16 * 1024; i++) {
    const l = [`{"type":"assistant","usage":${i}`, '"type":"assistant" "usage"', "\u0000\u0001￿", "{".repeat(200), '{"type":"assistant","message":{"usage":"x"}}', '{"type":"assistant","message":{"usage":{"input_tokens":-5,"output_tokens":1e99}}}'][i % 6];
    junk.push(l);
    size += l.length + 1;
  }
  junk.push(asst({ at: now - D }));
  writeFileSync(join(root, "p", "s.jsonl"), junk.join("\n"));
  const r = await scanTranscripts({ root, nowMs: now });
  assert.equal(r.events, 1);
  for (const l of junk) assert.doesNotThrow(() => usageFromLine(l));
});

test("the scan walks only Claude Code's layout and keeps only shares", async () => {
  const root = tempDir("mb-tr-");
  const now = Date.now();
  const proj = join(root, "-Users-x-proj");
  const wf = join(proj, "sess", "subagents", "workflows", "wf_1");
  mkdirSync(wf, { recursive: true });
  mkdirSync(join(proj, "sess", "deeper", "x"), { recursive: true });
  const ev = (id, at) => asst({ id, at, usage: { input_tokens: 10, output_tokens: 2 } });
  writeFileSync(join(proj, "a.jsonl"), `${ev("a", now - D)}\n${ev("b", now - 2 * D)}\nbroken\n`);
  writeFileSync(join(proj, "sess", "subagents", "agent-1.jsonl"), `${ev("c", now - D)}\n`);
  writeFileSync(join(wf, "agent-2.jsonl"), `${ev("w", now - D)}\n`);
  writeFileSync(join(proj, "old.jsonl"), `${ev("d", now - 60 * D)}\n`);
  utimesSync(join(proj, "old.jsonl"), new Date(now - 60 * D), new Date(now - 60 * D));
  writeFileSync(join(proj, "notes.txt"), ev("e", now));
  // Outside the layout: ignored.
  writeFileSync(join(root, "top.jsonl"), `${ev("f", now - D)}\n`);
  writeFileSync(join(proj, "sess", "subagents", "other.jsonl"), `${ev("g", now - D)}\n`);
  writeFileSync(join(proj, "sess", "deeper", "x", "agent-3.jsonl"), `${ev("h", now - D)}\n`);
  writeFileSync(join(proj, "sess", "subagents", "workflows", "agent-4.jsonl"), `${ev("i", now - D)}\n`);
  const files = transcriptFiles(root, now - 35 * D).map((f) => f.slice(root.length + 1).split(/[\\/]/).join("/")).sort();
  assert.deepEqual(files, ["-Users-x-proj/a.jsonl", "-Users-x-proj/sess/subagents/agent-1.jsonl", "-Users-x-proj/sess/subagents/workflows/wf_1/agent-2.jsonl"]);
  const r = await scanTranscripts({ root, nowMs: now });
  assert.equal(r.events, 4);
  assert.equal(r.shares.length, BLOCKS);
  assert.ok(Math.abs(r.shares.reduce((s, x) => s + x, 0) - 1) < 1e-3);
  assert.deepEqual(await scanTranscripts({ root: join(root, "missing"), nowMs: now }), { shares: null, files: 0, read: 0, events: 0 });
});

test("the scan counts a reply repeated in a second file once", async () => {
  const root = tempDir("mb-tr-");
  const now = Date.now();
  mkdirSync(join(root, "p"), { recursive: true });
  const line = asst({ at: now - D, usage: { output_tokens: 100 } });
  writeFileSync(join(root, "p", "one.jsonl"), `${line}\n`);
  writeFileSync(join(root, "p", "two.jsonl"), `${line}\n${asst({ id: "msg_x", at: now - D, usage: { output_tokens: 100 } })}\n`);
  assert.equal((await scanTranscripts({ root, nowMs: now })).events, 2);
});

test("a model named like an Object.prototype key never reaches a prototype", () => {
  for (const model of ["__proto__", "constructor", "toString", "prototype", "hasOwnProperty"]) {
    assert.equal(usageFromLine(asst({ model, usage: { input_tokens: 5 } })), null, model);
    const total = {};
    mergeUsage(total, [{ key: null, model, at: 0, input: 5, output: 0, cache_read: 0, cache_5m: 0, cache_1h: 0 }], usageMemory());
    assert.deepEqual(Object.keys(total), [], model);
  }
  assert.equal({}.input, undefined);
  assert.equal(Object.prototype.input, undefined);
});

test("iterations that give nothing fall back to the top-level usage", () => {
  const u = usageFromLine(asst({ usage: { input_tokens: 7, output_tokens: 3, iterations: [{ type: "message", input_tokens: 0, output_tokens: 0 }, "junk"] } }));
  assert.deepEqual(u.map((e) => [e.model, e.input, e.output]), [["claude-opus-5-5", 7, 3]]);
});

test("a link named subagents is not followed", { skip: process.platform === "win32" }, () => {
  const root = tempDir("mb-tr-");
  const elsewhere = tempDir("mb-tr-other-");
  const now = Date.now();
  mkdirSync(join(root, "p", "sess"), { recursive: true });
  writeFileSync(join(elsewhere, "agent-1.jsonl"), `${asst({ at: now - D })}\n`);
  symlinkSync(elsewhere, join(root, "p", "sess", "subagents"));
  assert.deepEqual(transcriptFiles(root, now - 35 * D), []);
});

test("an over-long line is dropped as it is read, and the next line still counts", async () => {
  const root = tempDir("mb-tr-");
  const now = Date.now();
  mkdirSync(join(root, "p"), { recursive: true });
  const huge = `{"type":"assistant","usage":"${"x".repeat(MAX_LINE_CHARS + 10)}"}`;
  writeFileSync(join(root, "p", "a.jsonl"), `${huge}\n${asst({ at: now - D })}\n`);
  writeFileSync(join(root, "p", "b.jsonl"), "y".repeat(MAX_LINE_CHARS + 70_000)); // no newline at all
  writeFileSync(join(root, "p", "c.jsonl"), `${asst({ id: "msg_c", at: now - D })}\r\n`); // CRLF, no trailing line
  const r = await scanTranscripts({ root, nowMs: now });
  assert.equal(r.read, 3);
  assert.equal(r.events, 2);
});

test("the time limit is checked inside a file too", async () => {
  const root = tempDir("mb-tr-");
  const now = Date.now();
  mkdirSync(join(root, "p"), { recursive: true });
  const lines = [];
  for (let i = 0; i < 10_000; i++) lines.push(asst({ id: `m${i}`, at: now - D }));
  writeFileSync(join(root, "p", "big.jsonl"), `${lines.join("\n")}\n`);
  let calls = 0;
  // The first two readings (the start and the check before the file) are in time; then time is up.
  const clock = () => (++calls <= 2 ? 0 : 1e15);
  const r = await scanTranscripts({ root, nowMs: now, timeoutMs: 1000, clock });
  assert.equal(r.read, 1);
  assert.ok(r.events > 0 && r.events < 10_000, `stopped inside the file (${r.events})`);
  assert.equal((await scanTranscripts({ root, nowMs: now })).events, 10_000);
});

test("sharesFromEvents sums weights per block", () => {
  const s = sharesFromEvents([{ at: MON14, weight: 3 }, { at: MON14 + H, weight: 1 }], UTC);
  assert.equal(s[blockIndex(MON14, UTC)], 1);
  assert.equal(sharesFromEvents([]), null);
});

// ---------- refresh runs the scan ----------

test("the transcript scan runs only in the background, only when on, at most once a day", async () => {
  const dir = tmp();
  let scans = 0;
  const scanner = async () => {
    scans++;
    return { shares: workWeek(1 / 45).v };
  };
  let t = MON14;
  const go = (scan) => refresh(dir, { env: safeEnv(dir), force: true, now: () => t, fetch: fakeFetch(20, t), scan, scanner });
  await go(true);
  assert.equal(scans, 0, "off by default");
  writeAtomic(join(dir, "config.json"), { transcripts: "on" });
  await go(false);
  assert.equal(scans, 0, "not in a foreground check");
  t += H;
  await go(true);
  assert.equal(scans, 1);
  t += H;
  await go(true);
  assert.equal(scans, 1, "once a day");
  assert.ok(loadHistory(dir).transcripts.shares);
  writeAtomic(join(dir, "config.json"), { transcripts: "off" });
  t += H;
  await go(true);
  assert.equal(loadHistory(dir).transcripts, null, "turning it off drops the stored pattern");
});

test("a scan that finds nothing still waits a day before the next one", async () => {
  const dir = tmp();
  writeAtomic(join(dir, "config.json"), { transcripts: "on" });
  let scans = 0;
  let t = MON14;
  const go = () => refresh(dir, { env: safeEnv(dir), force: true, now: () => t, fetch: fakeFetch(20, t), scan: true, scanner: async () => (scans++, { shares: null }) });
  await go();
  t += H;
  await go();
  assert.equal(scans, 1);
  assert.equal(loadHistory(dir).transcripts.shares, null);
});

test("a scan that throws does not fail the refresh", async () => {
  const dir = tmp();
  writeAtomic(join(dir, "config.json"), { transcripts: "on" });
  const r = await refresh(dir, { env: safeEnv(dir), force: true, now: () => MON14, fetch: fakeFetch(20, MON14), scan: true, scanner: async () => { throw new Error("boom"); } });
  assert.equal(r.ok, true);
});
