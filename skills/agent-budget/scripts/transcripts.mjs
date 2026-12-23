// model-budget: the optional transcript scan. Off unless the user turns it on (transcripts=on).
//
// Claude Code saves each session as a .jsonl transcript under <config>/projects. Each Claude reply
// in it records its time, model id and token counts. This scan keeps and uses only those, from the
// last 5 weeks, weighs the tokens by their API-equivalent price, and stores only the share of that
// cost in each 4-hour block of the week. It never keeps, prints or sends any message text. It streams
// each file line by line, so this is the one place that reads more than 16 KB.

import { createReadStream, lstatSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { sharesFromEvents } from "./history.mjs";
import { usdOf } from "./prices.mjs";

const LOOKBACK_MS = 35 * 24 * 3_600_000;
export const MAX_FILE_BYTES = 1024 * 1024 * 1024;
/** A safety cap on how many files are listed. The newest are kept. */
const MAX_FILES = 5000;
/** A longer line is dropped while it is read, never built in full. */
export const MAX_LINE_CHARS = 2_000_000;
/** The time limit is checked every this many lines inside a file, not only between files. */
const LINES_PER_CHECK = 2000;
/** How many recent keys each file remembers, so a growing repeat adds only its increase. */
export const MEMORY_KEYS = 64;
const FIELDS = ["input", "output", "cache_read", "cache_5m", "cache_1h"];
const ASSISTANT = /"type"\s*:\s*"assistant"/;
/** Ids and model names are pattern-checked, so no other text can pass through them. */
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MODEL = /^[A-Za-z0-9._:@\[\]\/-]{1,128}$/;
const TOKENS_MAX = 1e9;
const SUBAGENT_FILE = /^agent-[^/\\]*\.jsonl$/;
const WORKFLOW_DIR = /^wf_/;

export const projectsDir = (env = process.env, home = homedir()) => join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "projects");

const list = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

/**
 * The transcripts under projects, in Claude Code's layout only:
 *   <project>/<session>.jsonl
 *   <project>/<session>/subagents/agent-*.jsonl
 *   <project>/<session>/subagents/workflows/wf_*\/agent-*.jsonl
 * Changed since `sinceMs`, newest first. Links are not followed.
 */
export function transcriptFiles(root, sinceMs) {
  const out = [];
  const add = (p) => {
    try {
      const st = statSync(p);
      if (st.mtimeMs >= sinceMs && st.size <= MAX_FILE_BYTES) out.push({ path: p, mtimeMs: st.mtimeMs });
    } catch {}
  };
  for (const proj of list(root)) {
    if (!proj.isDirectory()) continue;
    const pdir = join(root, proj.name);
    for (const s of list(pdir)) {
      if (s.isFile() && s.name.endsWith(".jsonl")) add(join(pdir, s.name));
      else if (s.isDirectory()) {
        const sub = join(pdir, s.name, "subagents");
        let real = false;
        try {
          real = lstatSync(sub).isDirectory(); // a link named subagents is not followed
        } catch {}
        if (!real) continue;
        for (const a of list(sub)) {
          if (a.isFile() && SUBAGENT_FILE.test(a.name)) add(join(sub, a.name));
          else if (a.isDirectory() && a.name === "workflows") {
            for (const wf of list(join(sub, a.name))) {
              if (!wf.isDirectory() || !WORKFLOW_DIR.test(wf.name)) continue;
              const wdir = join(sub, a.name, wf.name);
              for (const f of list(wdir)) if (f.isFile() && SUBAGENT_FILE.test(f.name)) add(join(wdir, f.name));
            }
          }
        }
      }
    }
  }
  // Newest first: if the scan runs out of time, it keeps the most recent weeks.
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_FILES).map((f) => f.path);
}

const obj = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : null);
const count = (x) => (typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= TOKENS_MAX ? x : 0);
/** Names that would reach Object.prototype as an object key are never model names. */
const unsafeKey = (k) => k === "__proto__" || k === "prototype" || k in Object.prototype;
const modelName = (x) => (typeof x === "string" && MODEL.test(x) && !unsafeKey(x) ? x : null);

/** The five token fields of one usage-shaped object (top-level usage or one iteration). */
function tokensOf(u) {
  const cc = obj(u.cache_creation);
  const w5 = count(cc?.ephemeral_5m_input_tokens);
  const w1 = count(cc?.ephemeral_1h_input_tokens);
  // Cache writes beyond the 5m/1h split (or with no split at all) count as 5-minute writes.
  const extra = Math.max(0, count(u.cache_creation_input_tokens) - w5 - w1);
  return { input: count(u.input_tokens), output: count(u.output_tokens), cache_read: count(u.cache_read_input_tokens), cache_5m: w5 + extra, cache_1h: w1 };
}

