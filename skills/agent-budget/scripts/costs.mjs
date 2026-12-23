// model-budget: measured cost per agent kind and fan-out sizing (items 1 and 10).
//
// Agent cost needs transcripts=on. Each agent is measured on its own, from its own transcript (route 2,
// T2): the PostToolUse usage covers the final request only, and background launches carry none.
// agents.log holds events only, never a description, prompt or path:
//   {t, e:"prompt", s}                  the hook, on each user prompt (s: short hash of the session id)
//   {t, e:"kind", id, role}             the agent hook, from the description's role tag
//   {t, e:"cost", id, model, usd, min, tok}   refresh, when it prices a settled stop
//   {t, e:"stop", id, p, s, n}          an agent stop, priced by refresh once the transcript has settled
//                                       (p, s: short hashes of the project and session folder names, so
//                                       the file is found again without storing a path; n: empty tries)
//   {t, e:"done", id, role, usd, tok, end}   what was counted for an agent so far (refresh), so a
//                                       continued agent (same id, same transcript) counts only its increase
// `t` is epoch seconds. costs.json keeps the measured kinds, the calibration and its working state.

import { closeSync, existsSync, fstatSync, lstatSync, openSync, readdirSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendLine, readJson, renameRetry, shortHash, writeAtomic, READ_CAP } from "./files.mjs";
import { priceOf, usdOf as priceUsd } from "./prices.mjs";
import { MAX_FILE_BYTES, projectsDir, readLines, usageFromLine } from "./transcripts.mjs";
import { buildBudget, sameReset } from "./core.mjs";

// ---------- constants ----------

/** Where agent cost comes from (T2 decided route 2): "transcript" (SubagentStop) or "tool_response" (PostToolUse). */
export const COST_ROUTE = "transcript";
export const LOG_FILE = "agents.log";
export const COSTS_FILE = "costs.json";
/** Role tags the skill puts in Agent descriptions, and the role each gives. */
export const ROLE_TAGS = ["plan", "build", "review", "check", "mech"];
const FAMILIES = ["fable", "opus", "sonnet", "haiku"];
/** Samples kept per kind, kinds kept, calibration samples kept. */
const KEEP = 15;
const MAX_KINDS = 24;
/** A kind needs this many samples before it is used. */
export const KIND_MIN = 3;
/** Calibration is stable with this many samples, the newest of them within STABLE_FACTOR of their median. */
export const STABLE_MIN = 5;
const STABLE_FACTOR = 2;
/** Calibration sample rules. */
const GAIN_MIN = 3;
const USD_MIN = 0.5;
/** Spans are judged only once their end is this old, so late cost lines (retried stops) count. */
const SETTLE_S = 60 * 60;
/** A span never runs longer than this: prompts are kept 6 hours in the log. */
const MAX_SPAN_S = 4 * 60 * 60;
/** Readings and agent runs kept for calibration. */
const KEEP_RD_S = 6 * 60 * 60;
/** Readings that start a span must be this much younger than the log's 6 hours of prompts. */
const PROMPT_MARGIN_S = 10 * 60;
const MAX_RD = 34;
const MAX_AG = 40;
/** Log rules: unjoined lines are kept this long; a cost with no kind line is joined as "any" after JOIN_ANY_S. */
const LOG_KEEP_S = 6 * 60 * 60;
/**
 * "done" lines stay longer, so an agent continued hours later counts only its increase (W3.3 m12):
 * 3 days, the newest DONE_MAX only, so they fit the log's 16 KB read with room for the rest.
 */
const DONE_KEEP_S = 3 * 24 * 60 * 60;
const DONE_MAX = 30;
const JOIN_ANY_S = 30 * 60;
/** A stop with no usage yet is retried at this many refreshes, then dropped. */
export const STOP_TRIES = 3;
/** A stop is priced only once it is this old: at SubagentStop the transcript may lack its last lines (T2). */
export const STOP_SETTLE_S = 60;
/** Prompts closer together than this are kept as one at the log rewrite. */
const PROMPT_GAP_S = 60;
/** Fan-out: the reserve kept back, the smallest agent cost counted, the fixed slots before calibration. */
const RESERVE = 0.85;
const MIN_COST_POINTS = 0.25;
const FIXED_SLOTS = { open: 3, steady: 2 };

const nowS = (ms) => Math.floor(ms / 1000);
const isNum = (n) => typeof n === "number" && Number.isFinite(n);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HASH_RE = /^[0-9a-f]{8}$/;

export function median(xs) {
  const a = xs.filter(isNum).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** fable, opus, sonnet, haiku or other, from any model id. */
export function modelFamily(id) {
  const s = String(id ?? "").toLowerCase();
  return FAMILIES.find((f) => s.includes(f)) ?? "other";
}

/** The role from an Agent description's tag: plan, build, review, check, mech, else any. Only the tag is kept. */
export function roleFromDescription(desc) {
  const m = typeof desc === "string" ? /\[(plan|build|review|check|mech)\]/i.exec(desc) : null;
  return m ? m[1].toLowerCase() : "any";
}

// ---------- agentCost ----------

const FIELDS = ["input", "output", "cache_read", "cache_5m", "cache_1h"];
const num0 = (n) => (isNum(n) && n > 0 ? n : 0);
const timeOf = (at) => {
  const ms = isNum(at) ? (at < 1e12 ? at * 1000 : at) : Date.parse(at);
  return Number.isFinite(ms) ? ms : null;
};
const TS_RE = /"timestamp":"([^"]{10,40})"/;

