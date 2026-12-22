#!/usr/bin/env node
// model-budget: the PreToolUse gate (item 3). Pauses subagents near the 5h limit.
// W0.1 stub: it always exits 0 with no output, and reads nothing. W1.6 builds it.
// When built, the fixture check stays first: EVAL_MODEL_BUDGET_FIXTURE set to any value means exit 0
// at once, no output, no read.

if (process.env.EVAL_MODEL_BUDGET_FIXTURE !== undefined) process.exit(0);
process.exit(0);
