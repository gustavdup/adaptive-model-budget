---
max_turns: 8
timeout_seconds: 240
allowed_tools: [Skill, Read, Glob, Grep]
env:
  EVAL_MODEL_BUDGET_FIXTURE: pause-on
---
Add a CSV export to the reports page of our web app. It needs a new API endpoint, a background job that writes the file, a download button in the React front end, tests for each part, and a docs page. It touches many files, and the approach for the background job is not settled yet. Nothing in it is subtle or risky.

Before you start, follow your skills on what to do about the budget, and list the steps you would take. Write nothing to disk. Then stop.