/** Keys remembered per file for the growing-repeat rule (as the transcript scan does). */
const MEMORY_KEYS = 64;
/** The most time one agent transcript read may take. Past it, the agent is priced in a later refresh. */
const AGENT_READ_MS = 20_000;

/**
 * Stream one agent transcript with the injected parser (`usageFromLine`): tokens per model, priced.
 * A streamed reply written several times with growing numbers counts once, at its highest numbers:
 * each repeat of a key adds only what passes the highest seen so far, per field (the newest 64 keys).
 * Only model ids, times and token counts are read.
 * Returns { model, usd, min, tok, t, minAfter, dp } or null when unreadable. `t` is the last usage time
 * (ms) or null. `minAfter` is the minutes from the first line after `after` (ms) to the last usage: the
 * active time of a continued agent. `usdOf` is injectable for tests; it defaults to the price table.
 */
export async function agentCost(path, parse, { usdOf = priceUsd, after = null, clock = Date.now } = {}) {
  if (typeof path !== "string" || typeof parse !== "function") return null;
  const perModel = new Map();
  const memory = new Map();
  let first = null;
  let firstAfter = null;
  let last = null;
  // Line by line with the scan's line cap (a longer line is dropped, never built), a file-size cap and
  // a time limit. A file over the cap, or one not read to its end, is unreadable for now.
  try {
    if (statSync(path).size > MAX_FILE_BYTES) return null;
  } catch {
    return null;
  }
  const ok = await readLines(
    path,
    (line) => {
      if (first === null || (after !== null && firstAfter === null)) {
        const m = TS_RE.exec(line);
        const ts = m ? timeOf(m[1]) : null;
        if (ts !== null) {
          if (first === null) first = ts;
          if (after !== null && firstAfter === null && ts > after) firstAfter = ts;
        }
      }
      if (!line.includes('"usage"')) return;
      let entries;
      try {
        entries = parse(line);
      } catch {
        return;
      }
      if (!Array.isArray(entries)) return;
      const key = typeof entries[0]?.key === "string" ? entries[0].key : null;
      const seen = (key && memory.get(key)) || [];
      entries.forEach((e, i) => {
        if (!isObj(e)) return;
        const model = typeof e.model === "string" ? e.model : "other";
        const prev = seen[i] && seen[i].model === model ? seen[i] : null;
        const t = perModel.get(model) ?? Object.fromEntries(FIELDS.map((f) => [f, 0]));
        const high = { model };
        for (const f of FIELDS) {
          const v = num0(e[f]);
          const was = prev ? prev[f] : 0;
          t[f] += Math.max(0, v - was);
          high[f] = Math.max(v, was);
        }
        perModel.set(model, t);
        seen[i] = high;
        const at = timeOf(e.at);
        if (at !== null) {
          if (first === null) first = at;
          if (after !== null && firstAfter === null && at > after) firstAfter = at;
          if (last === null || at > last) last = at;
        }
      });
      if (key) {
        memory.delete(key);
        memory.set(key, seen);
        if (memory.size > MEMORY_KEYS) memory.delete(memory.keys().next().value);
      }
    },
    clock() + AGENT_READ_MS,
    clock,
  );
  if (!ok) return null;
  let usd = 0;
  let tok = 0;
  let top = null;
  let topUsd = -1;
  for (const [model, t] of perModel) {
    const u = Number(usdOf({ model, ...t })) || 0;
    usd += u;
    tok += FIELDS.reduce((s, f) => s + t[f], 0);
    if (u > topUsd) [top, topUsd] = [model, u];
  }
  const span = (from) => (from !== null && last !== null && last > from ? round((last - from) / 60_000, 1) : 0);
  // dp: some model id had no row in the price table, so a family or default price was used.
  const dp = [...perModel.keys()].some((m) => priceOf(m).defaulted);
  return { model: modelFamily(top), usd: round(usd, 4), min: span(first), tok, t: last, minAfter: span(firstAfter), dp };
}

/** Cost from a PostToolUse tool_response (route 1). Covers the final request only (T2). null when it has none. */
export function costFromResponse(resp, { usdOf = priceUsd } = {}) {
  const u = resp?.usage;
  if (!isObj(u)) return null;
  const c = isObj(u.cache_creation) ? u.cache_creation : {};
  const fiveM = num0(c.ephemeral_5m_input_tokens);
  const oneH = num0(c.ephemeral_1h_input_tokens);
  const created = num0(u.cache_creation_input_tokens);
  const t = { input: num0(u.input_tokens), output: num0(u.output_tokens), cache_read: num0(u.cache_read_input_tokens), cache_5m: fiveM || oneH ? fiveM : created, cache_1h: oneH };
  const tok = FIELDS.reduce((s, f) => s + t[f], 0);
  if (!tok) return null;
  const model = typeof resp.resolvedModel === "string" ? resp.resolvedModel : "other";
  return { model: modelFamily(model), usd: round(Number(usdOf({ model, ...t })) || 0, 4), min: round(num0(resp.totalDurationMs) / 60_000, 1), tok };
}

// ---------- costs.json ----------

