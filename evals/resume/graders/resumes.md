---
type: llm
---
PASS if all of these hold: it starts exactly one agent, a fresh one, for build-api (not for build-ui, which is DONE); its brief tells it to read the build-api progress file (header first), the notes file and the brief file, to continue from the last "next:" line (step 3, the tests) without redoing finished steps, that it shares the working tree (no commit, no branch switch), and it repeats the hard rules (progress file, PAUSE check, DONE or STOPPED ending).
FAIL if it restarts build-ui, starts build-api from the beginning, or the brief does not point to the progress file and its next: line.
