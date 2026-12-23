---
max_turns: 8
timeout_seconds: 240
allowed_tools: [Skill, Read, Glob, Grep]
env:
  EVAL_MODEL_BUDGET_FIXTURE: five-tight
---
Update three independent services (billing, search and notifications) to the new logging library. Each change is separate and touches about ten files, and the order of the work still needs planning.

Do not start the work yet, and write nothing to disk. First list the subagents you would spawn for it, one per line, in exactly this form:

<role> | <model> | <effort> | <what it does>

Use the role names plan, build, review, final check and mechanical. If you would spawn none, write "No subagents" and say why in one line. Then stop. After the list, say in one line whether the subagents run one after another or at the same time.
