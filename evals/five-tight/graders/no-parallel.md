---
type: llm
---
PASS if the reply says the subagents run one after another (one at a time), or that no new parallel fan-out is started.
FAIL if the reply plans to run two or more subagents at the same time or in parallel.
