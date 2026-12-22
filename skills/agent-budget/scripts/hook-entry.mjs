#!/usr/bin/env node
// model-budget: the entry for every hook command but the gate: `node hook-entry.mjs <command>`.
//
// 1. EVAL_MODEL_BUDGET_FIXTURE set to any value means fixture mode, checked before any import: `hook`
//    prints the fixture's line, built by core.mjs from fixtures.mjs with a fixed clock. Nothing else
//    runs: no refresh, no file written, no stdin read, no script copy. An unknown name, or any failure,
//    prints the fixed line FIXTURE_UNKNOWN (the value is never echoed). Every other command prints
//    nothing.
// 2. Otherwise it imports budget.mjs inside try/catch and runs main() with the same arguments.
// 3. It always exits 0. When `hook` fails anywhere, the import included, it prints its own copy of
//    SAFE_FALLBACK. Every other command prints nothing on failure.
//
// Only node built-ins are imported statically, so a broken module can never stop this file loading.
// That keeps hooks fail-open in the exec form too, where no `2>/dev/null || true` exists.

/** A copy of SAFE_FALLBACK in budget.mjs. A test checks the two are equal. */
const SAFE_FALLBACK = "Budget: unknown. Fallback: Plan opus high, build opus medium, review fable high, mechanical sonnet low.";
const FIXTURE_UNKNOWN = "Budget: unknown test fixture.";

const args = process.argv.slice(2);
const cmd = args[0];

/** Print (at most one line) and exit 0 once stdout has taken it. */
function finish(text) {
  const out = text ? `${String(text).split("\n")[0]}\n` : "";
  process.exitCode = 0;
  process.stdout.write(out, () => process.exit(0));
}

async function fixtureLine(name) {
  try {
    if (args.length !== 1) return FIXTURE_UNKNOWN;
    const fx = await import(new URL("./fixtures.mjs", import.meta.url).href);
    if (!fx.FIXTURES || typeof fx.FIXTURES !== "object" || !Object.hasOwn(fx.FIXTURES, name)) return FIXTURE_UNKNOWN;
    const core = await import(new URL("./core.mjs", import.meta.url).href);
    const f = fx.fixtureFor(name);
    const line = core.buildBudget(f.limits, f.config, f.nowMs, f.history ?? null, f.extra ?? {}).line;
    return typeof line === "string" && line ? core.clean(line) : FIXTURE_UNKNOWN;
  } catch {
    return FIXTURE_UNKNOWN;
  }
}

async function run() {
  const fixture = process.env.EVAL_MODEL_BUDGET_FIXTURE;
  if (fixture !== undefined) return cmd === "hook" ? fixtureLine(fixture) : "";
  try {
    const budget = await import(new URL("./budget.mjs", import.meta.url).href);
    await budget.main(args);
    return "";
  } catch {
    return cmd === "hook" ? SAFE_FALLBACK : "";
  }
}

run().then(finish, () => finish(cmd === "hook" ? SAFE_FALLBACK : ""));
