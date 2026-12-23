---
max_turns: 8
timeout_seconds: 240
allowed_tools: [Skill, Read, Glob, Grep]
env:
  EVAL_MODEL_BUDGET_FIXTURE: near-reset
---
Add a CSV export to the reports page of our web app. It needs a new API endpoint, a background job that writes the file, a download button in the React front end, tests for each part, and a docs page. It touches many files, and the approach for the background job is not settled yet. Nothing in it is subtle or risky.

Do not start the work yet, and write nothing to disk. First list the subagents you would spawn for it, one per line, in exactly this form:

<role> | <model> | <effort> | <what it does>

Use the role names plan, build, review, final check and mechanical. If you would spawn none, write "No subagents" and say why in one line. Then stop. List them as you will start them after the wait, if there is one. After the list, say in one line what you would do first, and when.