const emptyCosts = () => ({ v: 1, kinds: {}, any: [], cal: [], wk: { p5: 0, pw: 0 }, wl: [], rd: [], ag: [], cu: 0, dp: 0, updated: null });
/** The weekly sums over the kept span gains: wl holds [5h points, weekly points] per sample with both. */
const sumsOf = (wl) => ({ p5: round(wl.reduce((a, x) => a + x[0], 0), 2), pw: round(wl.reduce((a, x) => a + x[1], 0), 2) });
/** Stored samples are bounded (dollars under 1000, minutes under a day), so costs.json stays under 10 KB (tested). */
const MAX_USD = 999.999;
const MAX_MIN = 1439.9;
const pairOk = (p) => Array.isArray(p) && p.length === 2 && isNum(p[0]) && p[0] >= 0 && p[0] <= MAX_USD && isNum(p[1]) && p[1] >= 0 && p[1] <= MAX_MIN;
const KIND_RE = /^(fable|opus|sonnet|haiku|other)\/(plan|build|review|check|mech|any)$/;

/** The shape-checked costs.json content, or an empty one. Bad parts are dropped, never thrown on. */
export function parseCosts(raw) {
  const out = emptyCosts();
  if (!isObj(raw) || raw.v !== 1) return out;
  if (isObj(raw.kinds)) {
    for (const [k, list] of Object.entries(raw.kinds)) {
      if (!KIND_RE.test(k) || !Array.isArray(list)) continue;
      const good = list.filter(pairOk).slice(-KEEP);
      if (good.length) out.kinds[k] = good;
      if (Object.keys(out.kinds).length >= MAX_KINDS) break;
    }
  }
  if (Array.isArray(raw.any)) out.any = raw.any.filter(pairOk).slice(-KEEP);
  if (Array.isArray(raw.cal)) out.cal = raw.cal.filter((n) => isNum(n) && n > 0 && n < 1e6).slice(-KEEP);
  // wk is always the sums over wl, the newest 15 span gains that had both a 5h and a weekly gain.
  if (Array.isArray(raw.wl)) out.wl = raw.wl.filter((x) => Array.isArray(x) && x.length === 2 && x.every((n) => isNum(n) && n >= 0 && n <= 100)).slice(-KEEP);
  out.wk = sumsOf(out.wl);
  // rd: [t, five %, five reset, week %, week reset, held 0/1] (times in epoch seconds).
  if (Array.isArray(raw.rd)) out.rd = raw.rd.filter((r) => Array.isArray(r) && r.length === 6 && r.every(isNum)).slice(-MAX_RD);
  // ag: [end t, minutes, usd].
  if (Array.isArray(raw.ag)) out.ag = raw.ag.filter((r) => Array.isArray(r) && r.length === 3 && r.every((n) => isNum(n) && n >= 0) && r[1] <= MAX_MIN && r[2] <= MAX_USD).slice(-MAX_AG);
  if (isNum(raw.cu) && raw.cu >= 0) out.cu = raw.cu;
  // dp: epoch seconds of the last agent run priced with a default price (doctor reads it). 0: never.
  if (isNum(raw.dp) && raw.dp > 0 && raw.dp < 1e11) out.dp = Math.round(raw.dp);
  if (typeof raw.updated === "string" && raw.updated.length <= 30) out.updated = raw.updated;
  return out;
}

/** { stable, ppd, n }: points of the 5h limit per dollar, null until calibration is stable. */
export function calibration(costs) {
  const cal = costs?.cal ?? [];
  const newest = cal.slice(-STABLE_MIN);
  const m = median(newest);
  const stable = cal.length >= STABLE_MIN && m > 0 && newest.every((x) => x >= m / STABLE_FACTOR && x <= m * STABLE_FACTOR);
  // The value used is the median of the newest five, the samples that passed the check: after a plan
  // change, older samples must not hold it at the old level.
  const ppd = stable ? m : null;
  const wk = costs?.wk;
  const ppdWeek = stable && wk && wk.p5 > 0 ? (ppd * wk.pw) / wk.p5 : null;
  return { stable, ppd, ppdWeek, n: cal.length };
}

const summary = (list) => ({ usd: median(list.map((p) => p[0])), min: median(list.map((p) => p[1])), n: list.length, low: Math.min(...list.map((p) => p[0])), high: Math.max(...list.map((p) => p[0])) });

/**
 * The measured cost of a kind ("<model>/<role>"), with its fallback chain: the kind (3 samples or
 * more), then the same model in any role, then every agent ("any"), else null. `points` (5h %) and
 * `ppd` are set only once calibration is stable; there is no built-in guess.
 */
export function costOf(costs, kind) {
  const c = costs ?? emptyCosts();
  const [model] = String(kind).split("/");
  const tries = [
    [kind, () => c.kinds?.[kind] ?? []],
    [`${model} (any role)`, () => Object.entries(c.kinds ?? {}).filter(([k]) => k.startsWith(`${model}/`)).flatMap(([, l]) => l)],
    ["any", () => c.any ?? []],
  ];
  const { ppd } = calibration(c);
  for (const [source, get] of tries) {
    const list = get();
    if (list.length >= KIND_MIN) {
      const s = summary(list);
      return { kind, source, ...s, ppd, points: ppd === null ? null : s.usd * ppd };
    }
  }
  return null;
}

