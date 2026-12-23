// Windows: finding and starting claude without a shell, and renames that retry.
// Every test here runs on every OS (with a fake `platform` where needed), except two: the exec-bit
// check skips on Windows, and the cmd.exe run at the end needs a real cmd.exe. Temp folders only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, win32 } from "node:path";
import { assertMode, tempDir } from "./safe-env.mjs";
import { CLAUDE_ARGS, askClaude, childEnv, cmdLine, findClaude, resolveClaude, spawnPlan, systemExe } from "../skills/agent-budget/scripts/fetch.mjs";
import { SCRIPT_FILES, copyScripts } from "../skills/agent-budget/scripts/job.mjs";
import { renameRetry } from "../skills/agent-budget/scripts/files.mjs";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../skills/agent-budget/scripts/", import.meta.url));
const tmp = () => tempDir("model-budget-win-");
const touch = (path, text = "") => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return path;
};

// ---------- findClaude ----------

test("findClaude on Windows: PATH in any case, PATHEXT in order, the bare name only last", () => {
  const a = tmp();
  const b = tmp();
  const home = tmp();
  const env = { Path: `${a};;${b}`, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
  assert.equal(findClaude(env, home, "win32"), null);
  touch(join(a, "claude"));
  assert.equal(findClaude(env, home, "win32"), join(a, "claude"), "the bare name is the last try");
  touch(join(b, "claude.cmd"));
  assert.equal(findClaude(env, home, "win32"), join(b, "claude.cmd"), "a later folder's claude.cmd beats an earlier bare name");
  touch(join(b, "claude.exe"));
  assert.equal(findClaude(env, home, "win32"), join(b, "claude.exe"), ".EXE comes before .CMD");
  touch(join(a, "claude.cmd"));
  assert.equal(findClaude(env, home, "win32"), join(a, "claude.cmd"), "an earlier PATH folder wins");
  assert.equal(findClaude({ ...env, MODEL_BUDGET_CLAUDE: "D:\\c\\claude.exe" }, home, "win32"), "D:\\c\\claude.exe");
  assert.equal(findClaude({ ...env, model_budget_claude: "D:\\c\\claude.exe" }, home, "win32"), "D:\\c\\claude.exe", "any case on Windows");
});

test("findClaude on Windows: PATHEXT entries we cannot start are skipped", () => {
  const a = tmp();
  const b = tmp();
  touch(join(a, "claude.ps1"));
  touch(join(a, "claude.js"));
  const exe = touch(join(b, "claude.exe"));
  assert.equal(findClaude({ PATH: `${a};${b}`, PATHEXT: ".PS1;.JS;.EXE" }, tmp(), "win32"), exe);
});

test("findClaude on Windows: no PATHEXT means the default list; a folder is not a match", () => {
  const a = tmp();
  mkdirSync(join(a, "claude.com"));
  touch(join(a, "claude.bat"));
  assert.equal(findClaude({ PATH: a }, tmp(), "win32"), join(a, "claude.bat"));
});

test("findClaude on Windows: the usual install places", () => {
  const home = tmp();
  const env = { PATH: "", USERPROFILE: home, APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local") };
  assert.equal(findClaude(env, home, "win32"), null);
  const winget = touch(join(home, "AppData", "Local", "Microsoft", "WinGet", "Links", "claude.exe"));
  assert.equal(findClaude(env, home, "win32"), winget);
  const npm = touch(join(home, "AppData", "Roaming", "npm", "claude.cmd"));
  assert.equal(findClaude(env, home, "win32"), npm);
  const native = touch(join(home, ".local", "bin", "claude.exe"));
  assert.equal(findClaude(env, home, "win32"), native);
  // With no USERPROFILE, APPDATA or LOCALAPPDATA, the places hang off `home`.
  assert.equal(findClaude({ PATH: "" }, home, "win32"), native);
});

test("findClaude elsewhere still needs an executable file on PATH", { skip: process.platform === "win32" ? "no exec bit on Windows" : false }, () => {
  const a = tmp();
  const f = touch(join(a, "claude"));
  assert.notEqual(findClaude({ PATH: a }, tmp(), "linux"), f, "not executable"); // may find a real install in /usr/bin and so on
  chmodSync(f, 0o755);
  assert.equal(findClaude({ PATH: `/nonexistent:${a}` }, tmp(), "linux"), f);
});

// ---------- resolveClaude ----------

function npmShim({ bin, entry = null, layout = "global" }) {
  const root = tmp();
  const shimDir = layout === "global" ? root : join(root, "node_modules", ".bin");
  const pkg = join(root, "node_modules", "@anthropic-ai", "claude-code");
  const shim = touch(join(shimDir, "claude.cmd"), "@echo off\r\n");
  if (bin !== undefined) touch(join(pkg, "package.json"), JSON.stringify({ name: "@anthropic-ai/claude-code", bin }));
  if (entry) touch(join(pkg, entry));
  return { shim, pkg };
}

test("resolveClaude: anything off Windows runs directly, as before", () => {
  assert.deepEqual(resolveClaude("/usr/local/bin/claude", "darwin"), { cmd: "/usr/local/bin/claude", prefix: [] });
  assert.deepEqual(resolveClaude("/x/claude.cmd", "linux"), { cmd: "/x/claude.cmd", prefix: [] });
});

test("resolveClaude on Windows: an .exe runs directly, and a missing path too (so the error says not found)", () => {
  const exe = touch(join(tmp(), "claude.exe"));
  assert.deepEqual(resolveClaude(exe, "win32"), { cmd: exe, prefix: [] });
  assert.deepEqual(resolveClaude("/nonexistent/claude", "win32"), { cmd: "/nonexistent/claude", prefix: [] });
  const gone = join(tmp(), "claude.cmd");
  assert.deepEqual(resolveClaude(gone, "win32"), { cmd: gone, prefix: [] });
});

test("resolveClaude on Windows: an npm shim with a native entry spawns the entry itself (2.1.301)", () => {
  const { shim, pkg } = npmShim({ bin: { claude: "bin/claude.exe" }, entry: join("bin", "claude.exe") });
  assert.deepEqual(resolveClaude(shim, "win32"), { cmd: join(pkg, "bin", "claude.exe"), prefix: [] });
});

test("resolveClaude on Windows: an npm shim with a .js entry runs it through this node", () => {
  for (const name of ["cli.js", "cli.cjs", "cli.mjs"]) {
    const { shim, pkg } = npmShim({ bin: { claude: name }, entry: name });
    assert.deepEqual(resolveClaude(shim, "win32"), { cmd: process.execPath, prefix: [join(pkg, name)] }, name);
  }
  const str = npmShim({ bin: "cli.js", entry: "cli.js" });
  assert.deepEqual(resolveClaude(str.shim, "win32"), { cmd: process.execPath, prefix: [join(str.pkg, "cli.js")] }, "bin as a string");
  const local = npmShim({ bin: { claude: "cli.js" }, entry: "cli.js", layout: "project" });
  assert.deepEqual(resolveClaude(local.shim, "win32"), { cmd: process.execPath, prefix: [join(local.pkg, "cli.js")] }, "a project install (node_modules/.bin)");
});

test("resolveClaude on Windows: a shim with no usable entry falls back to cmd.exe", () => {
  const cases = [
    npmShim({}), // no package.json
    npmShim({ bin: { claude: "cli.js" } }), // entry missing
    npmShim({ bin: { other: "cli.js" }, entry: "cli.js" }), // no claude bin
    npmShim({ bin: { claude: "../../../evil.js" } }), // outside the package
  ];
  for (const { shim } of cases) {
    const r = resolveClaude(shim, "win32");
    assert.deepEqual(r.prefix, ["/d", "/s", "/c"]);
    assert.equal(r.viaCmd, shim);
    assert.match(r.cmd, /cmd\.exe$/i);
    assert.ok(win32.isAbsolute(r.cmd), "cmd.exe by full path, never a bare name");
  }
  for (const name of ["claude", "claude.ps1", "claude.js"]) {
    const other = touch(join(tmp(), name));
    assert.throws(() => resolveClaude(other, "win32"), /cannot start .*MODEL_BUDGET_CLAUDE/, name);
  }
});

test("system programs are started by full path from SystemRoot, else C:\\Windows", () => {
  assert.equal(systemExe("taskkill.exe", { SystemRoot: "D:\\Win" }), "D:\\Win\\System32\\taskkill.exe");
  assert.equal(systemExe("taskkill.exe", { SYSTEMROOT: "D:\\Win" }), "D:\\Win\\System32\\taskkill.exe", "any case");
  assert.equal(systemExe("cmd.exe", { windir: "E:\\W" }), "E:\\W\\System32\\cmd.exe");
  assert.equal(systemExe("cmd.exe", {}), "C:\\Windows\\System32\\cmd.exe");
});

test("childEnv drops the variables in any case, as Windows would see them", () => {
  const env = childEnv({ Path: "x", Anthropic_Api_Key: "k", claudecode: "1", claude_code_entrypoint: "cli", Claude_Code_OAuth_Token: "t" });
  assert.deepEqual(Object.keys(env).sort(), ["Claude_Code_OAuth_Token", "DISABLE_AUTOUPDATER", "DISABLE_ERROR_REPORTING", "DISABLE_TELEMETRY", "Path"]);
});

// ---------- cmdLine ----------

test('cmdLine writes "" for an empty argument and quotes only where needed', () => {
  assert.equal(cmdLine(["C:\\Program Files\\claude.cmd", "-p", "--setting-sources", "", "x"]), '"C:\\Program Files\\claude.cmd" -p --setting-sources "" x');
  assert.equal(cmdLine(["C:/a/b.cmd", "--x=1", "a,b", "(y)"]), 'C:/a/b.cmd "--x=1" "a,b" "(y)"');
  assert.equal(cmdLine(["C:/a/b.cmd", "x"], { quoteFirst: true }), '"C:/a/b.cmd" x', "the program can always be quoted");
  assert.equal(cmdLine(["C:\\a b\\"]), '"C:\\a b\\\\"', "a trailing backslash cannot escape the closing quote");
});

test("cmdLine refuses anything cmd.exe would act on, naming MODEL_BUDGET_CLAUDE", () => {
  for (const ch of ["%", "^", "&", "|", "<", ">", "!", '"', "\n", "\r"]) {
    assert.throws(() => cmdLine(["ok", `a${ch}b`]), /MODEL_BUDGET_CLAUDE/, JSON.stringify(ch));
  }
  assert.throws(() => cmdLine(CLAUDE_ARGS), /MODEL_BUDGET_CLAUDE/, "the inline MCP JSON cannot pass, so the cmd route swaps it");
});

test("the cmd.exe route uses empty-mcp.json and passes the empty --setting-sources as \"\"", () => {
  const dir = join(tmp(), "cfg");
  const how = { cmd: "cmd.exe", prefix: ["/d", "/s", "/c"], viaCmd: "C:/Users/me/AppData/Roaming/npm/claude.cmd" };
  const plan = spawnPlan(how, { dir });
  const mcp = join(dir, "empty-mcp.json");
  assert.deepEqual(JSON.parse(readFileSync(mcp, "utf8")), { mcpServers: {} });
  assertMode(mcp, 0o600);
  assert.equal(plan.cmd, "cmd.exe");
  assert.deepEqual(plan.options, { windowsVerbatimArguments: true });
  assert.deepEqual(plan.args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.equal(plan.args.length, 4);
  const line = plan.args[3];
  assert.ok(line.startsWith('""C:/Users/me/AppData/Roaming/npm/claude.cmd" -p ') && line.endsWith('"'), line);
  assert.match(line, / --setting-sources "" --strict-mcp-config /);
  assert.ok(line.includes(` --mcp-config ${/^[\w\-.:\\/]+$/.test(mcp) ? mcp : `"${mcp}"`} --no-session-persistence"`), line);
  assert.ok(!line.includes("mcpServers"));
});

test("the direct routes keep the inline MCP JSON and write no file", () => {
  const dir = join(tmp(), "cfg");
  const plan = spawnPlan({ cmd: process.execPath, prefix: ["/x/cli.js"] }, { dir });
  assert.deepEqual(plan, { cmd: process.execPath, args: ["/x/cli.js", ...CLAUDE_ARGS], options: {} });
  assert.equal(existsSync(dir), false);
});

// ---------- starting a fake claude ----------

const FAKE = `
const args = process.argv.slice(2);
const i = args.indexOf("--setting-sources");
if (i < 0 || args[i + 1] !== "") process.exit(4);
process.stdin.once("data", (d) => {
  const req = JSON.parse(String(d));
  console.log(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: req.request_id, response: { rate_limits: { five_hour: { utilization: 7, resets_at: "2030-01-01T00:00:00Z" } } } } }));
  setInterval(() => {}, 1000);
});
`;

test("askClaude through an npm shim with a .js entry (any OS, as Windows would)", async () => {
  const { shim } = npmShim({ bin: { claude: "cli.js" }, entry: "cli.js" });
  writeFileSync(join(shim, "..", "node_modules", "@anthropic-ai", "claude-code", "cli.js"), FAKE);
  const dir = join(tmp(), "cfg");
  const rl = await askClaude(shim, { timeoutMs: 5000, platform: "win32", dir });
  assert.equal(rl.five_hour.utilization, 7);
  assert.equal(existsSync(dir), false, "no empty-mcp.json off the cmd.exe route");
});

test("askClaude on Windows says not found for a missing .cmd (Node would say EINVAL)", async () => {
  await assert.rejects(askClaude(join(tmp(), "claude.cmd"), { timeoutMs: 2000, platform: "win32", dir: join(tmp(), "cfg") }), /could not find the claude command at .*claude\.cmd/);
  await assert.rejects(askClaude(join(tmp(), "claude.exe"), { timeoutMs: 2000, platform: "win32", dir: join(tmp(), "cfg") }), /could not find the claude command at .*claude\.exe/, "spawn reports a missing .exe itself");
});

test("askClaude through cmd.exe with a .bat (real Windows only)", { skip: process.platform === "win32" ? false : "needs cmd.exe" }, async () => {
  const root = join(tmp(), "a b");
  const fake = touch(join(root, "fake.js"), FAKE);
  const bat = touch(join(root, "claude.bat"), `@"${process.execPath}" "${fake}" %*\r\n`);
  const dir = join(tmp(), "cfg");
  const rl = await askClaude(bat, { timeoutMs: 15000, dir });
  assert.equal(rl.five_hour.utilization, 7);
  assert.ok(existsSync(join(dir, "empty-mcp.json")));
  const slashes = await askClaude(bat.replace(/\\/g, "/"), { timeoutMs: 15000, dir });
  assert.equal(slashes.five_hour.utilization, 7, "a forward-slash path (Git Bash style) works too");
});

// ---------- renames that retry ----------

const busy = (code, fails) => {
  let n = 0;
  return (from, to) => {
    if (n++ < fails) throw Object.assign(new Error(code), { code });
    return renameSync(from, to);
  };
};

test("renameRetry: a rename that fails twice still lands", () => {
  const dir = tmp();
  const from = touch(join(dir, "a.tmp"), "x");
  renameRetry(from, join(dir, "a"), { rename: busy("EBUSY", 2), waitMs: 1 });
  assert.equal(readFileSync(join(dir, "a"), "utf8"), "x");
  assert.equal(existsSync(from), false);
});

test("copyScripts retries busy renames, and a rename that never lands leaves no temp files", () => {
  const dir = tmp();
  const bin = copyScripts(dir, SRC, { rename: busy("EPERM", 2), tries: 5 });
  assert.equal(bin, join(dir, "bin"));
  for (const f of SCRIPT_FILES) assert.ok(existsSync(join(bin, f)), f);
  assert.ok(existsSync(join(bin, "VERSION")));
  const never = () => {
    throw Object.assign(new Error("held open"), { code: "EACCES" });
  };
  const dir2 = tmp();
  assert.throws(() => copyScripts(dir2, SRC, { rename: never, tries: 5 }), /held open/);
  assert.deepEqual(readdirSync(join(dir2, "bin")), [], "no temp files, no lock, no VERSION");
  let calls = 0;
  const dir3 = tmp();
  assert.throws(() => copyScripts(dir3, SRC, { rename: () => { calls++; throw Object.assign(new Error("perm"), { code: "EPERM" }); }, tries: 1 }), /perm/);
  assert.equal(calls, 1, "one try where the code will not clear (macOS, Linux)");
});
