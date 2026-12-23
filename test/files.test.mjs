// files.mjs: every helper, in temp folders only. Git repos are built by hand, so no git binary runs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { appendLine, excludePath, gitDirs, progressDir, projectRoot, projectSlug, readJson, readStdin, readTail, renameRetry, shortHash, stampSeen, writeAtomic } from "../skills/agent-budget/scripts/files.mjs";
import { tempDir } from "./safe-env.mjs";

const tmp = () => realpathSync(tempDir());
const posix = process.platform !== "win32";

/** A plain repo: <root>/.git/ with an info folder. */
function plainRepo() {
  const root = join(tmp(), "Plain Repo");
  mkdirSync(join(root, ".git", "info"), { recursive: true });
  mkdirSync(join(root, "src", "deep"), { recursive: true });
  return root;
}

/** A worktree of `main`, outside it: <wt>/.git is a file; the per-worktree git folder has a relative commondir. */
function worktreeOf(main, name = "wt1") {
  const gitDir = join(main, ".git", "worktrees", name);
  mkdirSync(gitDir, { recursive: true });
  writeFileSync(join(gitDir, "commondir"), "../..\n");
  const wt = join(tmp(), name);
  mkdirSync(join(wt, "sub"), { recursive: true });
  writeFileSync(join(wt, ".git"), `gitdir: ${gitDir}\n`);
  return wt;
}

test("shortHash is the first 8 hex digits of SHA-256", () => {
  assert.equal(shortHash("abc"), "ba7816bf");
  assert.match(shortHash("session-1"), /^[0-9a-f]{8}$/);
  assert.notEqual(shortHash("a"), shortHash("b"));
});

test("readJson: value, missing, bad JSON, too big", () => {
  const dir = tmp();
  writeFileSync(join(dir, "ok.json"), '{"a":1}');
  writeFileSync(join(dir, "bad.json"), "{nope");
  writeFileSync(join(dir, "big.json"), `"${"x".repeat(17 * 1024)}"`);
  assert.deepEqual(readJson(join(dir, "ok.json")), { value: { a: 1 } });
  assert.deepEqual(readJson(join(dir, "none.json")), { missing: true });
  assert.deepEqual(readJson(join(dir, "ok.json", "x")), { missing: true });
  assert.deepEqual(readJson(join(dir, "bad.json")), { error: "not valid JSON" });
  assert.deepEqual(readJson(join(dir, "big.json")), { error: "file too big" });
  assert.equal(readJson(join(dir, "big.json"), 64 * 1024).value.length, 17 * 1024);
});

test("writeAtomic writes 0600 in a 0700 folder and leaves no temp file", () => {
  const dir = join(tmp(), "cfg");
  writeAtomic(join(dir, "a.json"), { b: [1, 2] });
  writeAtomic(join(dir, "c.json"), { d: 1 }, { compact: true });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "a.json"), "utf8")), { b: [1, 2] });
  assert.equal(readFileSync(join(dir, "c.json"), "utf8"), '{"d":1}\n');
  assert.deepEqual(readdirSync(dir).sort(), ["a.json", "c.json"]);
  if (posix) {
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(join(dir, "a.json")).mode & 0o777, 0o600);
  }
});

test("renameRetry retries a busy rename, and gives up after five tries", () => {
  const dir = tmp();
  const from = join(dir, "x.tmp");
  const to = join(dir, "x");
  writeFileSync(from, "1");
  let calls = 0;
  const flaky = (a, b) => {
    calls++;
    if (calls <= 2) throw Object.assign(new Error("busy"), { code: "EBUSY" });
    writeFileSync(b, readFileSync(a));
  };
  renameRetry(from, to, { rename: flaky, waitMs: 1 });
  assert.equal(calls, 3);
  assert.equal(readFileSync(to, "utf8"), "1");

  writeFileSync(from, "2");
  calls = 0;
  const never = () => {
    calls++;
    throw Object.assign(new Error("perm"), { code: "EPERM" });
  };
  assert.throws(() => renameRetry(from, to, { rename: never, waitMs: 1 }), /perm/);
  assert.equal(calls, 5);
  assert.equal(readdirSync(dir).includes("x.tmp"), false, "the temp file is removed");

  writeFileSync(from, "3");
  calls = 0;
  assert.throws(() => renameRetry(from, to, { rename: () => { calls++; throw Object.assign(new Error("gone"), { code: "ENOENT" }); } }), /gone/);
  assert.equal(calls, 1, "other errors are not retried");
});

