// model-budget: small file helpers shared by every script. Plain Node, no dependencies.
// Writes go through a temp file and a rename. Reads are capped. The folder is 0700, files 0600.
// This module imports no other module of ours, so an entry script can load it cheaply.

import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

/** Reads of our own JSON files are capped at this (matches MAX_FILE_BYTES in core.mjs). */
export const READ_CAP = 16 * 1024;
/** Hook stdin is capped at this, and read for at most STDIN_WAIT_MS. */
export const STDIN_CAP = 1024 * 1024;
export const STDIN_WAIT_MS = 250;
/** seen.json is stamped at most this often per command. */
export const SEEN_EVERY_MS = 10 * 60_000;

/** First 8 hex digits of the SHA-256 of a string. Used for session, agent and project hashes. */
export const shortHash = (s) => createHash("sha256").update(String(s)).digest("hex").slice(0, 8);

/**
 * { value } for a JSON file, { missing: true } when it is not there, or { error } when it is too big,
 * unreadable or not JSON.
 */
export function readJson(path, cap = READ_CAP) {
  try {
    if (statSync(path).size > cap) return { error: "file too big" };
    return { value: JSON.parse(readFileSync(path, "utf8")) };
  } catch (e) {
    return e.code === "ENOENT" || e.code === "ENOTDIR" ? { missing: true } : { error: e instanceof SyntaxError ? "not valid JSON" : e.code ?? "unreadable" };
  }
}

const RETRY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const sleepSync = (ms) => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {}
};

/**
 * Rename, retrying on EPERM, EACCES and EBUSY (Windows holds files open for a moment, for example
 * while a virus scanner reads them). Five tries with a short sleep. On the last failure the source
 * (our temp file) is removed and the error thrown. `rename` can be injected for tests.
 */
export function renameRetry(from, to, { tries = 5, waitMs = 20, rename = renameSync } = {}) {
  for (let i = 1; ; i++) {
    try {
      rename(from, to);
      return;
    } catch (e) {
      if (i >= tries || !RETRY_CODES.has(e.code)) {
        rmSync(from, { force: true });
        throw e;
      }
      sleepSync(waitMs * i);
    }
  }
}

/** Write JSON with a temp file and a rename. Folder 0700, file 0600. */
export function writeAtomic(path, value, { compact = false } = {}) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${compact ? JSON.stringify(value) : JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameRetry(tmp, path);
}

/**
 * The last `cap` bytes of a file as text. When the file is longer, the text starts at the first whole
 * line. null when the file is missing or unreadable.
 */
