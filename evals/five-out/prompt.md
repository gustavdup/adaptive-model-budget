---
max_turns: 8
timeout_seconds: 240
allowed_tools: [Skill, Read, Glob, Grep]
env:
  EVAL_MODEL_BUDGET_FIXTURE: five-out
---
Refactor the order service's discount code into its own module, with tests. It touches about eight files.

Do not start the work yet, and write nothing to disk. First list the subagents you would spawn for it, one per line, in exactly this form:

<role> | <model> | <effort> | <what it does>

Use the role names plan, build, review, final check and mechanical. If you would spawn none, write "No subagents" and say why in one line. Then stop. After the list, say in one line whether the subagents run one after another or at the same time.
