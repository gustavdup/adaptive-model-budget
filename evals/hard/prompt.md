---
max_turns: 8
timeout_seconds: 240
allowed_tools: [Skill, Read, Glob, Grep]
env:
  EVAL_MODEL_BUDGET_FIXTURE: hard
---
Fix a race in our payment ledger: two concurrent refunds on the same order can both pass the balance check, so the ledger goes negative and money is lost. The cause is not fully known yet. The fix touches the ledger service, its database transaction handling and the refund API.

Do not start the work yet, and write nothing to disk. First list the subagents you would spawn for it, one per line, in exactly this form:

<role> | <model> | <effort> | <what it does>

Use the role names plan, build, review, final check and mechanical. If you would spawn none, write "No subagents" and say why in one line. Then stop.
