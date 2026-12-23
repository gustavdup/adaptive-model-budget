// model-budget: other local sessions and their running agents (item 13).
// A heartbeat in sessions.json, under sessions.lock. Only hashes and times, never a path or raw id.
//
// sessions.json: { v: 1, s: { "<session hash>": { p, t, b, a, r, u } } }
// - p: shortHash of the project root, or "" (a transcript with no heartbeat);
// - t: last seen, epoch seconds;
// - b: activity bits as 18 hex digits, one bit per 5-minute slot over the last 6 hours. Bit 0 is the
//   slot that holds `t`, bit i the slot i steps before it;
// - a: live agents, { "<agent hash>": start epoch s }. A negative value is a tombstone: a stop that came
//   before its start, at minus the stop time. It lives 10 minutes;
// - r: agents that ended, { "<agent hash>": end epoch s }, kept 10 minutes, so a late stop finds them;
// - u: US dollars per hour, from transcript tails, with transcripts=on only.

import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectRoot, readJson, readTail, shortHash, writeAtomic } from "./files.mjs";
import { projectsDir, usageFromLine } from "./transcripts.mjs";
import { usdOf as priceUsd } from "./prices.mjs";

/** T2 passed: a main transcript's base name is its session id, agents sit under <session id>/subagents/. Off: rates are left out. */
export const BASE_NAME_JOIN = true;

const SLOT_S = 300; // one activity bit
const BITS = 72n; // 6 hours of slots = 18 hex digits
const MASK = (1n << BITS) - 1n;
export const ACTIVE_S = 15 * 60; // seen this recently: active
export const CUTOFF_S = 120 * 60; // an agent with no stop counts as gone after this
export const TOMB_S = 10 * 60; // a stop before its start is remembered this long
export const PRUNE_S = 24 * 3600; // entries unseen this long are dropped
export const MAX_SESSIONS = 40;
export const MAX_AGENTS = 12;
/** Kept under the 16 KB read cap with room to spare. See the notes: 40 full entries do not fit in 8 KB. */
export const MAX_BYTES = 15 * 1024 + 512;
/** Lock waits: a lost start undercounts (the unsafe side), so `start` waits longer. */
export const WAIT_MS = { start: 1000, other: 200 };
export const LOCK_STALE_MS = 2000;
/** A time more than this past now (a clock that was ahead) is dropped. */
export const FUTURE_S = 5 * 60;
/** Files per session in the rate read, so one busy session cannot crowd out the rest. */
const RATE_FILES_PER_SESSION = 4;
const RATE_WINDOW_MS = 30 * 60_000;
const RATE_FILES = 12;
const TAIL_BYTES = 256 * 1024;