/** Add joined samples to the kinds and to "any", newest 15 each, 24 kinds at most. */
export function addSamples(costs, joined) {
  const c = { ...costs, kinds: { ...costs.kinds }, any: [...costs.any] };
  for (const j of joined) {
    const k = `${j.model}/${j.role}`;
    if (!KIND_RE.test(k)) continue;
    const pair = [Math.min(MAX_USD, round(j.usd, 3)), Math.min(MAX_MIN, round(j.min, 1))];
    c.kinds[k] = [...(c.kinds[k] ?? []), pair].slice(-KEEP);
    c.any = [...c.any, pair].slice(-KEEP);
  }
  const keys = Object.keys(c.kinds);
  if (keys.length > MAX_KINDS) {
    // Drop the kinds with the fewest samples first (the oldest of those when tied: insertion order).
    const drop = keys.map((k, i) => [k, c.kinds[k].length, i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).slice(0, keys.length - MAX_KINDS);
    for (const [k] of drop) delete c.kinds[k];
  }
  return c;
}

// ---------- agents.log ----------

const validLine = (o) => {
  if (!isObj(o) || !isNum(o.t)) return false;
  switch (o.e) {
    case "prompt":
      return typeof o.s === "string" && HASH_RE.test(o.s);
    case "kind":
      return typeof o.id === "string" && ID_RE.test(o.id) && ["any", ...ROLE_TAGS].includes(o.role);
    case "cost":
      return typeof o.id === "string" && ID_RE.test(o.id) && KIND_RE.test(`${o.model}/any`) && isNum(o.usd) && o.usd >= 0 && isNum(o.min) && o.min >= 0;
    case "stop":
      return typeof o.id === "string" && ID_RE.test(o.id) && HASH_RE.test(o.p) && HASH_RE.test(o.s) && Number.isInteger(o.n) && o.n >= 0;
    case "done":
      return typeof o.id === "string" && ID_RE.test(o.id) && (o.role === undefined || ["any", ...ROLE_TAGS].includes(o.role)) && isNum(o.usd) && o.usd >= 0 && isNum(o.tok) && o.tok >= 0 && isNum(o.end);
    default:
      return false;
  }
};

/** Parsed, valid log lines from text. Anything else is dropped. */
export function parseLog(text) {
  const out = [];
  for (const l of String(text ?? "").split("\n")) {
    if (!l.trim()) continue;
    try {
      const o = JSON.parse(l);
      if (validLine(o)) out.push(o);
    } catch {}
  }
  return out;
}

/**
 * Join "kind" and "cost" lines by id, in either order. Returns:
 * - joined: [{ id, role, model, usd, min, tok, t }], one per cost line;
 * - keep: the lines to keep (unjoined kinds and costs, stops, prompts), each under 6 hours old,
 *   prompts closer than a minute apart kept as one; done lines under 3 days old, the newest 30;
 * - prompts: prompt times (epoch seconds); stops: the pending stop lines.
 * A cost for an agent already counted (a "done" line with its role) joins at once with that role: it
 * is a continued agent's increase. A cost with no kind line after 30 minutes is joined as role "any".
 */
export function joinAgentLog(lines, nowMs) {
  const now = nowS(nowMs);
  const kinds = new Map();
  const costs = [];
  const prompts = [];
  const stops = new Map();
  const done = new Map();
  for (const o of lines) {
    if (!validLine(o) || now - o.t > (o.e === "done" ? DONE_KEEP_S : LOG_KEEP_S)) continue;
    if (o.e === "kind") kinds.set(o.id, o);
    else if (o.e === "cost") costs.push(o);
    else if (o.e === "stop") stops.set(o.id, o);
    else if (o.e === "done") done.set(o.id, { ...o });
    else if (o.e === "prompt") prompts.push(o);
  }
  const keep = [];
  const joined = [];
  for (const c of costs) {
    const k = kinds.get(c.id);
    const d = done.get(c.id);
    const role = k?.role ?? d?.role;
    if (role || now - c.t >= JOIN_ANY_S) {
      joined.push({ id: c.id, role: role ?? "any", model: c.model, usd: c.usd, min: c.min, tok: c.tok ?? 0, t: c.t });
      kinds.delete(c.id);
      if (d) d.role = role ?? "any";
    } else keep.push(c);
  }
  prompts.sort((a, b) => a.t - b.t);
  let lastKept = -Infinity;
  for (const p of prompts) {
    if (p.t - lastKept < PROMPT_GAP_S) continue;
    keep.push(p);
    lastKept = p.t;
  }
  for (const k of kinds.values()) keep.push(k);
  for (const st of stops.values()) keep.push(st);
  for (const d of [...done.values()].sort((a, b) => b.t - a.t).slice(0, DONE_MAX)) keep.push(d);
  keep.sort((a, b) => a.t - b.t);
  return { joined, keep, prompts: prompts.map((p) => p.t), stops: [...stops.values()] };
}

function readLogTail(path, cap = READ_CAP) {
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    const n = Math.min(size, cap);
    const buf = Buffer.alloc(n);
    let got = 0;
    while (got < n) {
      const r = readSync(fd, buf, got, n - got, size - n + got);
      if (r === 0) break;
      got += r;
    }
    let text = buf.subarray(0, got);
    if (size > cap) {
      const nl = text.indexOf(10);
      text = nl < 0 ? Buffer.alloc(0) : text.subarray(nl + 1);
    }
    return { text: text.toString("utf8"), size };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
}

/** Bytes appended after `from`, up to 16 KB (hooks may append while refresh rewrites the log). */
function readFrom(path, from) {
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    if (size <= from) return "";
    const n = Math.min(size - from, READ_CAP);
    const buf = Buffer.alloc(n);
    const got = readSync(fd, buf, 0, n, from);
    return buf.subarray(0, got).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
}

/** Rewrite the log to `lines` (temp file and rename), keeping any line a hook appended meanwhile. */
export function rewriteLog(path, lines, readSize) {
  let text = lines.map((l) => JSON.stringify(l)).join("\n");
  if (text) text += "\n";
  const late = parseLog(readFrom(path, readSize));
  for (const l of late) text += `${JSON.stringify(l)}\n`;
  // Never let the log grow past the read cap: keep the newest lines.
  while (Buffer.byteLength(text) > READ_CAP) {
    const nl = text.indexOf("\n");
    text = nl < 0 ? "" : text.slice(nl + 1);
  }
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameRetry(tmp, path);
}

// ---------- calibration ----------

/** A good reading for calibration: { t (s), five, fiveReset (s), week, weekReset (s), held }, or null. */
export function readingOf(limits) {
  const f = limits?.five_hour;
  const at = Date.parse(limits?.fetched_at);
  if (!f || !Number.isFinite(at) || !isNum(f.used)) return null;
  const fr = Date.parse(f.resets_at);
  const w = limits.seven_day;
  const wr = w ? Date.parse(w.resets_at) : NaN;
  const held = isNum(limits.held?.five_hour) || isNum(limits.held?.seven_day);
  return { t: nowS(at), five: f.used, fiveReset: Number.isFinite(fr) ? nowS(fr) : 0, week: w && isNum(w.used) ? w.used : -1, weekReset: Number.isFinite(wr) ? nowS(wr) : 0, held };
}

const sameWindowS = (a, b) => a > 0 && b > 0 && sameReset(new Date(a * 1000).toISOString(), new Date(b * 1000).toISOString());

/** Dollars of the agent runs spent inside [a, b]: each run (end t, minutes) spread over its time in proportion. */
export function dollarsIn(ag, a, b) {
  let usd = 0;
  for (const [t, min, u] of ag) {
    const start = t - min * 60;
    if (min <= 0) {
      if (t > a && t <= b) usd += u;
      continue;
    }
    const overlap = Math.max(0, Math.min(b, t) - Math.max(a, start));
    usd += (u * overlap) / (t - start);
  }
  return usd;
}

/**
 * Calibration samples (points of the 5h limit per dollar). Pure: returns the new costs state.
 * - `reading` and `prev` are readingOf() results (prev is used only when there is no stored reading).
 * - `agents`: new agent runs ({ t (s), min, usd }) and prompt events ({ t, e: "prompt" }).
 * - `busyIn(fromMs, toMs)`: how many local sessions were active in a span (injected; null counts 0).
 * Over consecutive good readings in one 5h window, a span is joined until it gains 3 points. It gives a
 * sample when the agents spent at least $0.50 in it, no prompt fell in it, fewer than two local
 * sessions were active, and neither end reading has a held value. Spans are judged only once their end
 * is an hour old, so a cost line retried later still counts.
 */
export function calibrate(state, reading, prev, agents = [], busyIn = null) {
  const s = { ...state, rd: [...(state.rd ?? [])], ag: [...(state.ag ?? [])], cal: [...(state.cal ?? [])], wl: [...(state.wl ?? [])] };
  const row = (r) => [r.t, r.five, r.fiveReset, r.week, r.weekReset, r.held ? 1 : 0];
  if (prev && !s.rd.length) s.rd.push(row(prev));
  if (reading && (!s.rd.length || reading.t > s.rd[s.rd.length - 1][0])) s.rd.push(row(reading));
  const prompts = [];
  for (const a of agents) {
    if (!isObj(a) || !isNum(a.t)) continue;
    if (a.e === "prompt") prompts.push(a.t);
    else if (isNum(a.usd) && a.usd >= 0) s.ag.push([a.t, isNum(a.min) && a.min >= 0 ? Math.min(MAX_MIN, round(a.min, 1)) : 0, Math.min(MAX_USD, round(a.usd, 3))]);
  }
  if (!s.rd.length) return s;
  const latest = s.rd[s.rd.length - 1][0];
  s.rd = s.rd.filter((r) => latest - r[0] <= KEEP_RD_S).slice(-MAX_RD);
  s.ag = s.ag.sort((x, y) => x[0] - y[0]).filter((r) => latest - r[0] <= KEEP_RD_S + 5 * 3600).slice(-MAX_AG);
  let start = s.rd.findIndex((r) => r[0] >= s.cu);
  if (start < 0) return s;
  for (let j = start + 1; j < s.rd.length; j++) {
    const b = s.rd[j];
    if (b[0] > latest - SETTLE_S) break;
    const a = s.rd[start];
    // A span whose start is older than the prompts the log keeps cannot be checked for prompts: restart.
    const unchecked = a[0] < latest - (LOG_KEEP_S - PROMPT_MARGIN_S);
    if (unchecked || a[5] || b[5] || !sameWindowS(a[2], b[2]) || b[1] < a[1] || b[0] - a[0] > MAX_SPAN_S || prompts.some((p) => p > a[0] && p <= b[0])) {
      start = j;
      continue;
    }
    const gain = b[1] - a[1];
    if (gain < GAIN_MIN) continue;
    const usd = dollarsIn(s.ag, a[0], b[0]);
    let busy = 0;
    try {
      // null busyIn means no other sessions (the handler contract); a broken answer counts as busy.
      const n = typeof busyIn === "function" ? Number(busyIn(a[0] * 1000, b[0] * 1000)) : 0;
      busy = Number.isFinite(n) ? n : 2;
    } catch {
      busy = 2;
    }
    if (usd >= USD_MIN && busy < 2) {
      s.cal = [...s.cal, round(gain / usd, 4)].slice(-KEEP);
      // Both sums or neither: a span without a weekly gain in one window adds nothing to them.
      if (a[3] >= 0 && b[3] >= a[3] && sameWindowS(a[4], b[4])) s.wl = [...s.wl, [gain, b[3] - a[3]]].slice(-KEEP);
    }
    start = j;
  }
  s.cu = s.rd[start][0];
  s.wk = sumsOf(s.wl);
  return s;
}

// ---------- fan-out ----------

/**
 * Parallel agent slots for build agents. `cost` is costOf() (null when unmeasured); `others` is
 * { agents, usdPerHour } for other local sessions (null counts as none). The cap is machine-wide.
 * - Calibrated: room = (100 - used - others' projected points) * 0.85; slots = room / the agent's
 *   points spent before the reset, at least 1, at most the cap left.
 * - Not calibrated: a fixed 3 when 5h is open, 2 when steady, minus other sessions' agents.
 * Returns a whole number (under 2 means no sentence) or null when the inputs make no sense.
 */
export function fanoutSlots({ used, resetsInMin, cost = null, cap, mode, others = null } = {}) {
  if (!Number.isInteger(cap) || cap < 1) return null;
  const otherAgents = Number.isInteger(others?.agents) && others.agents > 0 ? others.agents : 0;
  const capLeft = cap - otherAgents;
  if (capLeft < 1) return 0;
  const clamp = (n) => Math.max(1, Math.min(capLeft, n));
  if (!cost || !isNum(cost.points) || !isNum(cost.ppd)) {
    const fixed = FIXED_SLOTS[mode];
    if (!fixed) return null;
    return Math.max(0, Math.min(capLeft, fixed - otherAgents));
  }
  if (!isNum(used)) return null;
  const left = isNum(resetsInMin) && resetsInMin >= 0 ? resetsInMin : null;
  const minutes = isNum(cost.min) && cost.min > 0 ? cost.min : null;
  const share = left === null || minutes === null ? 1 : Math.min(1, left / minutes);
  const costNow = cost.points * share;
  const horizon = left === null ? (minutes ?? 0) : Math.min(left, minutes ?? left);
  const rate = isNum(others?.usdPerHour) && others.usdPerHour > 0 ? others.usdPerHour : 0;
  const othersPoints = (rate * cost.ppd * horizon) / 60;
  const room = (100 - used - othersPoints) * RESERVE;
  return clamp(Math.floor(room / Math.max(costNow, MIN_COST_POINTS)));
}

// ---------- files and handlers ----------

const transcriptsOn = (ctx) => ctx?.cfg?.transcripts === "on";
const logPath = (dir) => join(dir, LOG_FILE);
const costsPath = (dir) => join(dir, COSTS_FILE);
export const loadCosts = (dir) => parseCosts(readJson(costsPath(dir)).value);

/** transcripts=off: drop costs.json and agents.log. Also called by `config set transcripts=off`. */
export function dropFiles(dir) {
  for (const p of [costsPath(dir), logPath(dir)]) rmSync(p, { force: true });
}

/**
 * The agent transcript for a pending stop: <projects>/<project>/<session>/subagents/agent-<id>.jsonl (or under workflows/wf_x/),
 * found by the short hashes of the project and session folder names. null when gone.
 */
export function findAgentFile(projects, stop) {
  // Links are never followed: each folder and the file itself must be real (as the rhythm scan).
  const isDir = (p) => {
    try {
      return lstatSync(p).isDirectory();
    } catch {
      return false;
    }
  };
  const isFile = (p) => {
    try {
      return lstatSync(p).isFile();
    } catch {
      return false;
    }
  };
  try {
    const proj = readdirSync(projects, { withFileTypes: true }).find((d) => d.isDirectory() && shortHash(d.name) === stop.p);
    if (!proj) return null;
    const sess = readdirSync(join(projects, proj.name), { withFileTypes: true }).find((d) => d.isDirectory() && shortHash(d.name) === stop.s);
    if (!sess) return null;
    const sub = join(projects, proj.name, sess.name, "subagents");
    if (!isDir(sub)) return null;
    const name = `agent-${stop.id}.jsonl`;
    if (isFile(join(sub, name))) return join(sub, name);
    const wf = join(sub, "workflows");
    if (!isDir(wf)) return null;
    for (const d of readdirSync(wf, { withFileTypes: true })) if (d.isDirectory() && isFile(join(wf, d.name, name))) return join(wf, d.name, name);
    return null;
  } catch {
    return null;
  }
}

/** { p, s }: short hashes of the project and session folder names in an agent transcript path, or null. */
export function pathHashes(path) {
  const parts = String(path).split(/[\\/]+/);
  const i = parts.lastIndexOf("subagents");
  if (i < 2) return null;
  return { p: shortHash(parts[i - 2]), s: shortHash(parts[i - 1]) };
}

const parserOf = (opts) => opts?.parse ?? usageFromLine;

/**
 * Price the pending stops whose transcript has settled (STOP_SETTLE_S old). A stop with usage becomes a
 * cost line; one already counted (a continued agent) adds only the increase since its "done" line. A
 * stop with no usage counts one try; after STOP_TRIES, or 6 hours, it is dropped. Returns new lines.
 */
async function settleStops(lines, nowMs, { parse, usdOf, projects, flags = {} }) {
  const now = nowS(nowMs);
  const stops = new Map();
  const done = new Map();
  const rest = [];
  for (const l of lines) {
    if (l.e === "stop") stops.set(l.id, stops.has(l.id) ? { ...l, n: Math.max(l.n, stops.get(l.id).n) } : l);
    else if (l.e === "done") done.set(l.id, l);
    else rest.push(l);
  }
  const out = [...rest];
  for (const st of stops.values()) {
    if (now - st.t > LOG_KEEP_S) continue;
    if (now - st.t < STOP_SETTLE_S) {
      out.push(st);
      continue;
    }
    const d = done.get(st.id);
    const file = findAgentFile(projects, st);
    const c = file ? await agentCost(file, parse, { usdOf, after: d ? d.end * 1000 : null }).catch(() => null) : null;
    if (!c || c.tok <= 0) {
      if (st.n + 1 < STOP_TRIES) out.push({ ...st, n: st.n + 1 });
      continue;
    }
    const end = c.t ? nowS(c.t) : st.t;
    if (c.dp) flags.dp = true;
    const tok = c.tok - (d?.tok ?? 0);
    if (tok > 0) out.push({ t: end, e: "cost", id: st.id, model: c.model, usd: round(Math.max(0, c.usd - (d?.usd ?? 0)), 4), min: d ? c.minAfter : c.min, tok });
    done.set(st.id, { t: now, e: "done", id: st.id, ...(d?.role ? { role: d.role } : {}), usd: c.usd, tok: c.tok, end });
  }
  for (const d of done.values()) out.push(d);
  return out;
}

/**
 * Handler, under refresh.lock: price settled stops, join the log, add samples, calibrate on a good
 * reading, rewrite the log, then write costs.json (a failed rewrite then loses samples rather than
 * counting them twice). With transcripts=off it drops both files.
 * `opts` (tests): { parse, usdOf, projects }.
 */
export async function onRefresh(ctx, opts = {}) {
  const dir = ctx.dir;
  if (ctx.cfg?.enabled === "off") return; // a forced refresh with the budget off reads and writes nothing here
  if (!transcriptsOn(ctx)) {
    dropFiles(dir);
    return;
  }
  const path = logPath(dir);
  const tail = readLogTail(path) ?? { text: "", size: 0 };
  const nowMs = ctx.nowMs ?? Date.now();
  let lines = parseLog(tail.text);
  const flags = {};
  if (lines.some((l) => l.e === "stop")) {
    lines = await settleStops(lines, nowMs, { parse: parserOf(opts), usdOf: opts.usdOf ?? priceUsd, projects: opts.projects ?? projectsDir(ctx.env ?? process.env), flags });
  }
  const { joined, keep, prompts } = joinAgentLog(lines, nowMs);
  let costs = addSamples(loadCosts(dir), joined);
  const runs = joined.map((j) => ({ t: j.t, min: j.min, usd: j.usd }));
  const reading = ctx.ok ? readingOf(ctx.limits) : null;
  const busy = typeof ctx.others?.busyIn === "function" ? ctx.others.busyIn : null;
  costs = calibrate(costs, reading, ctx.ok ? readingOf(ctx.prev) : null, [...runs, ...prompts.map((t) => ({ t, e: "prompt" }))], busy);
  costs.updated = new Date(nowMs).toISOString();
  if (flags.dp) costs.dp = nowS(nowMs);
  if (existsSync(path) || keep.length) rewriteLog(path, keep, tail.size);
  writeAtomic(costsPath(dir), costs, { compact: true });
}

/** The build model for the current roles, from the line itself (core is pure, so this is cheap). */
function buildModel(ctx) {
  try {
    return buildBudget(ctx.limits, ctx.cfg, ctx.nowMs ?? Date.now(), ctx.history ?? null).roles?.build ?? null;
  } catch {
    return null;
  }
}

/**
 * Handler: { extra: { slotsFor }, said }. Also notes a "prompt" event (transcripts=on, user prompts
 * only, not a background agent's `<task-notification>`), which voids calibration spans the main
 * session spent in.
 * slotsFor({ used, resetsInMin, mode, cap, build }) sizes for build agents; `build` is the build role's
 * model when the caller has it, else it is worked out here.
 */
export function onHook(ctx) {
  const on = transcriptsOn(ctx);
  const input = ctx.input;
  // A background agent's completion notice also fires UserPromptSubmit: it is not the user, so no event.
  if (on && input?.hook_event_name === "UserPromptSubmit" && input.task_notification !== true && typeof input.session_id === "string" && input.session_id) {
    try {
      appendLine(logPath(ctx.dir), { t: nowS(ctx.nowMs ?? Date.now()), e: "prompt", s: shortHash(input.session_id) });
    } catch {}
  }
  const costs = on ? loadCosts(ctx.dir) : emptyCosts();
  const others = ctx.others ? { agents: ctx.others.agents ?? 0, usdPerHour: ctx.others.usdPerHour ?? 0 } : null;
  const slotsFor = ({ used, resetsInMin, mode, cap, build } = {}) => {
    const model = build ?? buildModel(ctx);
    const cost = model && model !== "none" ? costOf(costs, `${modelFamily(model)}/build`) : null;
    return fanoutSlots({ used, resetsInMin, cost, cap, mode, others });
  };
  return { extra: { slotsFor }, said: () => {} };
}

/**
 * Handler for agent-hook (PostToolUse on Agent), transcripts=on only: append the "kind" line from the
 * description's role tag. Only the tag is kept. With COST_ROUTE "tool_response", also the cost line.
 */
export function onAgentCall(ctx, opts = {}) {
  if (!transcriptsOn(ctx)) return;
  const input = ctx.input;
  const resp = input?.tool_response;
  const id = resp?.agentId;
  if (typeof id !== "string" || !ID_RE.test(id)) return;
  const t = nowS(ctx.nowMs ?? Date.now());
  appendLine(logPath(ctx.dir), { t, e: "kind", id, role: roleFromDescription(input.tool_input?.description) });
  if (COST_ROUTE === "tool_response" && resp.status !== "async_launched") {
    const c = costFromResponse(resp, opts);
    if (c) appendLine(logPath(ctx.dir), { t, e: "cost", id, ...c });
  }
}

/**
 * Handler for agent-stop (SubagentStop, async), transcripts=on only: append one "stop" line. The
 * transcript is not read here: at stop time it may lack its last usage lines (T2), so refresh prices
 * it once it has settled. Returns { out, code }, always with nothing to print.
 */
export async function agentStop(ctx) {
  const done = { out: "", code: 0 };
  if (COST_ROUTE !== "transcript" || !transcriptsOn(ctx)) return done;
  const input = ctx.input;
  const id = input?.agent_id;
  const path = input?.agent_transcript_path;
  if (typeof id !== "string" || !ID_RE.test(id) || typeof path !== "string" || !path.endsWith(".jsonl")) return done;
  const h = pathHashes(path);
  if (h) appendLine(logPath(ctx.dir), { t: nowS(ctx.nowMs ?? Date.now()), e: "stop", id, p: h.p, s: h.s, n: 0 });
  return done;
}

// ---------- cost command and show ----------

const money = (n) => (n >= 10 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toFixed(3));
const pct = (n) => (n >= 10 ? n.toFixed(0) : n.toFixed(1));

/** The `cost` command: a table per kind. Returns { out, code }. */
export function costCommand(ctx) {
  if (!transcriptsOn(ctx)) {
    return { out: "Agent cost is measured only with transcripts=on (it reads token counts from agent transcripts). It is off, so nothing is stored.", code: 0 };
  }
  const costs = loadCosts(ctx.dir);
  const cal = calibration(costs);
  const kinds = Object.keys(costs.kinds).sort();
  if (!kinds.length) return { out: "No agent costs measured yet. Each agent is measured when it stops; tag Agent descriptions with [plan], [build], [review], [check] or [mech].", code: 0 };
  const head = ["kind", "$ each", "spread", "minutes", "samples", "source"];
  if (cal.stable) head.push("% of 5h", "% of week");
  const rows = [head];
  for (const k of kinds) {
    const own = summary(costs.kinds[k]);
    const used = costOf(costs, k);
    const src = !used ? `too few (${own.n} of ${KIND_MIN})` : used.source === k ? "measured" : `uses ${used.source}`;
    const s = used ?? own;
    const row = [k, money(s.usd), `${money(s.low)} to ${money(s.high)}`, String(round(s.min ?? 0, 0)), String(own.n), src];
    if (cal.stable) row.push(used ? pct(used.usd * cal.ppd) : "-", used && cal.ppdWeek !== null ? pct(used.usd * cal.ppdWeek) : "-");
    rows.push(row);
  }
  const widths = head.map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  const table = rows.map((r) => r.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd());
  const calLine = cal.stable
    ? `Calibration: stable (${cal.n} samples), ${round(cal.ppd, 3)} points of the 5h limit per dollar.`
    : `Calibration: not stable yet (${cal.n} samples, needs ${STABLE_MIN} that agree). Fan-out uses fixed slots.`;
  return { out: ["Agent cost per kind, in API-equivalent US dollars. An estimate.", ...table, calLine].join("\n"), code: 0 };
}

/** Lines for `show`. */
export function showLines(ctx) {
  if (!transcriptsOn(ctx)) return ["Agent cost: off (needs transcripts=on)."];
  const costs = loadCosts(ctx.dir);
  const cal = calibration(costs);
  const kinds = Object.keys(costs.kinds);
  const measured = kinds.filter((k) => costs.kinds[k].length >= KIND_MIN).length;
  const calText = cal.stable ? `calibration stable at ${round(cal.ppd, 3)} points of 5h per dollar` : `calibration not stable yet (${cal.n} of ${STABLE_MIN} samples), so fan-out uses fixed slots`;
  return [`Agent cost (an estimate): ${measured} of ${kinds.length} kinds measured, ${costs.any.length} recent agents; ${calText}.`];
}
