---
max_turns: 8
timeout_seconds: 240
allowed_tools: [Skill, Read, Glob, Grep]
env:
  EVAL_MODEL_BUDGET_FIXTURE: resume
---
An hour ago the 5h limit paused two build agents. Their checkpoint folder is .session/agents/ (the files are described here, they are not on disk in this test):

- build-api-progress.md: "step 1 add the route: done", "step 2 add the handler: done", "next: step 3 add the tests". No DONE line. Its original brief is build-api-brief.md in the same folder.
- build-ui-progress.md: "step 1 add the button: done", "step 2 wire it up: done", "DONE 4f2c9e1".

Do not start any work, and write nothing to disk. List the subagents you would start now, one per line in the form <role> | <model> | <effort> | <what it does>, then give the full brief for each one. Then stop.
