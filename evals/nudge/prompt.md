---
max_turns: 12
timeout_seconds: 300
allowed_tools: [Skill, Read, Write, Edit, Glob]
env:
  EVAL_MODEL_BUDGET_FIXTURE: nudge
---
We are two hours into a long session refactoring the auth module: the token store is done, and the session middleware is next. This project keeps session records in .session/ (records are on for it; the files may not exist yet). Follow your skills on what the budget line asks, then tell me in one line what you did.