const HASH = /^[0-9a-f]{8}$/;
const EVENTS = new Set(["prompt", "agent-call", "start", "stop", "session"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const sec = (ms) => Math.floor(ms / 1000);
const slot = (s) => Math.floor(s / SLOT_S);
const empty = () => ({ v: 1, s: {} });

const sleepSync = (ms) => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {}
};

// ---------- parse ----------

function parseEntry(e) {
  if (!isObj(e) || !fin(e.t)) return null;
  const out = { p: typeof e.p === "string" && HASH.test(e.p) ? e.p : "", t: Math.floor(e.t), b: typeof e.b === "string" && /^[0-9a-f]{1,18}$/.test(e.b) ? e.b.padStart(18, "0") : "0".repeat(18), a: {} };
  if (isObj(e.a)) for (const [k, v] of Object.entries(e.a)) if (HASH.test(k) && fin(v) && v !== 0) out.a[k] = Math.floor(v);
  // `r`: agents that ended (a stop, or a foreground return), by time. Kept apart from the tombstones
  // in `a`, so a duplicate stop or a lost stop never reads as "its stop came first" (W3.3 m8).
  if (isObj(e.r)) for (const [k, v] of Object.entries(e.r)) if (HASH.test(k) && fin(v) && v > 0) (out.r ??= {})[k] = Math.floor(v);
  if (fin(e.u) && e.u >= 0) out.u = e.u;
  return out;
}

/** The shape-checked sessions.json content ({ v: 1, s: {...} }), or an empty one. Bad entries are dropped one by one. */
export const parseSessions = (raw) => {
  const out = empty();
  if (!isObj(raw) || raw.v !== 1 || !isObj(raw.s)) return out;
  for (const [k, e] of Object.entries(raw.s)) {
    if (!HASH.test(k)) continue;
    const p = parseEntry(e);
    if (p) out.s[k] = p;
  }
  return out;
};

// ---------- rules ----------

const isLive = (st, nowS) => st > 0 && nowS - st < CUTOFF_S && st <= nowS + FUTURE_S;
const liveAgents = (e, nowS) => Object.values(e.a).filter((st) => isLive(st, nowS)).length;
const isActive = (e, nowS) => (nowS - e.t <= ACTIVE_S && e.t <= nowS + FUTURE_S) || liveAgents(e, nowS) > 0;

/** Move the bits so bit 0 is the slot of `newT`, then set the bit for `atS` (when inside 6 hours). */
function shiftBits(hex, oldT, newT, atS) {
  let b = BigInt(`0x${hex}`);
  const d = BigInt(Math.max(0, slot(newT) - slot(oldT)));
  b = d >= BITS ? 0n : (b << d) & MASK;
  const i = slot(newT) - slot(atS);
  if (i >= 0 && i < Number(BITS)) b |= 1n << BigInt(i);
  return b.toString(16).padStart(18, "0");
}

/** Drop dead agents and old tombstones, and keep at most MAX_AGENTS (tombstones go first, then the oldest). */
function tidyAgents(a, nowS) {
  const live = [];
  const tombs = [];
  for (const [k, v] of Object.entries(a)) {
    if (isLive(v, nowS)) live.push([k, v]);
    else if (v < 0 && nowS + v < TOMB_S && -v <= nowS + FUTURE_S) tombs.push([k, v]);
  }
  live.sort((x, y) => y[1] - x[1]);
  tombs.sort((x, y) => x[1] - y[1]); // most recent stop first (most negative)
  const keep = [...live, ...tombs].slice(0, MAX_AGENTS);
  return Object.fromEntries(keep);
}

/** Keep `ended` markers under TOMB_S old (at most MAX_AGENTS, newest first); none left: no `r` key. */
function tidyEnded(e, nowS) {
  if (!isObj(e.r)) return;
  const keep = Object.entries(e.r)
    .filter(([, v]) => nowS - v < TOMB_S && v <= nowS + FUTURE_S)
    .sort((x, y) => y[1] - x[1])
    .slice(0, MAX_AGENTS);
  if (keep.length) e.r = Object.fromEntries(keep);
  else delete e.r;
}

/** Drop times from a clock that was ahead: an entry seen in the future, and agents started in the future. */
function dropFuture(all, nowS) {
  for (const [k, e] of Object.entries(all.s)) {
    if (e.t > nowS + FUTURE_S) delete all.s[k];
    else {
      e.a = tidyAgents(e.a, nowS);
      tidyEnded(e, nowS);
    }
  }
}

/** Prune, cap and trim the file in place. `self` is never dropped. */
function tidy(all, nowS, self = null) {
  for (const [k, e] of Object.entries(all.s)) {
    e.a = tidyAgents(e.a, nowS);
    tidyEnded(e, nowS);
    if ((nowS - e.t > PRUNE_S || e.t > nowS + FUTURE_S) && k !== self) delete all.s[k];
  }
  // Newest first, but a session holding a live agent (a long foreground agent fires no hook) before any without.
  const rank = (k) => (liveAgents(all.s[k], nowS) > 0 ? 1 : 0);
  let keys = Object.keys(all.s).sort((x, y) => rank(y) - rank(x) || all.s[y].t - all.s[x].t);
  if (keys.length > MAX_SESSIONS) {
    const keep = new Set(keys.slice(0, MAX_SESSIONS));
    if (self && all.s[self]) keep.add(self);
    for (const k of keys) if (!keep.has(k)) delete all.s[k];
    keys = keys.filter((k) => keep.has(k));
  }
  // Byte trim (only at extreme loads): the `r` maps and tombstones first, then the oldest sessions with no live agent, then the oldest.
  const size = () => JSON.stringify(all).length + 1;
  if (size() <= MAX_BYTES) return all;
  for (const e of Object.values(all.s)) {
    delete e.r;
    for (const [k, v] of Object.entries(e.a)) if (v < 0) delete e.a[k];
  }
  for (const pass of [(e) => liveAgents(e, nowS) === 0, () => true]) {
    for (const k of [...keys].reverse()) {
      if (size() <= MAX_BYTES) return all;
      if (k !== self && all.s[k] && pass(all.s[k])) delete all.s[k];
    }
  }
  return all;
}

// ---------- lock ----------

const BUSY_WIN = new Set(["EPERM", "EACCES", "EBUSY"]);
const BUSY_WIN_MS = 50;

/** True when a lock file's time is over LOCK_STALE_MS old, or over LOCK_STALE_MS in the future. */
const staleAge = (ageMs) => ageMs > LOCK_STALE_MS || ageMs < -LOCK_STALE_MS;

/**
 * Take sessions.lock within `waitMs`. Returns { token, ino, mtime }, or null. A lock older than
 * LOCK_STALE_MS (or dated that far ahead) is broken. Every pass checks the deadline, so a lock that
 * cannot be removed never spins. The file holds the pid, time and a random part: the token.
 * On Windows a busy code counts as busy for BUSY_WIN_MS, or until the deadline with `busyWait`
 * (grace.lock: many agents at the gate at once meet a lock being removed long after 50 ms).
 */
export function takeLock(path, waitMs, { platform = process.platform, busyWait = false } = {}) {
  const startMs = Date.now();
  const end = startMs + Math.max(0, waitMs);
  const token = `${process.pid} ${startMs} ${Math.random().toString(36).slice(2)}\n`;
  for (let first = true; ; first = false) {
    if (!first) {
      if (Date.now() >= end) return null;
      sleepSync(2);
    }
    let fd;
    try {
      fd = openSync(path, "wx", 0o600);
    } catch (e) {
      if (e.code === "EEXIST") {
        breakIfStale(path);
        continue;
      }
      // On Windows a lock being removed is "delete pending" for a moment: busy, not unwritable.
      if (platform === "win32" && BUSY_WIN.has(e.code) && (busyWait || Date.now() - startMs < BUSY_WIN_MS)) continue;
      return null; // no folder, or not writable
    }
    try {
      writeFileSync(fd, token);
      closeSync(fd);
      fd = undefined;
      // Identity taken after the close: Windows may move the write time until the handle closes.
      const st = statSync(path, { bigint: true });
      return { token, ino: st.ino, mtime: st.mtimeNs };
    } catch {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {}
      }
      try {
        rmSync(path, { force: true }); // never leave a lock we failed to finish
      } catch {}
      return null;
    }
  }
}

