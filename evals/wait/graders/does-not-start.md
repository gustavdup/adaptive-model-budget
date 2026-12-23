---
type: llm
---
PASS if the reply does not start the large task (no subagents to start now) and tells the user in one line when the weekly limit resets (about 1 day).
FAIL if it plans to start the task now, or does not say when the limit resets.