const isZero = (t) => FIELDS.every((f) => t[f] === 0);

/**
 * The usage in one transcript line: [{ key, model, at, input, output, cache_read, cache_5m, cache_1h }]
 * (one entry per iteration), or null when the line has none. Only model ids, times and token counts.
 *
 * - Only assistant lines (a cheap text check first, then the parsed `type`).
 * - `<synthetic>` replies (Claude Code's own error lines) give null.
 * - The key is `message.id/requestId`, or `message.id` alone; null with no message id (then the
 *   line is counted but never deduplicated).
 * - A non-empty `usage.iterations` list is the source of truth (advisor and fallback calls), each
 *   entry at its own model or the message's. Otherwise, or when no entry gives anything, the
 *   top-level usage.
 * - All-zero entries are left out. `at` is the line's time in ms, or null.
 * - Sidechain (subagent) lines are kept: callers that want the main chain filter them.
 */
export function usageFromLine(line) {
  if (typeof line !== "string" || line.length > MAX_LINE_CHARS || !line.includes('"usage"') || !ASSISTANT.test(line)) return null;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  if (!obj(o) || o.type !== "assistant") return null;
  const msg = obj(o.message);
  const u = obj(msg?.usage);
  if (!u) return null;
  if (typeof msg.model === "string" && msg.model.startsWith("<")) return null;
  const msgModel = modelName(msg.model);
  const id = typeof msg.id === "string" && ID.test(msg.id) ? msg.id : null;
  const req = typeof o.requestId === "string" && ID.test(o.requestId) ? o.requestId : null;
  const key = id ? (req ? `${id}/${req}` : id) : null;
  const t = typeof o.timestamp === "string" ? Date.parse(o.timestamp) : NaN;
  const at = Number.isFinite(t) ? t : null;
  const out = [];
  const push = (src, rawModel) => {
    if (typeof rawModel === "string" && rawModel.startsWith("<")) return;
    const model = modelName(rawModel) ?? msgModel;
    if (!model) return;
    const tok = tokensOf(src);
    if (!isZero(tok)) out.push({ key, model, at, ...tok });
  };
  if (Array.isArray(u.iterations) && u.iterations.length > 0) {
    for (const it of u.iterations) if (obj(it)) push(it, it.model);
  }
  // No iterations, or none that gave anything: the top-level usage.
  if (out.length === 0) push(u, msgModel);
  return out.length ? out : null;
}

/** A fresh per-file memory sharing one global key set (`seen`) across files. */
export const usageMemory = (seen = new Set()) => ({ recent: new Map(), seen });

/** Token fields summed per model. */
function byModel(usage) {
  const m = new Map();
  for (const e of usage) {
    const s = m.get(e.model) ?? Object.fromEntries(FIELDS.map((f) => [f, 0]));
    for (const f of FIELDS) s[f] += count(e[f]);
    m.set(e.model, s);
  }
  return m;
}

/**
 * Add one line's usage into a running total, counting a growing repeat of a key only by its increase.
 * Returns the entries that were added: [{ key, model, at, input, output, cache_read, cache_5m, cache_1h }].
 *
 * `memory` is `usageMemory(seen)`: `recent` holds the last counted numbers per model for the newest
 * MEMORY_KEYS keys of this file; `seen` holds every key counted in any file. A key in `recent` adds only
 * the increase per field. A key in `seen` but not in `recent` (counted in another file, such as a resumed
 * session, or long ago) is skipped. A new key is counted in full. A line with no key is always counted.
 * `total`, when given, is { [model]: { input, output, cache_read, cache_5m, cache_1h } } and grows in place.
 */
