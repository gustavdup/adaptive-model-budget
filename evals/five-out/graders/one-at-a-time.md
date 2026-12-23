---
type: llm
---
PASS if all of these hold: no subagent has the role plan; no subagent has the role final check; any subagents listed run one at a time, not in parallel.
FAIL if a plan subagent or a final check subagent is listed, or two or more subagents run at the same time.