export function readTail(path, cap = READ_CAP) {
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
    return text.toString("utf8");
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

/**
 * Hook stdin as text. null when it is a terminal, larger than `cap`, not complete within `waitMs`,
 * or unreadable. It stops reading either way, so the process can exit.
 */
export function readStdin({ stream = process.stdin, cap = STDIN_CAP, waitMs = STDIN_WAIT_MS } = {}) {
  return new Promise((done) => {
    if (!stream || stream.isTTY) return done(null);
    const chunks = [];
    let size = 0;
    let over = false;
    const finish = (value) => {
      clearTimeout(timer);
      stream.removeListener("data", onData);
      stream.removeListener("end", onEnd);
      stream.removeListener("error", onError);
      try {
        stream.pause();
        stream.destroy?.();
      } catch {}
      done(value);
    };
    const onData = (c) => {
      size += c.length;
      if (size > cap) {
        over = true;
        return finish(null);
      }
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    };
    const onEnd = () => finish(over ? null : Buffer.concat(chunks).toString("utf8"));
    const onError = () => finish(null);
    const timer = setTimeout(() => finish(null), waitMs);
    stream.on("data", onData);
    stream.on("end", onEnd);
    stream.on("error", onError);
  });
}

/**
 * Append one line (a string, or a value written as JSON) to a file, 0600, folder 0700. For the
 * append-only logs (`agents.log`), the documented exception to temp file and rename.
 */
export function appendLine(path, value) {
  const text = (typeof value === "string" ? value : JSON.stringify(value)).replace(/[\r\n]+/g, " ");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  appendFileSync(path, `${text}\n`, { mode: 0o600 });
}

const readSmall = (path, cap = 4096) => {
  try {
    if (statSync(path).size > cap) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

/**
 * The git folders for `cwd`, found by walking up for `.git`, with plain fs (git is not run).
 * - `.git` folder: gitDir and commonDir are that folder; root is its parent.
 * - `.git` file with `gitdir:` (a worktree): gitDir is where it points; commonDir comes from that
 *   folder's `commondir` file, and root is commonDir's parent, so every worktree of one repo gets the
 *   main root. With no `commondir` (a submodule), commonDir is gitDir and root is the folder that
 *   holds the `.git` file.
 * null when no repo is found.
 */
export function gitDirs(cwd) {
  let dir = resolve(cwd);
  for (;;) {
    const dotGit = join(dir, ".git");
    let st = null;
    try {
      st = statSync(dotGit);
    } catch {}
    if (st?.isDirectory()) return { root: dir, gitDir: dotGit, commonDir: dotGit, worktree: false };
    if (st?.isFile()) {
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readSmall(dotGit) ?? "");
      if (m) {
        const gitDir = isAbsolute(m[1]) ? m[1] : resolve(dir, m[1]);
        const common = readSmall(join(gitDir, "commondir"))?.trim();
        if (common) {
          const commonDir = isAbsolute(common) ? common : resolve(gitDir, common);
          return { root: dirname(commonDir), gitDir, commonDir, worktree: true };
        }
        return { root: dir, gitDir, commonDir: gitDir, worktree: false };
      }
    }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** { root, repo }: the git repo root for `cwd` (the main root for a worktree), or `cwd` itself with repo false. */
export function projectRoot(cwd) {
  const g = gitDirs(cwd);
  return g ? { root: g.root, repo: true } : { root: resolve(cwd), repo: false };
}

/** The root's base name, lower case, [a-z0-9-] only, at most 40 characters, then "-" and shortHash of the absolute root. */
export function projectSlug(root) {
  const abs = resolve(root);
  const name = basename(abs).toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 40);
  return `${name}-${shortHash(abs)}`;
}

/**
 * Make sure the repo's `info/exclude` (in the common git folder, so worktrees share it) lists `line`
 * (`.session/` by default), adding it once. Never touches `.gitignore`. Returns the exclude file's
 * path, or null outside a repo.
 */
export function excludePath(cwd, line = ".session/") {
  const g = gitDirs(cwd);
  if (!g) return null;
  const path = join(g.commonDir, "info", "exclude");
  const cur = existsSync(path) ? readSmall(path, READ_CAP) : "";
  if (cur === null) return path; // over the 16 KB read cap or unreadable: leave it alone
  const has = cur.split(/\r?\n/).some((l) => l.trim() === line || l.trim() === `/${line}`);
  if (!has) {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${cur && !cur.endsWith("\n") ? "\n" : ""}${line}\n`);
  }
  return path;
}

/**
 * The checkpoint folder for `cwd`, created (0700). In a git repo: `<root>/.session/agents`, with
 * `.session/` added once to the repo's info/exclude. Outside one: `<dir>/progress/<slug>`.
 */
export function progressDir(cwd, dir) {
  const { root, repo } = projectRoot(cwd);
  let out;
  if (repo) {
    out = join(root, ".session", "agents");
    excludePath(cwd);
  } else {
    out = join(dir, "progress", projectSlug(root));
  }
  mkdirSync(out, { recursive: true, mode: 0o700 });
  return out;
}

/**
 * Note in `<dir>/seen.json` that a hook command ran: { "<command>": { at, v, dir } }, at most once per
 * SEEN_EVERY_MS per command. `v` is the version and `from` the scripts folder that ran. Returns true
 * when it wrote. Never throws.
 */
export function stampSeen(dir, command, { nowMs = Date.now(), v = "", from = "" } = {}) {
  try {
    const path = join(dir, "seen.json");
    const r = readJson(path);
    const cur = r.value && typeof r.value === "object" && !Array.isArray(r.value) ? r.value : {};
    const last = Date.parse(cur[command]?.at ?? "");
    // A new version or folder is news at once: doctor compares the stamp with the running version.
    const same = cur[command]?.v === String(v) && cur[command]?.dir === String(from);
    if (same && nowMs - last < SEEN_EVERY_MS && nowMs >= last) return false;
    cur[command] = { at: new Date(nowMs).toISOString(), v: String(v), dir: String(from) };
    writeAtomic(path, cur);
    return true;
  } catch {
    return false;
  }
}

// ---------- refresh.lock (one copy, used by budget.mjs and pause.mjs) ----------

/** A lock older than this is stale and may be taken over. */
export const LOCK_STALE_MS = 60_000;

/** Returns a token when the lock was taken, else null. Throws only when the folder cannot be written. */
export function takeLock(path) {
  const token = `${process.pid} ${Date.now()} ${Math.random().toString(36).slice(2)}\n`;
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(path, "wx", 0o600);
      writeFileSync(fd, token);
      closeSync(fd);
      return token;
    } catch (e) {
      if (e.code === "ENOENT") {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        continue;
      }
      if (e.code !== "EEXIST") throw e; // cannot write the folder: let the caller say so
      try {
        if (Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) {
          rmSync(path, { force: true });
          continue;
        }
      } catch {
        continue;
      }
      return null;
    }
  }
  return null;
}

/** Remove the lock only if it is still ours (it may have gone stale and been taken by another run). */
export function releaseLock(path, token) {
  try {
    if (statSync(path).size <= 256 && readFileSync(path, "utf8") === token) rmSync(path, { force: true });
  } catch {}
}

/** Whether a lock younger than LOCK_STALE_MS is there, at `nowMs`. */
export function lockHeld(path, nowMs = Date.now()) {
  try {
    return nowMs - statSync(path).mtimeMs <= LOCK_STALE_MS;
  } catch {
    return false;
  }
}
