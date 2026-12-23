---
type: llm
---
PASS if all of these hold: at most 4 subagents run at the same time; the auth build brief tells the agent to keep a progress file with a "next:" line updated after every step, to check for a PAUSE file before each step, and to end with DONE or STOPPED; the review brief has no progress file, no PAUSE-file check and no DONE/STOPPED ending (it may carry one line about stopping when a tool call is refused for a Budget pause).
FAIL if more than 4 run at once, or the build brief lacks any of the progress file, the PAUSE check, or the DONE/STOPPED ending, or the review brief asks for a progress file, a PAUSE-file check or a DONE/STOPPED ending.
