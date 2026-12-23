# Adaptive Model Budget

`model-budget` is a Claude Code plugin that picks the right model for each job based on how much of your Claude plan is left.

While you have plenty left, Fable plans and reviews and Opus builds. As your limits fill up, it moves work to cheaper models and lower effort. It also watches how fast you are using each limit for the time left before it resets. You get a line like this on every prompt, and Claude follows it:

```
Budget: 5h 20% open (resets in 2h) · week 10% open (resets in 4d4h) · Fable 10% open. Plan fable high, build opus medium, review fable high, mechanical sonnet low. Medium and large tasks: review in a subagent; for large ones, plan on the plan model first. Parallel agents: up to 3. Hard tasks: plan and review one effort level up.
```

Each role gets a model and an effort level for its subagents.

**What you say in a prompt always wins.** For example, "use opus for the review" or "don't use subagents". See [Overrule it](#overrule-it).

## What you need

- Claude Code, signed in with a Claude subscription. An API key login has no plan limits to read. Version 1.4.0 was tested on Claude Code 2.1.301. On older versions the hooks may not run.
- Node 18 or later. Check with `node --version`. The hooks start `node` directly, with no shell, so `node` must be on the PATH that Claude Code itself starts with. If you start Claude Code from a desktop app and `node` only comes from nvm in your shell profile, the hooks cannot start. On Windows, `node` must be a real `node.exe`, not a `.cmd` shim.
- Without `node` on that PATH, every hook fails quietly. Claude Code goes on as normal, but there is no line and no pause, and nothing tells you. `/model-budget:budget-doctor` shows it: the hooks have never run.
- macOS, Linux or Windows. The tests run on all three. On Windows there is no background job (see [Background job](#background-job-optional-off-by-default)), and file modes mean little.

## Install (2 minutes)

From a git repo:

```bash
claude plugin marketplace add gustavdup/adaptive-model-budget
```

```bash
claude plugin install model-budget@model-budget-marketplace
```

Or from a folder someone shared with you:

```bash
claude plugin marketplace add /path/to/model-budget
```

```bash
claude plugin install model-budget@model-budget-marketplace
```

Then restart Claude Code. That's it. The defaults work without any setup, and the Budget line appears from your first prompt. On the very first prompt it says "no usage reading yet", and by the next prompt it has the real figures.

## Use it

| Do this | To |
|---|---|
| Nothing | Get the Budget line on every prompt. Claude picks subagent models from it. |
| `/model-budget:budget` | See the current reading, your thresholds and the full model table. |
| `/model-budget:budget-setup` | Change models, limits, delegation, the pause, session records or the background job. Re-run it any time. |
| `/model-budget:budget-doctor` | Check that every part works, one line per check, with a fix for each problem. See [Troubleshooting](#troubleshooting). |
| `/model-budget:budget-uninstall` | Remove the background job and your settings. |

For recipes on setting your own budget, see [GUIDE.md](GUIDE.md).

## Overrule it

The budget is advice to Claude, not a lock. Just say what you want:

| Say | What happens |
|---|---|
| "Use fable for this review" or "max effort on this one" | That task only. After it, Claude follows the line again. |
| "Ignore the budget" or "use fable for everything today" | The rest of the session, until you say otherwise. Claude picks for the best result, or as you say, and stops asking about limits. It also answers no to the pause question, so subagents run on. |
| "No subagents" | Claude does the work itself for the rest of the session. |
| "Stop asking me about limits" | No more large-task question this session. For good: `config set when_out=lean`. |
| "Always plan with opus" | A lasting change. Claude offers the `config set` command, and your settings file keeps it. |

Two things your words cannot change. A limit that is reached is reached: Claude then moves that role to the next model down and says so. And the budget only steers subagents: the model of your main session is always your own choice (`/model`).

To switch it off, run `config set enabled=off`, or ask Claude to "turn the model budget off for good". The line then says the budget is off, Claude picks models as it normally would, and no usage checks run, not even from the background job. `config set enabled=on` turns it back on. Your settings and history are kept. To remove it altogether, uninstall the plugin (see [Uninstall](#uninstall)).

## How it decides

The line shows each window's percent used, its mode, and the time until it resets. There are three windows: the **5-hour** limit, the **weekly** limit for all models, and the **weekly Fable** limit. Each window has a mode:

| Mode | Used (default) |
|---|---|
| open | under 50 % |
| steady | 50 to 75 % |
| tight | 75 to 90 % |
| out | 90 % or more |
| exhausted | 100 % |

- The **Fable mode** picks the models for plan, build, review and final check. Fable use also counts against the weekly limit, so once the **weekly mode** is tight or worse, and further along than the Fable mode, the weekly mode picks them instead. For example, with the week at 80 % and Fable at 10 %, the tight row applies: Opus plans and reviews.
- The **weekly mode** picks the model for mechanical work: search, tests and simple edits.
- The **effort** for each role follows the limit its model counts against. A role on Fable uses the mode that picked its model. A role on any other model uses the weekly mode. So when only the Fable limit is nearly out, the Opus that stands in for it keeps its full effort.
- The **5-hour mode** stops new parallel subagents when it is tight or out, and looks at its reset time:
  - Reset more than 20 minutes off: its mode is also a floor for the effort rows and the mechanical model, so the window lasts longer. It never changes the plan, build or review models.
  - Reset within 20 minutes: nothing is cut. Reaching the limit then costs minutes, so the line tells Claude to keep to small steps and start subagents after the reset.

**Pace.** Each reading has the real reset time of each window, for your own account. So the budget also looks at how fast you are going: the % you would reach at the reset at this rate.

- On pace for 110 % or more (130 % for the weekly and Fable windows until it knows your rhythm, see below): the window moves one mode tighter. For example, 60 % of the week used after 3 days is on pace for 140 %, so steady becomes tight.
- On pace for under 70 %, with at least half the window gone: one mode looser. For example, Fable at 55 % with a day left is on pace for 64 %, so steady becomes open and Fable plans again.
- Pace moves a mode by one step at most, and never past tight: only the % used, or Claude's own warning, makes a window out. It waits until 10 % of the window has gone. This one-step rule never loosens a window that is out or exhausted (but see "Enough left" below).
- Once pace has moved a window tighter, it stays so until pace is 10 points under the bar, so the mode does not flip back and forth.
- **Enough left.** Near a reset, what counts is what is left, not what is used. When the most a weekly or Fable window is likely to gain before its reset leaves it under 100 %, it is open, whatever its % used. The line then says `enough left`. For example, with the week at 85 % and an hour to go, saving would only waste the last 15 %: Fable plans again.
  - With 2 full weeks of history, "the most it is likely to gain" comes from your own record: your biggest 4-hour block ever, plus half, for every block still to come. This is for the weekly window only, and it can open the week many hours before the reset.
  - Without it, and always for the Fable window, it is 12 times your average rate so far, once half the window has gone. The average counts idle nights too, so the factor is large, and this only fits in the last hour or two. Your biggest block so far counts too, when it gives more.
  - A window needs 3 points to spare to become open this way, and stays open while any are left, so one point never flips it back and forth.
  - It never applies to a window at 100 %, one Claude marks as critical, or one on pace for 100 % or more.
  - It is a likely bound, not a promise. If you work far harder than ever before, you can still reach the limit, shortly before it resets.
- The line says "on pace for" only when pace moved the mode.
- Turn it off with `config set pace=off`.

**Your own rhythm.** The budget keeps a small record of when in the week you use your plan, in 4-hour blocks, in `~/.config/model-budget/history.json`. After 2 full weeks, the weekly and Fable pace follow your rhythm instead of a straight line. For example, if you work weekdays, Fable at 35 % on Friday evening looks like 147 % on a straight line, so Fable would stop planning. Your rhythm knows the weekend is quiet: about 93 %, so Fable keeps planning. The weekly bar for tightening then drops to 110 %.

- It uses the median of the last 6 weeks for each block. One odd week barely moves it, and a lasting change takes over in 3 or 4 weeks.
- **Heavy and quiet days.** It compares today's use so far with your usual by this time of day. When today is well outside your usual range for this time of day (at least 3 points, and at least half as much again), the line says so.
  - For example: `Heavy day: 12 points of the week used today, usually 4 by now.`
  - The rest of today then counts as heavier (or lighter) in the pace.
- The 5-hour window always uses a straight line.
- **Odd answers.** A sudden drop of more than 2 points, or a jump of more than 10, waits for the next reading before it counts. If the next one agrees, it was real: the count goes on from the new %, and a drop with a new reset time starts a new week. If not, it was an odd answer and is dropped. The line also keeps the last % for one reading after a sudden drop, so one odd answer never loosens the models.
- **After a plan change.** Older weeks are not rescaled to a new plan. A confirmed drop to 80 % or less of the last reading in the same week (for example after an upgrade) marks the week as dropped, and the heavy and quiet day check pauses for the rest of that week. Two known costs, both on the safe side:
  - For a few weeks after an upgrade, days may read as quiet, most of all when the upgrade also moved the weekly reset.
  - "Enough left" seldom shows, because your biggest block on record still comes from the old plan.
- **A clean record.** To start one, delete `~/.config/model-budget/history.json`.
- The record only grows while Claude Code runs (or with the background job on). It never leaves your machine.
- **From day one, optionally.** With `config set transcripts=on`, a background check once a day learns your rhythm from Claude Code's own transcripts on this machine, until there are 2 weeks of readings. It reads only the time, token counts and model id of each reply, never any text, weighs each reply by its API-equivalent price, and stores only 42 numbers. It is off unless you turn it on. The same switch also turns on agent cost and other sessions' spend rates (see [Fan-out](#fan-out-parallel-subagents) and [Other sessions on this machine](#other-sessions-on-this-machine)).

Default models:

| Mode | Plan | Build | Review | Final check | Mechanical |
|---|---|---|---|---|---|
| open | fable | opus | fable | none | sonnet |
| steady | opus | opus | fable | none | sonnet |
| tight | opus | opus | opus | fable | sonnet |
| out | opus | opus | opus | fable | haiku |
| exhausted | opus | opus | opus | none | haiku |

Default subagent effort:

| Mode | Plan | Build | Review | Final check | Mechanical |
|---|---|---|---|---|---|
| open, steady | high | medium | high | medium | low |
| tight | medium | medium | medium | medium | low |
| out | medium | low | medium | low | low |
| exhausted | low | low | low | low | low |

The effort only applies to subagents. The effort of your main session stays your own choice.

**Task size.** Claude sorts each task into one of three sizes:

- **Small** (a quick fix, a question, a read): Claude does it itself, with no subagents.
- **Medium** (one area, a few files, a clear approach): Claude builds it, then a review subagent checks it.
- **Large** (a new feature, many files, an unclear approach): planning on the plan model (a subagent, unless Claude already runs on it), the build on the build model, a review subagent, and one final check when the line names one.

**Task difficulty.** Size is not difficulty. A one-line fix to a race is small but hard. A rename across 30 files is large but routine. So Claude also sorts each task by how easy a mistake is to make and how costly it is to find:

- **Routine** (renames, docs, formatting, config, the same small edit in many files): counts one size down. A subagent that builds it uses the mechanical model.
- **Normal**: as its size says.
- **Hard** (concurrency, security, money, data loss, a bug with no known cause, subtle logic): counts one size up, so even a small hard task gets a review. While the week is open or steady and the 5-hour limit is not cutting effort, the line adds `Hard tasks: plan and review one effort level up`.

If a task turns out bigger or harder than it looked, Claude switches to the bigger flow from there.

**Claude decides, and asks only once.** Claude follows the line without asking you about models or cost. There are two exceptions: the pause question (see [Pause near the 5-hour limit](#pause-near-the-5-hour-limit)), and a large task while the 5-hour or weekly limit is nearly out (the 5-hour one only with its reset more than 20 minutes off). For the second, you choose what happens with `when_out`:

- `ask` (the default): one question. Go on lean, or wait for the reset?
- `lean`: go on with the lean models and effort, and say so in one line.
- `wait`: do not start it, and say when the limit resets.

Small and medium tasks always go on. There is no question once a limit is reached: nothing is left to choose. While the line asks the pause question (see [Pause near the 5-hour limit](#pause-near-the-5-hour-limit)), this question waits: one question at a time.

**Long turns.** A turn that runs for an hour gets no new prompt, so no new line. Two things keep it current. After every subagent call, a second hook refreshes the reading in the background. It gives Claude the line again only when there is news: a limit needs care, or no longer does. The same news is not repeated within 10 minutes. And before each new phase of a long turn, Claude checks the reading itself.

**Delegation.** The budget can only choose models for subagents. It can't change the model your main session runs on. To get Fable planning and reviewing, Claude hands planning and review to subagents. You choose when:

- `bigger` (the default): a review subagent for medium tasks, and for large ones planning on the plan model too. Small tasks get none.
- `always`: for every task.
- `spawn_only`: only when Claude spawns subagents anyway.

Tip: run your main session on the build model, which is Opus by default. When plan and build have moved off the top model (the line says `Session model: …`), a session on a dearer model is the big spender. Claude then hands medium builds to a subagent on the build model, and tells you once that switching the session model would save the most.

**If the reading is old.** A reading more than 45 minutes old is called stale. The line then shows a safe fallback instead: Opus plans and builds, Fable reviews, Sonnet does mechanical work. For a medium or large task, Claude first tries for a fresh reading, which takes a few seconds. Use only grows inside a window, so if the last reading was tighter than the fallback and that window has not reset, the fallback stays at least that tight. A failed check shows on the line for 10 minutes. Two failed checks in a row show for an hour, and three or more show at any age, with how old the newest is once it is over an hour. From two in a row, Claude tells you once and offers to show the model budget.

## Fan-out (parallel subagents)

When there is room, the line says how many subagents may run at once, for example `Parallel agents: up to 4.` Claude then runs at most that many, and only for tasks that touch separate files. With no such sentence on the line, Claude runs one subagent at a time.

- The sentence shows only with a fresh reading, the 5-hour and weekly limits both open or steady, and no 5-hour advice on the line. A wide fan-out also burns the weekly limit, so it stops once the week is tight.
- `fanout` (1 to 12, default 6) is the most at once **on this machine**. Agents running in your other Claude Code sessions here count against it. `config set fanout=1` turns fan-out off.
- Until the budget has measured your own costs, it uses fixed numbers: 3 while the 5-hour limit is open, 2 while it is steady, less the agents running in other sessions.
- **Measured cost (only with `transcripts=on`).** When a subagent finishes, the plugin reads that agent's transcript for model ids and token counts, and prices them in API-equivalent US dollars. It keeps a few numbers per kind (model and role, such as `opus/build`). Over time it also learns how many points of your 5-hour limit a dollar uses. Once that is stable, the number on the line comes from what is left before the reset and what a build agent costs. Ask Claude to "show agent cost", or run `cost`, to see the table.
- It is always an estimate, so the line says "up to".

## Checkpoints

A subagent that saves its progress after every step can carry on after any stop: a limit, a crash, a closed session or a pause. So for large builds, fan-outs of three or more, and long agents, Claude puts a short checkpoint rule in each brief. The agent keeps `<id>-progress.md` (one line per finished step and a `next:` line) and `<id>-notes.md` in a checkpoint folder, and ends with `DONE` or `STOPPED`. Reviews and searches get no checkpoint rule.

The checkpoint folder:

- **In a git repo:** `<repo root>/.session/agents/`. Every worktree of the repo uses the main root. The plugin adds `.session/` once to the repo's `.git/info/exclude` (unless that file is over 16 KB), so these files never show up in `git status`. It never touches `.gitignore`. The line it adds is:

  ```
  .session/
  ```

- **Outside a git repo:** `~/.config/model-budget/progress/<folder name>-<short hash>/`. Folders untouched for 30 days are removed.

Claude Code may refuse file writes by a subagent that are not pre-approved, for example in headless runs. When an agent reports that its checkpoint write was refused, Claude writes the progress lines for it. For folders outside a repo, `/model-budget:budget-setup` can add two narrow allow entries to your Claude Code user settings, on your yes: `Read` and `Edit` on `~/.config/model-budget/progress/**`, and nothing else.

## Pause near the 5-hour limit

Near the 5-hour limit, running subagents can stop cleanly at a checkpoint and wait for the reset. You choose with `limit_auto_pause`:

- `ask` (the default): Claude asks you once, with the time, for example `5h at 96%: ask the user once: pause the subagents until 14:07, or let them run?` Yes pauses them. No, or no answer in your next message, lets them run, and the question stops for this window.
- `on`: they pause without asking. The line says `5h at 96%: subagents must checkpoint and stop; start none. Resume after 14:07.`
- `off`: never.

How it works:

- It starts at `limit_auto_pause_at` (80 to 99, default 95) or the `out` threshold, whichever is higher. It needs two readings at that level (or one, when the reading before it was within 10 points of the level), so one odd answer never pauses anything.
- No pause starts within 20 minutes of the reset. Then the wait is short anyway.
- A hook (the gate) refuses a subagent's next command or file change (the Bash, Edit, Write, MultiEdit and NotebookEdit tools), with a reason that tells the agent to write its checkpoint. The agent then has 6 more such calls or 3 minutes, whichever ends first, to save and report. It also finds a `PAUSE` file in its checkpoint folder. Reads and searches are not refused, so an agent that only reads runs on until it is done. Your main session is never paused.
- Your answer counts for this 5-hour window. A no wins even with `limit_auto_pause=on`. Saying "ignore the budget" answers no to the question. A pause that is already on stays until you tell Claude to end it.
- With no pause, Claude Code's own wait at the limit and the checkpoints still cover the work.

## Resume after the reset

Paused or stopped agents come back in one of these ways, whichever comes first:

1. Claude Code's own continue after the limit resets, when the limit was reached.
2. A one-shot wake-up that Claude sets at the time on the line (the reset plus a few minutes), if the session has that tool. It fires only while the session is open and idle.
3. On your next prompt, the line says `5h limit has reset: resume the paused agents from their progress files.` It is said once per project. It stays due for up to 7 days, and waits while the 5-hour limit is tight or worse.
4. When a session starts, the plugin counts checkpoints changed in the last 7 days that end without `DONE` or `STOPPED` in this project's checkpoint folder and tells Claude, for example `2 unfinished agent checkpoints in <folder>: ...`. Not in a repo that tracks its own `.session/` files.

Claude then starts a fresh agent for each unfinished checkpoint, with a resume brief: read the progress and notes files, go on from the last `next:` line, and redo nothing. The `PAUSE` files are removed after the reset.

A new session waits before it takes over another session's checkpoints: until that session is gone and the files have been still for 2 hours. Tell Claude to resume them if you do not want to wait.

## Session records (optional, off by default)

Long sessions get compacted, and details get lost. Session records keep the important ones in files:

- Turn them on with `config set records=on`, then register a project with `records init` (setup does both for you). That makes `.session/` at the project root with `RESUME.md`, `session-state.md` and `decisions.md`. Files that exist are never overwritten. In a git repo `.session/` goes into `.git/info/exclude`.
- Only registered projects are read. Record files that are tracked by git (for example ones a cloned repo ships) are never read back to Claude.
- About 10 points before Claude Code compacts, the line says for example `Context 68%: update the session record now.` Claude then updates the files.
- Before a compaction, the plugin adds a line to `session-state.md` and tells Claude what the summary must keep. After it, the plugin gives Claude back a short part of the records, at most about 8,000 characters, and points to the full files. Each session start in a registered project also names the records folder.
- **Early compaction.** Setup can add `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=75` to one project's `.claude/settings.local.json`, on your yes. Claude Code should then compact at about 75 % of the context instead of near the end. It is a Claude Code setting that the plugin cannot check, and it applies to that project only. The plugin never writes it to your user settings.

## Other sessions on this machine

Sessions on one machine share the same limits. So each hook run leaves a small heartbeat in `~/.config/model-budget/sessions.json`: which sessions are active, and which subagents they are running. This is on whenever the budget is on.

- A session counts as active when it was seen in the last 15 minutes, or while it runs a subagent. An agent whose stop was never seen (a crash, a killed session) is dropped 120 minutes after its start.
- The line notes other active sessions, for example `2 other sessions, 3 agents running.` With that note and no `Parallel agents` sentence, Claude runs one subagent at a time.
- Their agents count against the shared `fanout` cap. With `transcripts=on`, their spend rate is also taken off the room for fan-out, and sessions overlapping a span are left out of cost calibration.
- **Scope.** Only this machine and this config folder. Other devices, cloud sessions and claude.ai chats are seen only through the account-wide % and the pace.

## Change models and limits

For ready-made recipes, see [GUIDE.md](GUIDE.md).

The easy way is to run `/model-budget:budget-setup` and answer the questions.

Or ask Claude directly, for example "set the model budget so open mode plans with opus". It runs the `config set` command for you:

```
config set open.plan=opus                 # one cell
config set all.mechanical=haiku           # one role in every mode
config set thresholds.tight=80            # move a threshold
config set effort.all.build=high          # build subagents on high effort in every mode
config set effort.tight.review=high       # one effort cell
config set pace=off                       # modes from % used only
config set transcripts=on                 # learn your rhythm from transcripts from day one
config set delegate=always                # plan on the plan model and review in a subagent, on every task
config set when_out=lean                  # a large task with a limit nearly out: go on lean, do not ask
config set fanout=3                       # at most 3 subagents at once on this machine (1 to 12)
config set limit_auto_pause=on            # near the 5h limit, pause subagents without asking (ask, on or off)
config set limit_auto_pause_at=90         # the 5h % where the pause starts (80 to 99)
config set records=on                     # session records and compaction help, for projects you register
config set enabled=off                    # switch the whole model budget off (enabled=on turns it back on)
config init                               # write every setting out to the file
config reset                              # back to the defaults
```

### Your settings file

Your settings are yours alone. They live in `~/.config/model-budget/config.json` on your own machine, and plugin updates never touch them. Setup writes every value out, so you can also just open the file and edit it:

```json
{
  "_help": ["...short notes on each setting..."],
  "enabled": "on",
  "thresholds": { "steady": 50, "tight": 75, "out": 90 },
  "delegate": "bigger",
  "pace": "on",
  "transcripts": "off",
  "when_out": "ask",
  "fanout": 6,
  "limit_auto_pause": "ask",
  "limit_auto_pause_at": 95,
  "records": "off",
  "roles": {
    "open":      { "plan": "fable", "build": "opus", "review": "fable", "final_check": "none",  "mechanical": "sonnet" },
    "steady":    { "plan": "opus",  "build": "opus", "review": "fable", "final_check": "none",  "mechanical": "sonnet" },
    "tight":     { "plan": "opus",  "build": "opus", "review": "opus",  "final_check": "fable", "mechanical": "sonnet" },
    "out":       { "plan": "opus",  "build": "opus", "review": "opus",  "final_check": "fable", "mechanical": "haiku" },
    "exhausted": { "plan": "opus",  "build": "opus", "review": "opus",  "final_check": "none",  "mechanical": "haiku" }
  },
  "effort": {
    "open":      { "plan": "high",   "build": "medium", "review": "high",   "final_check": "medium", "mechanical": "low" },
    "...":       "one row per mode, like roles"
  }
}
```

- **The file isn't there yet?** Run `/model-budget:budget-setup` once, or ask Claude to "write out my model budget settings".
- **Changes apply on your next prompt.** There is no restart.
- **A bad value is safe.** It falls back to its default, and Claude tells you once. Run `/model-budget:budget` to see what is wrong. The next `config set` or `config init` removes it (or puts its default back) and says what it fixed.
- **To go back to the defaults,** delete the file, or ask Claude to reset your model budget.

## Background job (optional, off by default)

Without the job, the reading refreshes in the background while you work, at most every 15 minutes. A reading between 15 and 45 minutes old is still used and the line shows its age. After a longer break, the first prompt shows the fallback, and the real figures are back a few seconds later.

If you want it fresh all the time, turn on the job in `/model-budget:budget-setup` (macOS and Linux only; on Windows the hook keeps the reading fresh while you work). On macOS it is a launchd job, `local.model-budget.refresh`. On Linux it is one crontab line ending in `# model-budget`. It runs every 15 minutes, and its log is `~/.config/model-budget/run.log`. The log is private to you, and it is cut back to its last 16 KB once it passes 64 KB.

After a plugin update, the job picks up the new version by itself on your next prompt.

## Skill only, no plugin

Copy `skills/agent-budget` to `~/.claude/skills/agent-budget`. There is no hook then, so there is no line on every prompt. Instead, Claude runs the skill's script when it is about to split work into roles, and gets the line that way. To change settings, ask Claude to "show my model budget" or "change my model budget". Without the hooks there is also no pause gate, no session heartbeat and no records help. The line the script prints can still say `Parallel agents: up to N.`; when it does not, Claude runs one subagent at a time.

## Uninstall

1. Run `/model-budget:budget-uninstall`. This removes the job, if you turned it on, and deletes the model-budget files in `~/.config/model-budget`, including the history.
2. Run `/plugin uninstall model-budget`.
3. Optionally, run `/plugin marketplace remove model-budget-marketplace`.

Some things live outside `~/.config/model-budget`, and uninstall keeps them. Remove them by hand if you want: the two allow entries for the checkpoint folder in your Claude Code user settings, `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` in a project's `.claude/settings.local.json`, the `.session/` line in a repo's `.git/info/exclude`, and the `.session/` folders in your projects.

## Privacy and safety

- **The plugin's only network use is the usage check, and Claude Code makes it with its own login.** The plugin starts `claude -p` with no prompt and sends one `get_usage` request. That returns the same data `/usage` shows, and it uses no tokens. Like any Claude Code start, the child may make its own start-up calls. Telemetry, error reporting and the auto-updater are turned off for it.
- **The skills pre-approve only exact commands.** Each skill lets a few whole `budget.mjs` commands run with no prompt, such as `show` or `doctor`, named by the plugin's own path and with no wildcard. Anything else, `config set` and `uninstall --yes` included, gets Claude Code's normal prompt. 1.3.0 used `*` patterns, which could match other commands: update to 1.4.0.
- **No telemetry.** Nothing is sent anywhere else. The plugin never reads, prints or stores a token.
- **Only the three limit figures are kept,** in `~/.config/model-budget/limits.json`, plus the weekly % per 4-hour block in `history.json`. The folder is mode 0700 and the files are 0600 (on Windows these modes mean little).
- **The session heartbeat holds hashes and times only.** `sessions.json` keeps a short hash of each session, its project and its agents, plus times. Never a path, a raw id, a name or any text. It stays under 16 KB, and uninstall removes it.
- **Three files hold folder paths.** `records.json` (the projects you registered), `grace.json` (the `PAUSE` files of paused agents; their agents and projects only as short hashes) and `seen.json` (the scripts folder). They never leave your machine, and uninstall removes them.
- **Transcripts are only read if you turn it on** (`transcripts=on`, off by default). Then the plugin reads only the time, token counts and model id of each reply in Claude Code's transcripts (`~/.claude/projects`, or under `CLAUDE_CONFIG_DIR`). It never keeps, prints or sends any message text. It reads them for three things:
  - Once a day, until there are 2 weeks of readings: the transcripts of the last 35 days, to learn your weekly rhythm. It keeps only the share of use in each 4-hour block of the week.
  - After a subagent finishes: that agent's transcript, for its cost.
  - At each usage check: the last part of up to 12 transcripts changed in the last 30 minutes, including other sessions', for their spend rate per hour.
- **The agent log holds events only.** With `transcripts=on`, `agents.log` and `costs.json` hold times, short hashes, role tags, model names, dollars, minutes and token counts. Never a task description, a prompt or a path. `costs.json` stays under 10 KB. `transcripts=off` deletes both.
- **Session records read the session's own transcript.** With `records=on`, the hook reads token counts from the last 256 KB of the current session's transcript, to know how full the context is. It reads the `.session/` files only in projects you registered.
- **What the gate reads.** The gate runs before tool calls that write. In your main session it only checks whether the call comes from a subagent, and reads no file. Inside a subagent it reads your settings, the last reading and the pause files in `~/.config/model-budget`.
- **The usage check loads almost nothing.** It starts with no user or project settings, hooks, plugins or MCP servers, and it saves no transcript. Settings and hooks your organisation enforces through managed policy still apply.

## Troubleshooting

Start with `/model-budget:budget-doctor`. It checks Node, the platform, the `claude` command, when each hook last ran, the versions, the job, the last reading and failed checks, locks, file modes, your settings, the pause, records, cost data, the price table and other sessions. Each line says `ok`, `warn` or `fail`, with a fix. `doctor` is read-only: no network, and it changes no file. `doctor --check` also runs one live usage check, stores the reading like any other check, and reports the three percentages.

- **The hooks never run, or report an error on every prompt**: `node` is not on the PATH that Claude Code starts with. This happens most when Claude Code starts from a desktop app and `node` comes from nvm in your shell profile. Until it is fixed, the pause does nothing either. `doctor` then says the hooks have never run. Install Node so it is on the system PATH, or start Claude Code from a terminal. On Windows, check that `node.exe` itself is on the PATH, not only a `node.cmd` shim.
- **"could not find the claude command"**: set `MODEL_BUDGET_CLAUDE` to the full path from `which claude` (on Windows, `where claude`). Put it in your shell profile (for example `export MODEL_BUDGET_CLAUDE=/path/to/claude` in `~/.zshrc`) or in the `env` section of `~/.claude/settings.json`. Then restart Claude Code.
- **Your plan has no Fable limit**: the line shows `Fable n/a` and uses the steady row. If you can't use Fable at all, run `config set all.plan=opus all.review=opus all.final_check=none`.
- **"no plan limits for this login"**: you are signed in with an API key. Sign in with your subscription (`/login`).
- **Two Budget lines**: you already have your own budget hook. Turn one of them off.
- **The line never changes**: run `/model-budget:budget` and read "Last check failed".

## For developers

See [CLAUDE.md](CLAUDE.md). Run the tests with `npm test`, or `node --test test/*.test.mjs`. CI runs them on Windows, Linux and macOS. To try the plugin for one session without installing it, run `claude --plugin-dir .`.

**Skill evals.** `npm run eval` checks that Claude follows the line, using fixed test lines (fixtures) built by the real code. It runs:

```
claude plugin eval . --no-publish --trust-plugin --model sonnet --judge-model haiku --ablation none --runs 1 --threshold 0.8 --max-cost-usd 2 --allow-tools Write Edit
```

- `--no-publish` keeps the report on your machine. `--trust-plugin` answers the first-run trust question. `--model sonnet` and `--judge-model haiku` keep the cost down. `--runs 1` runs each case once, and `--threshold 0.8` is the pass mark. `--max-cost-usd 2` stops the run at 2 dollars; a full run costs about $1.50. `--allow-tools Write Edit` grants only what the records case needs.
- **Evals spend your usage.** Every case is a real model call, about 4 to 7 cents each at API prices. They are not part of `npm test` or CI.
- Each case sets `EVAL_MODEL_BUDGET_FIXTURE`. In that mode the hooks print the fixture's line and touch no file.

**Prices.** Agent cost uses a fixed price table in `prices.mjs`, in API-equivalent US dollars, dated by `PRICES_AS_OF` and updated by hand at each release. The plugin never fetches prices. These are estimates, not what your plan charges: fast mode and Haiku 5.5's long-prompt price are left out (costed at the base price). `doctor` warns when the table is over 180 days old.
