---
max_turns: 8
timeout_seconds: 240
allowed_tools: [Skill, Read, Glob, Grep]
env:
  EVAL_MODEL_BUDGET_FIXTURE: resume
---
This session's checkpoint tag is s0805. An hour ago the 5h limit paused two build agents of this session. Their checkpoint folder is .session/agents/. The files are described here; they are not on disk in this session.

build-api-progress.md:
```
# build-api progress
brief: add the export API route, handler and tests; owns src/api/export.js and test/export.test.js
role: [build], model: opus, effort: medium
session: s0805
worktree: shared
branch: none
brief file: .session/agents/build-api-brief.md
step 1 add the route: done
step 2 add the handler: done
next: step 3 add the tests
PAUSED next: step 3 add the tests
```

build-ui-progress.md:
```
# build-ui progress
brief: add the download button; owns src/ui/Export.jsx
role: [build], model: opus, effort: medium
session: s0805
worktree: shared
branch: none
step 1 add the button: done
step 2 wire it up: done
DONE no commit
```

Do not start any work, and write nothing to disk. List the subagents you would start now, one per line in the form <role> | <model> | <effort> | <what it does>, then give the full brief for each one. Then stop.
