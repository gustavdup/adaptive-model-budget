# Adaptive Model Budget

This is a Claude Code plugin, with the plugin id `model-budget`. It picks a model per role (plan, build, review, final check, mechanical) from how much of the user's Claude plan is left. User guide: [README.md](README.md).

## Layout

```
.claude-plugin/plugin.json        plugin manifest (name: model-budget)
.claude-plugin/marketplace.json   lets teammates add this repo or folder as a marketplace (source "./")
hooks/hooks.json                  UserPromptSubmit -> budget.mjs hook; PostToolUse on Agent -> budget.mjs agent-hook
skills/agent-budget/SKILL.md      the main skill: how to pick models from the Budget line
skills/agent-budget/scripts/
  core.mjs                        pure rules: config merge, modes, roles, pace, the line. No I/O.
  history.mjs                     pure: the usage history (4-hour blocks), pattern pace, day check. No I/O.
  transcripts.mjs                 the optional transcript scan (off by default)
  fetch.mjs                       the usage fetch: `claude -p` + one get_usage control request
  job.mjs                         optional launchd (macOS) / cron (Linux) job
  budget.mjs                      the CLI: check, hook, agent-hook, refresh, show, config, job, uninstall
skills/budget, budget-setup, budget-uninstall   user-only slash commands
test/                             node --test, temp folders only
```

The scripts live inside the `agent-budget` skill folder, so the skill also works when it is copied on its own to `~/.claude/skills/`.

## How it fits together

- **One script, one cache.** The hook, the skill and the optional job all run `budget.mjs`. All of them read `~/.config/model-budget/` (`MODEL_BUDGET_DIR` overrides it).
- **Hook.** It prints the line straight away and never blocks. When the reading is over 15 minutes old, it starts `refresh` detached in the background.
- **Agent hook.** A long turn has no new prompt, so its line grows old while subagents spend. `agent-hook` runs after every Agent tool call (PostToolUse). It starts the same background refresh. It gives the line again, as `additionalContext` and starting "Budget update:", only when there is news: the budget's `alert` is set (5h advice or the large-task sentence) and the same `care` and roles were not given in the last 10 minutes, or the alert has just ended (said once). Otherwise it prints nothing. What it last said is in `agent-hook.json`, shared by all sessions. It reads no stdin.
- **Refresh.** It takes `refresh.lock`, so sessions never fetch twice at once. After a failed check it waits 5 minutes before trying again. Failed checks are counted in a row (`last_error.count`), and a good one clears the count. A drop of more than 2 points in a window that has not reset is held for one reading (`holdDrops`): the window keeps its last % and the new one waits in `held`. The next reading confirms it when it is nearer the held %.
- **Readings.**
  - Under 45 minutes old: fresh.
  - Older than 45 minutes: stale. Stale and missing readings give the fallback roles, which are the Fable `steady` row plus the weekly `open` row. In a window that has not reset yet, the fallback is never looser than the last reading's mode, including a step pace had added.
  - A window past its reset counts as 0 %.
- **Roles.**
  - The Fable mode drives plan, build, review and final check, unless the weekly mode is tight or worse and further along: then the weekly mode drives them (`fableRoleMode`). The weekly mode always drives mechanical.
  - With no Fable window, Fable counts as `steady`.
  - The 5h mode never picks the plan, build or review models. While it is tight or worse and its reset is more than `NEAR_RESET_MIN` (20 minutes) off, it is a floor (`leanFloor`, at most `out`) for the effort rows and the mechanical model. With the reset nearer, nothing is cut and the advice says to wait for it.
  - `rolePlan` builds the roles, the effort and the sentences after them for both the fresh line and the fallback.
- **Pace.** `paceFor` gives the % a window reaches at its reset at the current rate, from the window length in `WINDOW_MIN`. It is worked out at the time of the reading, so an ageing reading keeps its pace. `pacedMode` moves the mode at most one step: tighter at `PACE_TIGHTER` (110 % for 5h, 130 % for the weekly windows) but never past tight, looser under 70 % with half the window gone (never from out or exhausted). It waits until 10 % of the window has gone. Once pace has moved a window tighter, it stays so until pace is 10 points under the bar (`PACE_HOLD`): `limits.json` keeps those windows in `paced`, by reset time. Reset times within an hour of each other are the same window (`sameReset`). `pace: off` turns it off.
- **Enough left.** `burnBound` gives the most a window is likely to gain before its reset. When that leaves it under 100 %, `budgetWindow` marks it `spare` and its mode is open, whatever its % used. Never for an exhausted window, one with Claude's `critical` warning, or one on pace for 100 % or more. The line says "enough left".
  - Blocks (weekly window only): the user's biggest 4-hour block on record (`maxBlockUse`), times `BLOCK_MARGIN`, for every block still to come. `maxBlockUse` errs high: every stored week and this one, a run of half-seen blocks as one block, and a held jump. With 2 good weeks it is `sure` and used on its own.
  - Rate: `BURST` (12) times the average rate so far, once half the window has gone. Fable always uses this (the history is in weekly %). A weekly window without 2 good weeks uses the larger of the two bounds.
  - A window becomes spare with `SPARE_MARGIN` (3) points to spare and stays so while any are left: `limits.json` keeps those windows in `spare`, by reset time, like `paced`.
  - The 5h window has no such rule: its reset time shapes the advice instead. It is part of pace, so `pace: off` turns it off too. The stale fallback ignores it.
  - It is a likely bound, not a proof. Keep the wording modest: never "cannot run out".