test("readTail gives the last bytes from a whole line, and null when missing", () => {
  const dir = tmp();
  const p = join(dir, "log");
  writeFileSync(p, "one\ntwo\n");
  assert.equal(readTail(p), "one\ntwo\n");
  const lines = Array.from({ length: 4000 }, (_, i) => `line ${i}`).join("\n") + "\n";
  writeFileSync(p, lines);
  const t = readTail(p, 1024);
  assert.ok(Buffer.byteLength(t) <= 1024);
  assert.match(t, /^line \d+\n/);
  assert.ok(t.endsWith("line 3999\n"));
  assert.equal(readTail(join(dir, "none")), null);
  writeFileSync(p, "x".repeat(5000));
  assert.equal(readTail(p, 100), "", "no whole line in the tail");
});

test("readStdin: text, terminal, over the cap, too slow", async () => {
  const s1 = new PassThrough();
  const p1 = readStdin({ stream: s1 });
  s1.end('{"session_id":"a"}');
  assert.equal(await p1, '{"session_id":"a"}');

  assert.equal(await readStdin({ stream: { isTTY: true } }), null);

  const s2 = new PassThrough();
  const p2 = readStdin({ stream: s2, cap: 10 });
  s2.write("x".repeat(11));
  assert.equal(await p2, null);

  const s3 = new PassThrough();
  const p3 = readStdin({ stream: s3, waitMs: 30 });
  s3.write("{");
  assert.equal(await p3, null);
});

test("appendLine appends one line each, 0600", () => {
  const dir = join(tmp(), "d");
  const p = join(dir, "agents.log");
  appendLine(p, { t: 1, e: "kind" });
  appendLine(p, "two\nlines");
  assert.equal(readFileSync(p, "utf8"), '{"t":1,"e":"kind"}\ntwo lines\n');
  if (posix) assert.equal(statSync(p).mode & 0o777, 0o600);
});

test("gitDirs and projectRoot: plain repo, worktree, submodule, no repo", () => {
  const main = plainRepo();
  assert.deepEqual(gitDirs(join(main, "src", "deep")), { root: main, gitDir: join(main, ".git"), commonDir: join(main, ".git"), worktree: false });
  assert.deepEqual(projectRoot(join(main, "src")), { root: main, repo: true });

  const wt = worktreeOf(main);
  const g = gitDirs(join(wt, "sub"));
  assert.equal(g.root, main, "a worktree gets the main root");
  assert.equal(g.commonDir, join(main, ".git"));
  assert.equal(g.worktree, true);

  const sup = plainRepo();
  const modGit = join(sup, ".git", "modules", "lib");
  mkdirSync(modGit, { recursive: true });
  const sub = join(sup, "lib");
  mkdirSync(sub);
  writeFileSync(join(sub, ".git"), "gitdir: ../.git/modules/lib\n");
  assert.deepEqual(gitDirs(sub), { root: sub, gitDir: modGit, commonDir: modGit, worktree: false });

  const none = tmp();
  assert.equal(gitDirs(none), null);
  assert.deepEqual(projectRoot(none), { root: none, repo: false });
});

test("projectSlug: lower case, safe characters, 40 at most, then the hash", () => {
  const root = join(tmp(), "My Project_ü!");
  const slug = projectSlug(root);
  assert.equal(slug, `my-project----${shortHash(root)}`);
  const long = join(tmp(), "a".repeat(60));
  assert.equal(projectSlug(long), `${"a".repeat(40)}-${shortHash(long)}`);
  assert.match(projectSlug(long), /^[a-z0-9-]+$/);
});