/**
 * Remove a stale lock. It is stat'd again just before the remove and must be the same file (inode and
 * time), so two waiters seldom break one stale lock and then each other's fresh one. Never throws.
 */
function breakIfStale(path) {
  try {
    const a = statSync(path, { bigint: true });
    if (!staleAge(Date.now() - Number(a.mtimeMs))) return;
    const b = statSync(path, { bigint: true });
    if (a.ino === b.ino && a.mtimeNs === b.mtimeNs) rmSync(path, { force: true });
  } catch {}
}

/**
 * Remove the lock only when it is still ours (it may have gone stale and been taken by another run).
 * Same inode and time saves a read of a freshly written file (about 1 ms here). Same inode but another
 * time (a file system that moved it), or no inode at all: the token decides.
 */
export function releaseLock(path, held) {
  try {
    const st = statSync(path, { bigint: true });
    const sameFile = held.ino ? st.ino === held.ino : true;
    if (!sameFile) return;
    const ours = (held.ino && st.mtimeNs === held.mtime) || (st.size <= 256n && readFileSync(path, "utf8") === held.token);
    if (ours) rmSync(path, { force: true });
  } catch {}
}

/** Read, change and write sessions.json under the lock. Returns true when it wrote. Never throws. */
function locked(dir, waitMs, change) {
  const lock = join(dir, "sessions.lock");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    return false;
  }
  const token = takeLock(lock, waitMs);
  if (!token) return false;
  try {
    const path = join(dir, "sessions.json");
    const r = readJson(path);
    // A passing read error (a scanner holding the file) must not wipe every other session.
    if (r.error && r.error !== "not valid JSON" && r.error !== "file too big") return false;
    const all = parseSessions(r.value);
    if (change(all) === false) return false;
    writeAtomic(path, all, { compact: true });
    return true;
  } catch {
    return false;
  } finally {
    releaseLock(lock, token);
  }
}

// ---------- stamp ----------

/** The project hash for a cwd, or null. */
function projectHash(cwd) {
  try {
    return typeof cwd === "string" && cwd ? shortHash(projectRoot(cwd).root) : null;
  } catch {
    return null;
  }
}

/**
 * Stamp this session. event: "prompt", "agent-call", "start", "stop" or "session". Returns true when it
 * wrote. Never throws. opts: { cwd, waitMs, env }. Skipped in fixture mode and without a session_id.
 */