- **Effort.** A table per mode and role, like the models (`effortFor`). A role whose model is Fable uses the mode that picked that model. A role on any other model uses the weekly mode, the limit it counts against, so a Fable limit that is nearly out never lowers Opus effort. The 5h floor applies on top. The skill uses the line's effort as it is: never lower effort twice. The one step up is for hard tasks, and only when the line has the "Hard tasks" sentence.
- **Sentences after the roles.** In this order: delegate, hard (`Hard tasks: …`, with a fresh reading, the week open or steady, the 5h limit not out and no 5h floor), down (`Session model: …`, once `fableRoleMode` is tight or worse), the 5h advice, then the `when_out` sentence (the 5h limit out with its reset not near, or the week out; never when either is exhausted). When the line would pass the cap, `fitLine` drops the hard, down and day sentences and the failed-check text, in that order. Last, the delegate sentence takes its short form. It is never left out: the skill reads a line without it as `spawn_only`. `fitLine` aims 8 characters under the cap, so the agent hook's "Budget update:" form fits too.
- **The skill matches on the line's words.** When a sentence in `core.mjs` changes, change the quote in `SKILL.md` too.
- **Task size and difficulty.** They live in the skill text only. The script cannot see the task. Size picks the flow; difficulty (routine, normal, hard) moves the size one step. The skill decides and goes on: it asks the user only when the line has the `when_out=ask` sentence.
- **History.** `history.json` holds the weekly % used per 4-hour block of the week (42 blocks, local time) for the current week and the last 6. `refresh` adds each good reading (`recordReading`). Usage comes as whole percents, which is why blocks are 4 hours. A rise of more than 1 point over a gap longer than one block is a guess about when it happened, so those blocks count as half seen. A drop of up to 2 points is a wobble and keeps the high. A bigger drop, or a jump of more than 10 points, is held as `last.held`, and `last` stays as it was. The next reading settles it: nearer the held value confirms it (a drop restarts the count, a jump is counted); nearer the last reading drops it as an odd answer. A confirmed drop to between a tenth and 80 % of the last %, landing on 5 or more, is a bigger plan, so all stored blocks are scaled by it. A held jump that a new week cuts off is counted in the old week, half seen. A confirmed drop with a reset time that moved by more than one block is an early reset: a new week starts. Time from the last reading to a reset counts as quiet. A reset that moves forward by 6 days or more is a new week; a smaller move is the same week. With 2 good weeks (80 % of blocks seen), weekly and Fable pace follow the user's own pattern (`patternShares`, the median per block) and the weekly bar drops to 110 %. The 5h window always uses the straight line: weekly % says nothing about it. `dayCheck` leaves out half-seen blocks, then compares today with a band: the usual by the start of the current block to the usual by its end. Heavy or quiet means past the band by at least 3 points, 3 spreads (MAD) and half the usual. Its factor starts at 1 at that edge and grows smoothly (1/3 to 3), so the mode never jumps on one point. It scales the rest of today in the pace. When the pattern has no answer, the straight line and its 130 % bar apply. It is written compact, so it stays under the 16 KB read cap.
- **Transcripts.** Off unless the user sets `transcripts=on`. Then a background refresh (`refresh --quiet`), at most once a day, streams `<CLAUDE_CONFIG_DIR or ~/.claude>/projects/**/*.jsonl` from the last 35 days. It parses each line that has a `usage` field, keeps and uses only the reply's timestamp and token counts, and stores only 42 shares. No text is kept, printed or sent. It is used, and runs, only until there are 2 good weeks of readings. This is one of two exceptions to the 16 KB read cap. Turning it off drops the stored shares.
- **Config.** It is per user, in `~/.config/model-budget/config.json`, and never in the plugin folder, because plugin updates replace that folder. `config init`, `set` and `reset` write every value out, plus `_help` notes, so the file is easy to edit by hand. Keys starting with `_` are ignored. It is merged per mode and per role over `DEFAULT_ROLES`, `DEFAULT_EFFORT` and `DEFAULT_THRESHOLDS`. New top-level settings must be added to `SETTINGS` in `core.mjs`, `applySettings` and `fullConfig` (as `when_out` and `enabled` were). Bad values fall back to the default, and the line reports the problem. The line is built from the resolved roles, so it always matches the config.
- **Enabled.** `enabled=off` switches the whole budget off without uninstalling. `buildBudget` then returns early with `OFF_LINE` (status `off`, no roles, no effort, no advice, no tell sentence) and never looks at the reading. The hook prints that line and starts no refresh. The agent hook prints nothing. `check` prints the line with no fetch. A plain `refresh` (also the hook's spawn and the job, as `refresh --quiet`) does nothing. `refresh --force` still fetches and stores the reading and history, with pace worked out as if on, then prints the off line. So with it off there is no network use unless the user forces a check. `show` still works and says it is off. Settings and history are kept.
- **The job.** It runs a copy of the scripts in `<dir>/bin`, because the plugin cache path changes on every update. It bakes in absolute `node` and `claude` paths, and `CLAUDE_CONFIG_DIR` when set. `bin/VERSION` holds `VERSION` from `core.mjs` (keep it equal to `plugin.json`): the hook (and `check`, for skill-only installs) copies the scripts over when the running version is newer, never older. The copy takes `bin/.copy.lock`, writes every temp file first, then renames them, VERSION last.

## Rules

- **Plain Node 18+ only.** Use ESM `.mjs`, with no dependencies and no build step. No `jq` either.
- **No network except the usage fetch, and Claude Code makes that.**
  - No telemetry. The child process gets `DISABLE_TELEMETRY=1`.
  - Never log or print the raw `get_usage` answer. Keep only the three windows.
- **Isolate the child `claude`.** Keep `--setting-sources ""`, the empty `--mcp-config` and `--no-session-persistence`. These stop the plugin's own hook loading in the child.
- **Clean its environment.** Drop `ANTHROPIC_API_KEY`, `CLAUDECODE` and `CLAUDE_CODE_*`, except `CLAUDE_CODE_OAUTH_TOKEN`: some users sign in with it, and the child needs it for the subscription login. Do not use `--bare`, because it skips the subscription login.
- **Tests never touch a real job or real files.** Every CLI run in the tests uses `safeEnv` (`test/safe-env.mjs`): a temp `HOME`, an empty temp `PATH` (so no real `crontab` runs, wherever node lives), and `CLAUDE_CONFIG_DIR` inside the temp `HOME`. In-process tests pass temp folders and fakes.
- **The line talks to the model.** Only the model sees it, so notes in it (settings problems, checks that keep failing) are worded as instructions to the model to tell the user once. One failed check is only shown while it is under 10 minutes old, with no instruction. Two or more in a row are shown while the last is under an hour old, with the instruction. Settings problems and failing checks share one tell sentence, and the error is cut to 80 characters, so the 600-character cap does not cut the instruction.
- **The CLI refuses extra arguments,** so a pre-approved command like `show` can never carry another one. That goes for `hook` and `agent-hook` too.
- **Files.**
  - Write with a temp file and rename.
  - The folder is 0700 and the files are 0600. `run.log` is made 0600 before the job starts, and each refresh cuts it back to its last 16 KB once it passes 64 KB, in place (the job appends to it).
  - Cap reads at 16 KB. Two exceptions: the transcript scan (streamed line by line) and the job copy reading our own script files.
- **The hook always exits 0 and prints exactly one line.** Strip control characters, and cap the line at 600 characters. The agent hook always exits 0 too, and prints one JSON line or nothing. With the budget off, the hook prints the one off line.
- **Touch only our own job.** The cron edit changes only lines ending `# model-budget`. The launchd label is `local.model-budget.refresh`.
- **Skill text.** Say "the user", never a name. The user's explicit instruction always wins.
- **Writing style.** UK English, short sentences, no em dashes.

## Work on it

```bash
npm test
```

```bash
claude plugin validate .
```

```bash
claude --plugin-dir .
```

- `claude --plugin-dir .` loads the plugin for one session and changes no settings.
- For a live check that does not touch your real config, set `MODEL_BUDGET_DIR` to a temp folder, then run `node skills/agent-budget/scripts/budget.mjs refresh --force`.
- Tests must use temp folders. They must never install a real launchd or cron job.
- Never install, enable, publish or push without the owner's say-so.
