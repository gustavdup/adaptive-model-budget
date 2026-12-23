# Changelog

## 1.4.0

On by default: the `Parallel agents` sentence, the pause question near the 5-hour limit, checkpoints for long subagents (files in the repo's `.session/agents/`, hidden through `.git/info/exclude`) and the session heartbeat. Opt-in as before: transcript reads (and with them agent cost), session records, early compaction and the background job. Every hook fails open. The only network use is still the usage check.

### New

- **Fan-out sizing.** When there is room, the line says how many subagents may run at once, for example `Parallel agents: up to 4.` It shows only with a fresh reading, the 5-hour and weekly limits both open or steady, and no 5-hour advice. With no such sentence, Claude runs one subagent at a time. New setting `fanout` (1 to 12, default 6): the most at once on this machine, shared by every local session.
- **Measured cost per agent kind** (with `transcripts=on`). When a subagent finishes, the plugin reads that agent's transcript for model ids and token counts and prices them in API-equivalent US dollars. Over time it learns how many points of the 5-hour limit a dollar uses, and fan-out then uses that. Until then it uses fixed numbers: 3 while the 5-hour limit is open, 2 while it is steady. The new `cost` command shows the table.
- **Price table.** A built-in table of API-equivalent prices, dated and updated by hand at each release. Fast mode and Haiku 5.5's long-prompt price are costed at the base price.
- **Checkpoints for long subagents.** Large builds, fan-outs of three or more and long agents get a short checkpoint rule in their brief: a progress file with a `next:` line, a notes file, a `PAUSE` check, and `DONE` or `STOPPED` at the end. So work can carry on after any stop. In a git repo the files go in `<repo root>/.session/agents/`, hidden through `.git/info/exclude` (never `.gitignore`). Outside a repo they go in `~/.config/model-budget/progress/`. Agent descriptions start with a role tag, such as `[build]`.
- **Pause near the 5-hour limit.** New settings `limit_auto_pause` (`ask`, `on` or `off`, default `ask`) and `limit_auto_pause_at` (80 to 99, default 95). With `ask`, Claude asks you once, with the time, whether to pause the subagents until the reset. A no, or no answer, lets them run. A paused subagent's commands and file changes are refused with a reason telling it to save and stop, and it has 6 more such calls or 3 minutes to do so. Reads are not refused. Your main session is never paused. It needs two readings at the level, and never starts within 20 minutes of the reset.
- **Resume after the reset.** Claude can set a one-shot wake-up at the time on the line. On your next prompt the line says the limit has reset (for up to 7 days, once per project). At session start, unfinished checkpoints are counted and Claude is told where they are. A new session waits before it takes over another session's checkpoints: until that session is gone and the files have been still for 2 hours. Tell Claude to resume them if you do not want to wait.
- **Session records** (opt-in, `records=on`, then `records init` per project). Keeps `RESUME.md`, `session-state.md` and `decisions.md` in the project's `.session/`. The line nudges Claude to update them about 10 points before compaction. After a compaction, about 8,000 characters of the records are given back. Record files tracked by git are never read back. Setup can offer early compaction at 75 % for one project, in its `.claude/settings.local.json`. New `session-records` skill.
- **Other sessions on this machine.** Each hook leaves a heartbeat in `sessions.json`: hashes and times only, never a path or text. The line notes other active sessions, for example `2 other sessions, 3 agents running.` Their agents count against the shared `fanout` cap. With `transcripts=on` their spend rate is taken into account too. This is on whenever the budget is on. Other devices and cloud sessions are still seen only through the account-wide %.
- **`/model-budget:budget-doctor`.** A read-only health check: Node, the platform, the `claude` command, when each hook last ran, versions, the job, the last reading, locks, file modes, settings, pause, records, cost data, the price table and other sessions. `doctor --check` also runs one live usage check.
- **Windows.** The plugin now runs on Windows: it finds `claude` through `PATHEXT` and npm shims, and the tests run on Windows, Linux and macOS in CI. There is no background job on Windows; the hook keeps the reading fresh while you work.
- **New commands.** `cost`, `pause on|off`, `progress-dir`, `records init|status` and `doctor [--check]`.
- **Skill evals.** `npm run eval` checks that Claude follows the line, with fixed test lines built by the real code. Each case is a real model call; evals are not part of `npm test`.

### Changed

- **Hooks start `node` directly**, with no shell, through one entry script that always exits 0. `node` must be on the PATH Claude Code starts with; on Windows a real `node.exe`. Without it every hook fails quietly, so there is no line and no pause; `doctor` points to it. Tested on Claude Code 2.1.301.
- **Five more hooks**: subagent start and stop, session start, before a compaction, and the gate before Bash and file-changing calls.
- **`transcripts=on` reads more.** It still reads only the time, token counts and model id of each reply, never text. Each reply is now weighed by its API-equivalent price. Besides the daily rhythm scan, it now also reads each finished agent's transcript for its cost, and at each usage check the last part of up to 12 recently changed transcripts, other sessions' included, for their spend rate. `transcripts=off` also deletes the agent cost files.
- **`records=on` reads the session's own transcript** (its last 256 KB, token counts only) to know how full the context is.
- **Transcript scan fixes.** Streamed replies are counted at their final numbers, not their first. Advisor and fallback calls inside a reply are counted. Workflow agent files are found. Synthetic lines are skipped.
- **Failed checks.** One failed check shows on the line for 10 minutes, two in a row for an hour, and three or more at any age, with how old the newest is.
- **`check` and `refresh`** now print the hook's line, with the pause, fan-out and other-session sentences. Their other-session count includes the current session.
- **`show`** lists the new settings, the pause and agent cost.

### Fixed

- **Security: exact pre-approved commands.** In 1.3.0 the skills pre-approved commands with a `*` pattern, so a command such as `node -e <code> .../agent-budget/scripts/budget.mjs show` also matched and could run any code with no prompt. Every skill now pre-approves only whole, exact commands that name the script through `${CLAUDE_SKILL_DIR}` or `${CLAUDE_PLUGIN_ROOT}`, with no wildcard. Commands with free arguments, such as `config set`, now get Claude Code's own prompt. `uninstall --yes` was never pre-approved and still is not.
- **No more rescaling after a plan change.** 1.3.0 rescaled the stored history when it saw a big drop, which could go wrong after a wipe or an odd answer. Now a confirmed drop to 80 % or less of the last reading in the same week only marks the week, and the heavy and quiet day check pauses for the rest of it.
- **The line could reach 600 characters and end in "…"** with several paced windows and failed checks. As a last step, the line now leaves out the "on pace for" notes, so it is no longer cut off.
- **`enabled=off` now stops the background job's checks too.** Since 1.3.0 the job still started a usage check every 15 minutes while the budget was off. A forced `refresh` by hand still checks.
- **`config set`** works when the settings file is not an object, and refuses, saving nothing, a change that would not take effect.
- **People who prompt rarely** now hear about a usage check that keeps failing (see Failed checks above).

### Known costs

- After a plan upgrade, older weeks are not rescaled. For a few weeks, days may read as quiet (most of all when the upgrade also moved the weekly reset), and "enough left" seldom shows, because your biggest 4-hour block on record still comes from the old plan. Both are on the safe side.
- A paused agent's `PAUSE` file is written through a temp file in its checkpoint folder. If the gate is killed at that moment, a `PAUSE.<number>.tmp` file can stay there. It is harmless; delete it by hand.
- If 1.3.0 rescaled your history wrongly (after a wipe or an odd answer), the scaled-down weeks stay until they age out, up to 6 weeks. To start a clean record, delete `~/.config/model-budget/history.json`.

## Earlier versions

See the git history (`git log`) for 1.3.0 and earlier.
