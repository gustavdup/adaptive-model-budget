# Adaptive Model Budget

`model-budget` is a Claude Code plugin that picks the right model for each job based on how much of your Claude plan is left.

While you have plenty left, Fable plans and reviews and Opus builds. As your limits fill up, it moves work to cheaper models and lower effort. It also watches how fast you are using each limit for the time left before it resets. You get a line like this on every prompt, and Claude follows it:

```
Budget: 5h 20% open (resets in 2h) · week 10% open (resets in 4d4h) · Fable 10% open. Plan fable high, build opus medium, review fable high, mechanical sonnet low. Medium and large tasks: review in a subagent; for large ones, plan on the plan model first. Hard tasks: plan and review one effort level up.
```

Each role gets a model and an effort level for its subagents.

**What you say in a prompt always wins.** For example, "use opus for the review" or "don't use subagents". See [Overrule it](#overrule-it).

## What you need

- Claude Code, signed in with a Claude subscription. An API key login has no plan limits to read.
- Node 18 or later. Check with `node --version`.
- macOS or Linux. Windows is not supported yet.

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
| `/model-budget:budget-setup` | Change models, limits, delegation or the background job. Re-run it any time. |
| `/model-budget:budget-uninstall` | Remove the background job and your settings. |

For recipes on setting your own budget, see [GUIDE.md](GUIDE.md).

## Overrule it

The budget is advice to Claude, not a lock. Just say what you want:

| Say | What happens |
|---|---|
| "Use fable for this review" or "max effort on this one" | That task only. After it, Claude follows the line again. |
| "Ignore the budget" or "use fable for everything today" | The rest of the session, until you say otherwise. Claude picks for the best result, or as you say, and stops asking about limits. |
| "No subagents" | Claude does the work itself for the rest of the session. |
| "Stop asking me about limits" | No more large-task question this session. For good: `config set when_out=lean`. |
| "Always plan with opus" | A lasting change. Claude offers the `config set` command, and your settings file keeps it. |

Two things your words cannot change. A limit that is reached is reached: Claude then moves that role to the next model down and says so. And the budget only steers subagents: the model of your main session is always your own choice (`/model`).

To switch it off, run `config set enabled=off`, or ask Claude to "turn the model budget off for good". The line then says the budget is off, Claude picks models as it normally would, and no usage checks run. `config set enabled=on` turns it back on. Your settings and history are kept. To remove it altogether, uninstall the plugin (see [Uninstall](#uninstall)).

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
- **Heavy and quiet days.** It compares today's use so far with your usual by this time of day. When today is well outside your usual range for this time of day (at least 3 points, and at least half as much again), the line says so, for example `Heavy day: 12 points of the week used today, usually 4 by now.` The rest of today then counts as heavier (or lighter) in the pace.
- The 5-hour window always uses a straight line.
- **Odd answers.** A sudden drop of more than 2 points, or a jump of more than 10, waits for the next reading before it counts. If the next one agrees, it was real: a drop after a plan upgrade scales the older weeks to the new plan, and a drop with a new reset time starts a new week. If not, it was an odd answer and is dropped. The line also keeps the last % for one reading after a sudden drop, so one odd answer never loosens the models.
- The record only grows while Claude Code runs (or with the background job on). It never leaves your machine.
- **From day one, optionally.** With `config set transcripts=on`, a background check once a day learns your rhythm from Claude Code's own transcripts on this machine, until there are 2 weeks of readings. It keeps and uses only the time and token counts of each reply, never any text, and stores only 42 numbers. It is off unless you turn it on.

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

**Claude decides, and asks only once.** Claude follows the line without asking you about models or cost. The one exception is a large task while the 5-hour or weekly limit is nearly out (the 5-hour one only with its reset more than 20 minutes off). You choose what happens then with `when_out`:

- `ask` (the default): one question. Go on lean, or wait for the reset?
- `lean`: go on with the lean models and effort, and say so in one line.
- `wait`: do not start it, and say when the limit resets.

Small and medium tasks always go on. There is no question once a limit is reached: nothing is left to choose.

**Long turns.** A turn that runs for an hour gets no new prompt, so no new line. Two things keep it current. After every subagent call, a second hook refreshes the reading in the background. It gives Claude the line again only when there is news: a limit needs care, or no longer does. The same news is not repeated within 10 minutes. And before each new phase of a long turn, Claude checks the reading itself.

**Delegation.** The budget can only choose models for subagents. It can't change the model your main session runs on. To get Fable planning and reviewing, Claude hands planning and review to subagents. You choose when:

- `bigger` (the default): a review subagent for medium tasks, and for large ones planning on the plan model too. Small tasks get none.
- `always`: for every task.
- `spawn_only`: only when Claude spawns subagents anyway.

Tip: run your main session on the build model, which is Opus by default. When plan and build have moved off the top model (the line says `Session model: …`), a session on a dearer model is the big spender. Claude then hands medium builds to a subagent on the build model, and tells you once that switching the session model would save the most.

**If the reading is old.** A reading more than 45 minutes old is called stale. The line then shows a safe fallback instead: Opus plans and builds, Fable reviews, Sonnet does mechanical work. For a medium or large task, Claude first tries for a fresh reading, which takes a few seconds. Use only grows inside a window, so if the last reading was already tight and that window has not reset, the fallback stays at least that tight. When checks keep failing (two or more in a row), Claude tells you once and offers to show the model budget.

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

If you want it fresh all the time, turn on the job in `/model-budget:budget-setup`. On macOS it is a launchd job, `local.model-budget.refresh`. On Linux it is one crontab line ending in `# model-budget`. It runs every 15 minutes, and its log is `~/.config/model-budget/run.log`. The log is private to you, and it is cut back to its last 16 KB once it passes 64 KB.

After a plugin update, the job picks up the new version by itself on your next prompt.

## Skill only, no plugin

Copy `skills/agent-budget` to `~/.claude/skills/agent-budget`. There is no hook then, so there is no line on every prompt. Instead, Claude runs the skill's script when it is about to split work into roles, and gets the line that way. To change settings, ask Claude to "show my model budget" or "change my model budget".

## Uninstall

1. Run `/model-budget:budget-uninstall`. This removes the job, if you turned it on, and deletes the model-budget files in `~/.config/model-budget`, including the history.
2. Run `/plugin uninstall model-budget`.
3. Optionally, run `/plugin marketplace remove model-budget-marketplace`.

## Privacy and safety

- **The plugin's only network use is the usage check, and Claude Code makes it with its own login.** The plugin starts `claude -p` with no prompt and sends one `get_usage` request. That returns the same data `/usage` shows, and it uses no tokens. Like any Claude Code start, the child may make its own start-up calls. Telemetry, error reporting and the auto-updater are turned off for it.
- **No telemetry.** Nothing is sent anywhere else. The plugin never reads, prints or stores a token.
- **Only the three limit figures are kept,** in `~/.config/model-budget/limits.json`, plus the weekly % per 4-hour block in `history.json`. The folder is mode 0700 and the files are 0600.
- **Transcripts are only read if you turn it on** (`transcripts=on`, off by default). Then, once a day, the plugin goes through the transcripts in `~/.claude/projects` from the last 35 days. It keeps and uses only the time and token counts of each reply. It never keeps, prints or sends any message text. It keeps only the share of tokens in each 4-hour block of the week.
- **The usage check loads almost nothing.** It starts with no user or project settings, hooks, plugins or MCP servers, and it saves no transcript. Settings and hooks your organisation enforces through managed policy still apply.

## Troubleshooting

- **"could not find the claude command"**: set `MODEL_BUDGET_CLAUDE` to the full path from `which claude`. Put it in your shell profile (for example `export MODEL_BUDGET_CLAUDE=/path/to/claude` in `~/.zshrc`) or in the `env` section of `~/.claude/settings.json`. Then restart Claude Code.
- **Your plan has no Fable limit**: the line shows `Fable n/a` and uses the steady row. If you can't use Fable at all, run `config set all.plan=opus all.review=opus all.final_check=none`.
- **"no plan limits for this login"**: you are signed in with an API key. Sign in with your subscription (`/login`).
- **Two Budget lines**: you already have your own budget hook. Turn one of them off.
- **The line never changes**: run `/model-budget:budget` and read "Last check failed".

## For developers

See [CLAUDE.md](CLAUDE.md). Run the tests with `npm test`, or `node --test test/*.test.mjs`. To try the plugin for one session without installing it, run `claude --plugin-dir .`.