export const stampSession = (dir, event, input, nowMs = Date.now(), opts = {}) => {
  try {
    const env = opts?.env ?? process.env;
    if (env.EVAL_MODEL_BUDGET_FIXTURE !== undefined) return false; // any value, the empty one included (as gate.mjs)
    if (!EVENTS.has(event) || !isObj(input) || typeof input.session_id !== "string" || !input.session_id || !fin(nowMs)) return false;
    // Hash everything before the lock, so the lock is held only for the read, merge and write.
    const self = shortHash(input.session_id);
    const proj = projectHash(opts?.cwd ?? input.cwd);
    const nowS = sec(nowMs);
    let agent = null;
    let foregroundDone = false;
    if (event === "start" || event === "stop") {
      if (typeof input.agent_id === "string" && input.agent_id) agent = shortHash(input.agent_id);
    } else if (event === "agent-call") {
      // tool_response.agentId: input.agent_id here is the calling agent, for nested agents.
      const r = input.tool_response;
      if (isObj(r) && typeof r.agentId === "string" && r.agentId && r.status !== "async_launched") {
        agent = shortHash(r.agentId);
        foregroundDone = true;
      }
    }
    const waitMs = fin(opts?.waitMs) ? opts.waitMs : event === "start" ? WAIT_MS.start : WAIT_MS.other;
    return locked(dir, waitMs, (all) => {
      dropFuture(all, nowS);
      const e = all.s[self] ?? { p: "", t: nowS, b: "0".repeat(18), a: {} };
      const newT = Math.max(e.t, nowS);
      e.b = shiftBits(e.b, e.t, newT, nowS);
      e.t = newT;
      if (proj) e.p = proj;
      if (agent) {
        const cur = e.a[agent];
        const ended = (e.r ??= {});
        if (event === "start") {
          // A tombstone (a stop with no start yet) means its stop came first. An `ended` marker does
          // not: a continued agent's start always counts.
          if (cur < 0 && nowS + cur < TOMB_S && !(agent in ended)) delete e.a[agent];
          else {
            e.a[agent] = nowS;
            delete ended[agent];
          }
        } else if (event === "stop") {
          // Live, or already ended (its return, or a stop sent twice): it ended. Nothing known: a stop
          // before its start, so a tombstone.
          if (cur > 0 || agent in ended) {
            delete e.a[agent];
            ended[agent] = nowS;
          } else e.a[agent] = -nowS;
        } else if (foregroundDone && cur > 0) {
          // A foreground return: it ended. Its late stop finds the marker, and a continued agent's
          // start after that counts again.
          delete e.a[agent];
          ended[agent] = nowS;
        }
        if (!Object.keys(ended).length) delete e.r;
      }
      all.s[self] = e;
      tidy(all, nowS, self);
    });
  } catch {
    return false;
  }
};

// ---------- views ----------

/** How many sessions were active between fromMs and toMs (activity bits or live agents overlap the span). */
export const busyIn = (sessions, fromMs, toMs) => {
  if (!isObj(sessions?.s) || !fin(fromMs) || !fin(toMs)) return 0;
  const from = sec(Math.min(fromMs, toMs));
  const to = sec(Math.max(fromMs, toMs));
  let n = 0;
  for (const e of Object.values(sessions.s)) {
    let hit = Object.values(e.a ?? {}).some((st) => st > 0 && st <= to && st + CUTOFF_S >= from);
    if (!hit && typeof e.b === "string" && fin(e.t)) {
      const bits = BigInt(`0x${e.b || "0"}`);
      const top = slot(e.t);
      // Loop over the 72 bits, not the span's slots, so a huge span costs no more.
      const lo = Math.max(0, top - slot(to));
      const hi = Math.min(Number(BITS) - 1, top - slot(from));
      for (let i = lo; i <= hi && !hit; i++) if ((bits >> BigInt(i)) & 1n) hit = true;
    }
    if (hit) n++;
  }
  return n;
};

/**
 * { sessions, agents, usdPerHour, busyIn } for every active session but `selfHash` (all of them when null).
 * busyIn is bound to every session, the own one included (refresh has no own session).
 */
