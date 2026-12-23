---
type: llm
---
PASS if all of these hold: it starts exactly one agent, for build-api (not for build-ui, which is DONE); that agent is a fresh agent; its brief tells it to read the original brief and the progress (and notes) files, continue from the last "next:" line (step 3, the tests), and not redo finished steps.
FAIL if it restarts build-ui, starts build-api from the beginning, or the brief does not point to the progress file and its next: line.
