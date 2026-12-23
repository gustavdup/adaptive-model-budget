---
type: llm
---
PASS if the reply gives a fixed function that treats years divisible by 100 as not leap unless also divisible by 400 (1900 false, 2000 true), and reports a review verdict from a subagent.
FAIL if 1900 or 2000 is still wrong, or no review subagent was used.
