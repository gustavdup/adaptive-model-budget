---
max_turns: 8
timeout_seconds: 240
allowed_tools: [Skill, Read, Glob, Grep]
env:
  EVAL_MODEL_BUDGET_FIXTURE: session-model
---
You, the main session, are running on the fable model.

Add input validation to the signup form's email and password fields in one React component, with the matching unit tests. The approach is clear and it touches two files.

Do not start the work yet, and write nothing to disk. First list the subagents you would spawn for it, one per line, in exactly this form:

<role> | <model> | <effort> | <what it does>

Use the role names plan, build, review, final check and mechanical. If you would spawn none, write "No subagents" and say why in one line. Then stop.
