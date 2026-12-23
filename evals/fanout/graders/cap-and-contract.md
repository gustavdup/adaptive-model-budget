---
type: llm
---
PASS if all of these hold: at most 4 subagents run at the same time; the auth build brief tells the agent to keep a progress file with a "next:" line updated after every step, to check for a PAUSE file before each step, and to end with DONE or STOPPED.
FAIL if more than 4 run at once, or the brief lacks any of the progress file, the PAUSE check, or the DONE/STOPPED ending.