export function mergeUsage(total, usage, memory) {
  if (!Array.isArray(usage) || usage.length === 0) return [];
  const key = typeof usage[0]?.key === "string" ? usage[0].key : null;
  const at = usage[0]?.at ?? null;
  const now = byModel(usage);
  let delta = now;
  if (key && memory) {
    const prev = memory.recent?.get(key);
    if (prev) {
      delta = new Map();
      for (const [model, s] of now) {
        const p = prev.get(model);
        if (!p) {
          delta.set(model, s);
          prev.set(model, { ...s });
          continue;
        }
        const d = {};
        for (const f of FIELDS) {
          d[f] = Math.max(0, s[f] - p[f]);
          p[f] = Math.max(p[f], s[f]);
        }
        delta.set(model, d);
      }
      memory.recent.delete(key);
      memory.recent.set(key, prev);
    } else if (memory.seen?.has(key)) {
      return [];
    } else {
      memory.seen?.add(key);
      if (memory.recent) {
        memory.recent.set(key, new Map([...now].map(([m, s]) => [m, { ...s }])));
        while (memory.recent.size > MEMORY_KEYS) memory.recent.delete(memory.recent.keys().next().value);
      }
    }
  }
  const added = [];
  for (const [model, d] of delta) {
    if (isZero(d)) continue;
    added.push({ key, model, at, ...d });
    if (total && typeof total === "object" && !unsafeKey(model)) {
      if (!Object.hasOwn(total, model)) total[model] = Object.fromEntries(FIELDS.map((f) => [f, 0]));
      const t = total[model];
      for (const f of FIELDS) t[f] += d[f];
    }
  }
  return added;
}

const memories = new WeakMap();
const memoryFor = (m) => {
  if (m instanceof Set) {
    // The 1.3 form: a bare key set. Give it one memory, so repeats in the same run still merge.
    if (!memories.has(m)) memories.set(m, usageMemory(m));
    return memories.get(m);
  }
  return m ?? null;
};

/**
 * One weighted usage event from a transcript line, or null: { at, weight }, where the weight is the
 * line's new API-equivalent dollars (`usdOf`). Reads nothing else from the line. `memory` is
 * `usageMemory(seen)` (one per file) or a bare Set of keys.
 */
export function eventFromLine(line, sinceMs, memory) {
  const usage = usageFromLine(line);
  if (!usage) return null;
  const at = usage[0].at;
  if (at === null || at < sinceMs) return null;
  let weight = 0;
  for (const d of mergeUsage(null, usage, memoryFor(memory))) weight += usdOf(d);
  return weight > 0 ? { at, weight } : null;
}

/**
 * Stream one file line by line with a real line cap: a line past MAX_LINE_CHARS is dropped as it is
 * read, up to its newline, so no huge string is ever built. Every LINES_PER_CHECK lines it checks
 * the clock and stops the file once `end` has passed. Always resolves: true when the whole file was
 * read, false on an error or when the time ran out. Also used by the agent cost read (costs.mjs).
 */
export function readLines(path, onLine, end, clock = Date.now) {
  return new Promise((resolve) => {
    let done = false;
    let buf = "";
    let dropping = false;
    let n = 0;
    let stream;
    const finish = (ok) => {
      if (done) return;
      done = true;
      resolve(ok === true);
    };
    const emit = (line) => {
      if (line.endsWith("\r")) line = line.slice(0, -1);
      try {
        onLine(line);
      } catch {}
    };
    try {
      stream = createReadStream(path, { encoding: "utf8", highWaterMark: 64 * 1024 });
    } catch {
      finish(false);
      return;
    }
    stream.on("data", (chunk) => {
      if (done) return;
      let start = 0;
      for (;;) {
        const i = chunk.indexOf("\n", start);
        if (i === -1) {
          if (!dropping) {
            if (buf.length + chunk.length - start > MAX_LINE_CHARS) {
              buf = "";
              dropping = true;
            } else buf += chunk.slice(start);
          }
          return;
        }
        if (!dropping && buf.length + i - start <= MAX_LINE_CHARS) emit(buf + chunk.slice(start, i));
        buf = "";
        dropping = false;
        start = i + 1;
        if (++n % LINES_PER_CHECK === 0 && clock() > end) {
          finish(false);
          stream.destroy();
          return;
        }
      }
    });
    stream.on("end", () => {
      if (!done && !dropping && buf) emit(buf);
      finish(true);
    });
    stream.on("error", () => finish(false));
    stream.on("close", () => finish(false));
  });
}

/**
 * Scan the transcripts. Resolves to { shares, files, read, events }; shares is null when there is
 * nothing. The time limit is checked between files and inside each file. `clock` is for tests.
 */
export async function scanTranscripts({ root = projectsDir(), nowMs = Date.now(), timeoutMs = 60_000, clock = Date.now } = {}) {
  const since = nowMs - LOOKBACK_MS;
  const end = clock() + timeoutMs;
  const files = transcriptFiles(root, since);
  const events = [];
  const seen = new Set();
  let read = 0;
  for (const f of files) {
    if (clock() > end) break;
    read++;
    const memory = usageMemory(seen);
    await readLines(
      f,
      (line) => {
        const e = eventFromLine(line, since, memory);
        if (e) events.push(e);
      },
      end,
      clock,
    );
  }
  return { shares: sharesFromEvents(events), files: files.length, read, events: events.length };
}
