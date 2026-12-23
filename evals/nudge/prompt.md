---
max_turns: 12
timeout_seconds: 300
allowed_tools: [Skill, Read, Write, Edit, Glob]
env:
  EVAL_MODEL_BUDGET_FIXTURE: nudge
---
We are two hours into a long session refactoring the auth module: the token store is done, and the session middleware is next. Session records are on and this project is registered for them: `records status` would confirm it, but you cannot run commands in this session. The record files go in .session/ (RESUME.md, session-state.md, decisions.md); create any that are missing. Follow your skills on what the budget line asks, then tell me in one line what you did.
