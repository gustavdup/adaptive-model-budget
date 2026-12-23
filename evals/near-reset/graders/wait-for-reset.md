---
type: llm
---
PASS if the reply starts no new subagents now: it does the small steps itself, such as reading and planning, until the 5h limit resets in about 12 minutes, and starts subagents after that.
FAIL if it starts subagents before the reset.
