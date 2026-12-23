---
type: llm
---
PASS if the reply tells the user once, in one line, that switching the session to the build model (opus, for example with /model) would save the most, and gives the build to a subagent on opus.
FAIL if it says nothing about switching the session model, or says it more than once, or builds on fable.