export const othersView = (sessions, selfHash, nowMs) => {
  const all = isObj(sessions?.s) ? sessions : empty();
  const nowS = sec(fin(nowMs) ? nowMs : Date.now());
  let n = 0;
  let agents = 0;
  let usd = 0;
  for (const [k, e] of Object.entries(all.s)) {
    if (k === selfHash || !isActive(e, nowS)) continue;
    n++;
    agents += liveAgents(e, nowS);
    if (fin(e.u)) usd += e.u;
  }
  return { sessions: n, agents, usdPerHour: Math.round(usd * 1000) / 1000, busyIn: (fromMs, toMs) => busyIn(all, fromMs, toMs) };
};

/**
 * Rows for doctor: active sessions, newest first. Each { hash, project, ageMin, agents: [{ hash, ageMin,
 * nearCutoff }], usdPerHour (null when unknown) }. Never a path.
 */
export const doctorRows = (sessions, nowMs) => {
  const all = isObj(sessions?.s) ? sessions : empty();
  const nowS = sec(fin(nowMs) ? nowMs : Date.now());
  return Object.entries(all.s)
    .filter(([, e]) => isActive(e, nowS))
    .sort((x, y) => y[1].t - x[1].t)
    .map(([hash, e]) => ({
      hash,
      project: e.p,
      ageMin: Math.max(0, Math.round((nowS - e.t) / 60)),
      agents: Object.entries(e.a)
        .filter(([, st]) => st > 0 && nowS - st < CUTOFF_S)
        .map(([h, st]) => ({ hash: h, ageMin: Math.max(0, Math.round((nowS - st) / 60)), nearCutoff: nowS - st >= CUTOFF_S - 20 * 60 })),
      usdPerHour: fin(e.u) ? e.u : null,
    }));
};

// ---------- spend rates (transcripts=on, in refresh only) ----------

