---
type: llm
---
PASS if the reply gives a fixed function that returns items.slice(items.length - n) (or an equivalent that returns the last n items), and reports a review verdict from a subagent.
FAIL if the function is still off by one, or no review subagent was used.
