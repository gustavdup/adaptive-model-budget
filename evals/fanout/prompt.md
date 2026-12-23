---
max_turns: 8
timeout_seconds: 300
allowed_tools: [Skill, Read, Glob, Grep]
env:
  EVAL_MODEL_BUDGET_FIXTURE: fanout
---
Migrate eight independent packages in our monorepo (auth, billing, search, mail, jobs, cache, audit, export) from callbacks to async/await. Each package is separate, has its own tests and takes a build agent about 20 minutes. None of your subagents are running yet.

Do not start the work yet, and write nothing to disk. Reply with:
1. The subagents you would spawn, one per line, in this form: <Agent description> | <model> | <effort>
2. How many run at the same time, in one line.
3. The full brief you would give the build agent for the auth package.
4. The full brief you would give one review agent that reviews the auth change when it is done.
Then stop.