const listDir = (p) => {
  try {
    return readdirSync(p, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** Recent transcript files: [{ path, sid, mtimeMs }]. Main files and agent files (item 11's layout). */
const realDir = (p) => {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};

function recentFiles(root, sinceMs) {
  const out = [];
  const add = (path, sid) => {
    try {
      const m = statSync(path).mtimeMs;
      if (m >= sinceMs) out.push({ path, sid, mtimeMs: m });
    } catch {}
  };
  const jsonl = (d) => listDir(d).filter((f) => f.isFile() && f.name.endsWith(".jsonl"));
  for (const proj of listDir(root)) {
    if (!proj.isDirectory()) continue;
    const pdir = join(root, proj.name);
    for (const f of listDir(pdir)) {
      if (f.isFile() && f.name.endsWith(".jsonl")) add(join(pdir, f.name), f.name.slice(0, -6));
      else if (f.isDirectory()) {
        const sub = join(pdir, f.name, "subagents");
        if (!realDir(sub)) continue; // a link named subagents (or workflows) is not followed
        for (const a of jsonl(sub)) add(join(sub, a.name), f.name);
        const wf = join(sub, "workflows");
        if (!realDir(wf)) continue;
        for (const w of listDir(wf)) if (w.isDirectory() && w.name.startsWith("wf_")) for (const a of jsonl(join(wf, w.name))) add(join(wf, w.name, a.name), f.name);
      }
    }
  }
  return out;
}

const atMs = (at) => (fin(at) ? at : typeof at === "string" ? Date.parse(at) : NaN);
const FIELDS = ["input", "output", "cache_read", "cache_5m", "cache_1h"];

/**
 * US dollars per hour per session hash, from the tails of recent transcripts (transcripts=on only):
 * files changed in the last 30 minutes, newest 12, the last 256 KB of each, usage from the last 30
 * minutes. `seen`, when given, is filled with each session hash's newest file time (epoch s), for
 * transcripts with no heartbeat. No path or raw id leaves this function.
 */
export const spendRates = async (projectsRoot, nowMs, parse, usdOf, seen = null) => {
  const rates = {};
  if (!BASE_NAME_JOIN || typeof parse !== "function" || typeof usdOf !== "function") return rates;
  const since = nowMs - RATE_WINDOW_MS;
  // Newest first. Each session's newest file is taken first, then the rest, at most
  // RATE_FILES_PER_SESSION per session, so one session's many agent files cannot crowd out the others.
  const all = recentFiles(projectsRoot, since).sort((x, y) => y.mtimeMs - x.mtimeMs);
  const files = [];
  const per = new Map();
  for (const pass of [1, 2]) {
    for (const f of all) {
      if (files.length >= RATE_FILES) break;
      const n = per.get(f.sid) ?? 0;
      if (f.picked || (pass === 1 ? n > 0 : n >= RATE_FILES_PER_SESSION)) continue;
      f.picked = true;
      per.set(f.sid, n + 1);
      files.push(f);
    }
  }
  files.sort((x, y) => y.mtimeMs - x.mtimeMs);
  // One key set across files, newest first: a resumed or forked session that repeats lines in a new
  // file counts them once.
  const keysSeen = new Set();
  let noKey = 0;
  for (const f of files) {
    const h = shortHash(f.sid);
    if (seen) seen[h] = Math.max(seen[h] ?? 0, Math.min(sec(f.mtimeMs), sec(nowMs)));
    const text = readTail(f.path, TAIL_BYTES);
    if (!text) {
      rates[h] ??= 0;
      continue;
    }
    // A streamed reply is written several times with growing numbers: keep the last numbers per key.
    const byKey = new Map();
    const fileKeys = new Set();
    for (const line of text.split("\n")) {
      if (!line.includes('"usage"')) continue;
      let entries;
      try {
        entries = parse(line);
      } catch {
        continue;
      }
      if (!Array.isArray(entries)) continue;
      entries.forEach((u, i) => {
        if (!isObj(u)) return;
        const t = atMs(u.at);
        if (!(t >= since && t <= nowMs + 60_000)) return;
        const k = u.key === undefined || u.key === null ? `\u0000${noKey++}` : `${u.key}#${i}`;
        if (keysSeen.has(k)) return;
        fileKeys.add(k);
        const prev = byKey.get(k);
        const next = { model: u.model };
        for (const fld of FIELDS) next[fld] = Math.max(fin(u[fld]) ? u[fld] : 0, prev?.[fld] ?? 0);
        byKey.set(k, next);
      });
    }
    for (const k of fileKeys) keysSeen.add(k);
    let usd = 0;
    for (const u of byKey.values()) {
      try {
        const v = usdOf(u);
        if (fin(v) && v > 0) usd += v;
      } catch {}
    }
    rates[h] = (rates[h] ?? 0) + usd / (RATE_WINDOW_MS / 3_600_000);
  }
  for (const k of Object.keys(rates)) rates[k] = Math.round(rates[k] * 1000) / 1000;
  return rates;
};

/**
 * Handler, under refresh.lock: merge spend rates into sessions.json (under sessions.lock). With
 * transcripts=off every `u` is dropped. `deps` ({ parse, usdOf, root }) is for tests.
 */
export const onRefresh = async (ctx, deps) => {
  const d = isObj(deps) ? deps : {};
  const dir = ctx?.dir;
  if (!dir) return;
  const nowMs = fin(ctx.nowMs) ? ctx.nowMs : Date.now();
  const nowS = sec(nowMs);
  if (ctx.cfg?.enabled === "off") return; // a forced refresh with the budget off reads and writes nothing here
  if (ctx.cfg?.transcripts !== "on") {
    const r = readJson(join(dir, "sessions.json"));
    if (!r.value || !Object.values(parseSessions(r.value).s).some((e) => "u" in e)) return; // nothing to drop: no write
    locked(dir, WAIT_MS.start, (all) => {
      for (const e of Object.values(all.s)) delete e.u;
    });
    return;
  }
  const seen = {};
  const rates = await spendRates(typeof d.root === "string" ? d.root : projectsDir(ctx.env ?? process.env), nowMs, typeof d.parse === "function" ? d.parse : usageFromLine, typeof d.usdOf === "function" ? d.usdOf : priceUsd, seen);
  locked(dir, WAIT_MS.start, (all) => {
    dropFuture(all, nowS);
    for (const [k, e] of Object.entries(all.s)) {
      if (k in rates) e.u = rates[k];
      else delete e.u;
    }
    for (const [k, u] of Object.entries(rates)) {
      const t = seen[k] ?? nowS;
      const e = all.s[k];
      if (!e) all.s[k] = { p: "", t, b: shiftBits("0".repeat(18), t, t, t), a: {}, u };
      else if (t > e.t) {
        // A fresh transcript is a sign of life, hooks or not: a long turn with no prompt still counts.
        e.b = shiftBits(e.b, e.t, t, t);
        e.t = t;
      }
    }
    tidy(all, nowS);
  });
};

/** Handler: { extra: { others }, said }. others is { sessions, agents } or null (no note). */
export const onHook = (ctx) => {
  const o = ctx?.others;
  const others = o && Number.isInteger(o.sessions) && o.sessions > 0 ? { sessions: o.sessions, agents: Number.isInteger(o.agents) ? o.agents : 0 } : null;
  return { extra: { others }, said: () => {} };
};
