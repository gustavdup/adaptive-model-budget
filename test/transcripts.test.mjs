// The transcript scan: lines, files and shares, and how refresh runs the scan.
// Moved from history.test.mjs unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tempDir } from "./safe-env.mjs";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BLOCKS, WEEK_MS, blockIndex, sharesFromEvents } from "../skills/agent-budget/scripts/history.mjs";
import { eventFromLine, scanTranscripts, transcriptFiles } from "../skills/agent-budget/scripts/transcripts.mjs";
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

test("a transcript line gives only a time and a weight, counted once per reply", () => {
  const seen = new Set();
  const line = JSON.stringify({ timestamp: iso(MON14), requestId: "r1", message: { id: "m1", content: [{ type: "text", text: "secret" }], usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000 } } });
  assert.deepEqual(eventFromLine(line, 0, seen), { at: MON14, weight: 100 + 50 + 100 });
  assert.equal(eventFromLine(line, 0, seen), null);
  assert.equal(eventFromLine('{"type":"user","message":{"content":"hi"}}', 0, seen), null);
  assert.equal(eventFromLine("not json \"usage\"", 0, seen), null);
  assert.equal(eventFromLine(line.replace("m1", "m2"), MON14 + 1, seen), null); // too old
});

test("the scan reads recent .jsonl files, including subagent folders, and keeps only shares", async () => {
  const root = tempDir("mb-tr-");
  const now = Date.now();
  const proj = join(root, "-Users-x-proj");
  mkdirSync(join(proj, "sess", "subagents"), { recursive: true });
  const ev = (id, at) => JSON.stringify({ timestamp: iso(at), message: { id, usage: { input_tokens: 10, output_tokens: 2 } } });
  writeFileSync(join(proj, "a.jsonl"), `${ev("a", now - D)}\n${ev("b", now - 2 * D)}\nbroken\n`);
  writeFileSync(join(proj, "sess", "subagents", "s.jsonl"), `${ev("c", now - D)}\n`);
  writeFileSync(join(proj, "old.jsonl"), `${ev("d", now - 60 * D)}\n`);
  utimesSync(join(proj, "old.jsonl"), new Date(now - 60 * D), new Date(now - 60 * D));
  writeFileSync(join(proj, "notes.txt"), ev("e", now));
  assert.equal(transcriptFiles(root, now - 35 * D).length, 2);
  const r = await scanTranscripts({ root, nowMs: now });
  assert.equal(r.events, 3);
  assert.equal(r.shares.length, BLOCKS);
  assert.ok(Math.abs(r.shares.reduce((s, x) => s + x, 0) - 1) < 1e-3);
  assert.deepEqual(await scanTranscripts({ root: join(root, "missing"), nowMs: now }), { shares: null, files: 0, read: 0, events: 0 });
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
  const go = (scan) => refresh(dir, { force: true, now: () => t, fetch: fakeFetch(20, t), scan, scanner });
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
  const go = () => refresh(dir, { force: true, now: () => t, fetch: fakeFetch(20, t), scan: true, scanner: async () => (scans++, { shares: null }) });
  await go();
  t += H;
  await go();
  assert.equal(scans, 1);
  assert.equal(loadHistory(dir).transcripts.shares, null);
});

test("a scan that throws does not fail the refresh", async () => {
  const dir = tmp();
  writeAtomic(join(dir, "config.json"), { transcripts: "on" });
  const r = await refresh(dir, { force: true, now: () => MON14, fetch: fakeFetch(20, MON14), scan: true, scanner: async () => { throw new Error("boom"); } });
  assert.equal(r.ok, true);
});