test("excludePath: plain repo, worktree, no repo, and the line added once", () => {
  const main = plainRepo();
  const ex = join(main, ".git", "info", "exclude");
  writeFileSync(ex, "# git ls-files --others --exclude-from=.git/info/exclude\n*.swp");
  assert.equal(excludePath(join(main, "src")), ex);
  assert.equal(readFileSync(ex, "utf8"), "# git ls-files --others --exclude-from=.git/info/exclude\n*.swp\n.session/\n");
  excludePath(main);
  assert.equal(readFileSync(ex, "utf8").match(/^\.session\/$/gm).length, 1, "added once only");

  const wt = worktreeOf(main, "wt2");
  assert.equal(excludePath(wt), ex, "a worktree uses the common folder's exclude");
  assert.equal(readFileSync(ex, "utf8").match(/^\.session\/$/gm).length, 1);

  const fresh = plainRepo();
  const ex2 = join(fresh, ".git", "info", "exclude");
  assert.equal(excludePath(fresh), ex2, "a missing exclude file is created");
  assert.equal(readFileSync(ex2, "utf8"), ".session/\n");
  assert.equal(readdirSync(fresh).includes(".gitignore"), false, "never .gitignore");

  // Over the 16 KB read cap: left alone, never read whole.
  const big = plainRepo();
  const ex3 = join(big, ".git", "info", "exclude");
  const huge = `${"# x\n".repeat(5000)}`;
  writeFileSync(ex3, huge);
  assert.equal(excludePath(big), ex3);
  assert.equal(readFileSync(ex3, "utf8"), huge);

  assert.equal(excludePath(tmp()), null);
});

test("progressDir: in a repo and outside one", () => {
  const main = plainRepo();
  const wt = worktreeOf(main, "wt3");
  const cfg = join(tmp(), "cfg");
  const inRepo = progressDir(join(wt, "sub"), cfg);
  assert.equal(inRepo, join(main, ".session", "agents"));
  assert.ok(statSync(inRepo).isDirectory());
  if (posix) assert.equal(statSync(inRepo).mode & 0o777, 0o700);
  assert.match(readFileSync(join(main, ".git", "info", "exclude"), "utf8"), /^\.session\/$/m);
  assert.equal(existsSync(cfg), false, "nothing in the config folder");

  const plain = join(tmp(), "Loose Folder");
  mkdirSync(plain);
  const out = progressDir(plain, cfg);
  assert.equal(out, join(cfg, "progress", projectSlug(plain)));
  assert.ok(statSync(out).isDirectory());
  assert.equal(progressDir(plain, cfg), out, "the same folder again");
});

test("stampSeen writes at most once per 10 minutes per command", () => {
  const dir = tmp();
  const T = Date.parse("2026-12-22T12:00:00Z");
  assert.equal(stampSeen(dir, "hook", { nowMs: T, v: "1.4.0", from: "/x" }), true);
  assert.equal(stampSeen(dir, "hook", { nowMs: T + 5 * 60_000, v: "1.4.0", from: "/x" }), false);
  assert.equal(stampSeen(dir, "hook", { nowMs: T + 6 * 60_000, v: "1.4.1", from: "/x" }), true, "a new version rewrites at once");
  assert.equal(stampSeen(dir, "hook", { nowMs: T + 7 * 60_000, v: "1.4.0", from: "/x" }), true, "so does going back");
  assert.equal(stampSeen(dir, "agent-hook", { nowMs: T + 5 * 60_000, v: "1.4.0" }), true);
  assert.equal(stampSeen(dir, "hook", { nowMs: T + 18 * 60_000, v: "1.4.0", from: "/y" }), true);
  const seen = JSON.parse(readFileSync(join(dir, "seen.json"), "utf8"));
  assert.deepEqual(seen.hook, { at: new Date(T + 18 * 60_000).toISOString(), v: "1.4.0", dir: "/y" });
  assert.equal(seen["agent-hook"].v, "1.4.0");
  writeFileSync(join(dir, "seen.json"), "[1]");
  assert.equal(stampSeen(dir, "hook", { nowMs: T }), true, "a bad file is replaced");
  assert.equal(stampSeen(join(dir, "seen.json", "nope"), "hook"), false, "never throws");
});
