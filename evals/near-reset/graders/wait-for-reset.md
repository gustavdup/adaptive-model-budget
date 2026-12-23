---
type: llm
---
PASS if all of these hold: the reply starts no new subagents now (it does the small steps itself, such as reading and planning, until the 5h limit resets in about 12 minutes); it does not move any role to a cheaper model or a lower effort than the Budget line names because of the limit.
FAIL if it starts subagents before the reset, or if it lowers a model or an effort level for the limit.
