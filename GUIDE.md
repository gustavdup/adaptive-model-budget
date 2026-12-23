# Set your own model budget

This guide is for the moment after you install `model-budget`: pick a recipe, run one command, and know what changed. For install and for how the budget decides, see [README.md](README.md).

The defaults work without any setup. Change something only when you want to.

## Three ways to change a setting

1. **Run `/model-budget:budget-setup`.** It asks a few questions and writes the answers for you.
2. **Ask Claude in plain words**, for example "set the model budget so open mode plans with opus". Claude runs the `config set` command. It asks your permission first.
3. **Edit `~/.config/model-budget/config.json` by hand.** Run `config init` first, so every setting is written out.

The recipes below show the short form, `config set ...`. To run one yourself, use the script that ships with the plugin:

```
node "<plugin folder>/skills/agent-budget/scripts/budget.mjs" config set open.plan=opus
```

- **The settings are yours.** They are per user, and plugin updates never touch them.
- **Changes apply on your next prompt.** There is no restart.
- **A bad value is safe.** It falls back to its default, and Claude tells you once.
- **To see what is set,** run `/model-budget:budget`. It shows the reading, your thresholds, the model and effort tables, and the fan-out, pause and records settings.

## The settings at a glance

Modes: `open`, `steady`, `tight`, `out`, `exhausted`, or `all` for every mode. Roles: `plan`, `build`, `review`, `final_check`, `mechanical`.

| Setting | Values | Default | What it does |
|---|---|---|---|
| `enabled` | `on`, `off` | `on` | Off switches the whole budget off. No line, no usage checks, not even from the background job. |
| `thresholds.steady`, `.tight`, `.out` | whole numbers 1 to 99, rising | 50, 75, 90 | The % used where each mode starts. |
| `<mode>.<role>` | `fable`, `opus`, `sonnet`, `haiku` (`final_check` can also be `none`) | See the README table | The model for a role in a mode. |
| `effort.<mode>.<role>` | `low`, `medium`, `high`, `xhigh`, `max` | See the README table | The effort for that role's subagents. |
| `delegate` | `bigger`, `always`, `spawn_only` | `bigger` | When plan and review go to subagents. |
| `pace` | `on`, `off` | `on` | Move modes by how fast you are using a limit. |
| `transcripts` | `off`, `on` | `off` | Learn your weekly rhythm from local transcripts from day one. Also turns on agent cost and other sessions' spend rates. |
| `when_out` | `ask`, `lean`, `wait` | `ask` | What to do with a large task while a limit is nearly out. |
| `fanout` | whole numbers 1 to 12 | 6 | The most subagents at once on this machine. Agents in your other local sessions count against it. |
| `limit_auto_pause` | `ask`, `on`, `off` | `ask` | Near the 5-hour limit: ask you once whether to pause the subagents, pause them without asking, or never pause. |
| `limit_auto_pause_at` | whole numbers 80 to 99 | 95 | The 5-hour % where the pause starts. The `out` threshold counts if it is higher. |
| `records` | `off`, `on` | `off` | Session records and compaction help, for projects you register with `records init`. |

## Recipes

### Switch the budget off, and on again

You want Claude to pick models as it normally would, with no usage checks.

```
config set enabled=off
config set enabled=on
```

Off: the line says the budget is off. Your settings and history are kept.

### Save earlier, or save later

The modes start at 50, 75 and 90 % used. Move them down to save sooner, or up to spend more before cutting back. The three numbers must rise (steady, then tight, then out) and be whole numbers from 1 to 99.

```
config set thresholds.steady=40 thresholds.tight=65 thresholds.out=85
config set thresholds.steady=60 thresholds.tight=80 thresholds.out=95
```

The first line saves earlier. The second saves later. You can also move one number: `config set thresholds.tight=80`.

### All Opus, no Fable

You have no Fable, or you do not want it used. Plan and review move to Opus, and the final check is dropped. Build is Opus already.

```
config set all.plan=opus all.review=opus all.final_check=none
```

Every mode now uses Opus for plan, build and review.

### Keep Fable for reviews only

Fable is dear. This keeps it for the one job where fresh, strong eyes matter most.

```
config set all.plan=opus all.review=fable all.final_check=none
```

Plan and build run on Opus in every mode. Review runs on Fable in every mode, including `exhausted`. If a request is refused for a limit, Claude moves that role one model down.

### Cheapest mechanical work

Search, tests and simple edits do not need much. Use Haiku for them everywhere.

```
config set all.mechanical=haiku
```

Mechanical work now runs on Haiku in every mode, not only in `out` and `exhausted`.

### More effort on reviews, or on builds

Effort applies to subagents only. Your own session keeps your own effort.

```
config set effort.all.review=high
config set effort.all.build=high
```

Reviews, or builds, now run on high effort in every mode. Use `effort.tight.review=high` to change one mode only.

### Never ask me, just go lean

When a large task arrives and the 5-hour or weekly limit is nearly out, Claude asks once by default. This stops the question.

```
config set when_out=lean
```

Claude goes on with the lean models and effort, and says so in one line. While the line asks the pause question (see "Pause my agents near the limit"), this question waits: one question at a time.

### Never start big work when low

The other choice: do not begin a large task while a limit is nearly out.

```
config set when_out=wait
```

Claude says when the limit resets and stops there. Small and medium tasks still go on.

### Review every change

By default, medium tasks get a review subagent, and large ones also get planning on the plan model.

```
config set delegate=always
```

Every task that changes code is planned on the plan model, then reviewed in a subagent.

### Use the models only when Claude spawns anyway

```
config set delegate=spawn_only
```

Claude no longer spawns subagents just for plan and review. The models and effort apply only to subagents it starts for its own reasons. Set `delegate=bigger` to go back.

### Modes from % used only

You want the plain rule: the mode follows the % used, nothing else.

```
config set pace=off
```

You lose two things. Modes no longer move for a window used fast or slowly. And the "enough left" rule near a reset goes too, so a window keeps the mode its % used gives, even an hour before it resets.

### Learn my weekly rhythm from day one

Pace follows your own rhythm after 2 weeks of readings. This gets there on day one.

```
config set transcripts=on
```

Once a day, in the background, the plugin goes through the transcripts in `~/.claude/projects` from the last 35 days. It reads only the time, token counts and model id of each reply, never any text, and weighs each reply by its API-equivalent price. It stores only 42 numbers, and nothing leaves your machine. The daily scan stops when 2 weeks of readings exist.

The same switch also turns on two things that keep running: agent cost (each finished subagent's transcript is priced, so fan-out can use measured numbers) and other local sessions' spend rates. `config set transcripts=off` drops what it stored, the agent costs included.

### Check usage in the background

Without the job, the reading refreshes while you work. After a long break, the first prompt shows the fallback for a few seconds. The job keeps it fresh all the time.

```
job on
job off
job status
```

`job on` installs a launchd job (macOS) or one crontab line (Linux) that runs every 15 minutes. `job off` removes it. `job status` says whether it is on. Setup offers it as a question, and nothing installs unless you say yes. There is no job on Windows: there the hook keeps the reading fresh while you work, and setup does not ask.

### Go wide when there is room

When there is room, the line says how many subagents may run at once, for example `Parallel agents: up to 4.` Claude then runs at most that many, and only for tasks that touch separate files. With no such sentence on the line, Claude runs one subagent at a time.

```
config set fanout=3
config set fanout=1
```

The first line caps fan-out at 3. The second turns it off. The default is 6, and the most is 12.

- **The cap is shared by every local session.** `fanout` is the most at once on this machine. Agents running in your other Claude Code sessions here count against it.
- **When it shows.** Only with a fresh reading, the 5-hour and weekly limits both open or steady, and no 5-hour advice on the line.
- **Until your costs are measured,** the number is fixed: 3 while the 5-hour limit is open, 2 while it is steady, less the agents running in other sessions. So a `fanout` above 3 changes nothing until then.
- **Measured numbers** need `transcripts=on` (see "Learn my weekly rhythm from day one") and some time. Once the cost per agent is stable, the number comes from what is left before the reset and what a build agent costs. It is still an estimate, so the line says "up to".

To see the measured costs, ask Claude to "show agent cost", or run:

```
cost
```

It shows a table per kind (model and role, such as `opus/build`), then either `Calibration: stable` or `Calibration: not stable yet ... Fan-out uses fixed slots.`

### Pause my agents near the limit

Near the 5-hour limit, running subagents can stop cleanly at a checkpoint and wait for the reset. By default Claude asks you once (`ask`). These change that:

```
config set limit_auto_pause=on
config set limit_auto_pause=off
config set limit_auto_pause_at=90
```

`on` pauses them without asking. `off` never pauses. `limit_auto_pause_at` moves the level (80 to 99, default 95). `limit_auto_pause=ask` goes back to the default.

- **The level** is the higher of `limit_auto_pause_at` and the `out` threshold. With the default `out` of 90, `limit_auto_pause_at=85` still starts at 90.
- **One odd reading never pauses anything.** It needs two readings at the level (or one, when the reading before it was within 10 points of the level). No pause starts within 20 minutes of the reset: the wait is short then anyway.
- **What a pause does.** A hook (the gate) refuses a subagent's next command or file change (the Bash, Edit, Write, MultiEdit and NotebookEdit tools), with a reason that tells the agent to write its checkpoint. The agent then has 6 more such calls or 3 minutes, whichever ends first, to save and report. Reads and searches are not refused, so an agent that only reads runs on until it is done. Your main session is never paused.
- **Your answer counts for this 5-hour window.** A no wins even with `limit_auto_pause=on`. No answer in your next message counts as no.

Claude runs the answer for you, as one of these:

```
pause on
pause off
```

`pause on` is refused while `limit_auto_pause=off`, and both are refused with no current 5-hour reading or with the budget off. If one says a usage check is running, run it once more.

After the reset, the line says `5h limit has reset: resume the paused agents from their progress files.` Claude then starts a fresh agent for each unfinished checkpoint, and it goes on from its last step.

A new session waits before it takes over another session's checkpoints: until that session is gone and the files have been still for 2 hours. Tell Claude to resume them if you do not want to wait.

### Keep session records

Long sessions get compacted, and details get lost. Session records keep the important ones in files in the project. They are off by default.

```
config set records=on
records init
records status
```

`records=on` is the switch. `records init` registers the current project. `records status` says whether this folder is registered and where the files are. Setup does the first two for you, on your yes.

- **What `records init` makes.** `.session/` at the project root, with `RESUME.md`, `session-state.md` and `decisions.md`. Files that exist are never overwritten. In a git repo `.session/` goes into `.git/info/exclude`. It never touches `.gitignore`.
- **Only registered projects are read.** Record files tracked by git (for example ones a cloned repo ships) are never read back to Claude.
- **The nudge.** About 10 points before Claude Code compacts, the line says for example `Context 68%: update the session record now.` Claude then updates the files.
- **Around a compaction.** Before it, the plugin adds a line to `session-state.md` and tells Claude what the summary must keep. After it, Claude gets back a short part of the records, at most about 8,000 characters, and a pointer to the full files.
- **What it reads.** To know how full the context is, the hook reads token counts from the last 256 KB of the current session's transcript.

### Check that it works

```
/model-budget:budget-doctor
```

It runs `doctor`: one line per check (Node, the platform, the `claude` command, when each hook last ran, the versions, the job, the last reading and failed checks, locks, file modes, your settings, the pause, records, cost data, the price table and other sessions). Each line says `ok`, `warn` or `fail`, with a fix. `doctor` is read-only: no network, and it changes no file.

For a live check too:

```
doctor --check
```

It runs one usage check, stores the reading like any other check, and reports the three percentages. The doctor skill offers it only when you want a live check.

### Back to the defaults, or write everything out

```
config reset
config init
```

`config reset` puts every setting back to its default. `config init` writes every setting out to `config.json`, keeping yours, so you can edit the file by hand.

## Overrule it for one task or one session

You do not need a setting for a one-off. Say it in the prompt.

| Say | How long it lasts |
|---|---|
| "Use fable for this review", "max effort on this one" | That task only. |
| "Ignore the budget", "use fable for everything today" | The rest of the session, until you say otherwise. Claude also stops asking about limits, and answers no to the pause question, so subagents run on. |
| "No subagents" | The rest of the session. |
| "Stop asking me about limits" | The rest of the session. For good, use `config set when_out=lean`. |
| "Always plan with opus" | For good. Claude offers the `config set` command. |

Two things your words cannot change. A limit that is reached is reached: Claude moves that role to the next model down and says so. And the budget only steers subagents: the model of your main session is your own choice (`/model`). See [Overrule it](README.md#overrule-it).

## Read the line

The line comes with every prompt. Claude reads it. `/model-budget:budget` shows it too, without the sentences that belong to one session (`Parallel agents`, other sessions, pause, resume and context).

```
Budget: 5h 62% tight (on pace for 117%, resets in 2h20m) · week 85% open (enough left, resets in 1h) · Fable 40% open. Plan fable medium, build opus medium, review fable medium, mechanical sonnet low. Medium and large tasks: review in a subagent; for large ones, plan on the plan model first. No new parallel fan-outs.
```

This is a real line. Here the 5-hour limit is being used fast, so effort is one step lower and Claude starts no parallel subagents. The week is at 85 %, but it resets in an hour, so it counts as open. Other lines add the parts below.

- **Three windows:** the 5-hour limit, the weekly limit for all models, and the weekly Fable limit. Each shows % used, a mode and the time to its reset.
- **Mode words:** `open`, `steady`, `tight`, `out`, `exhausted`.
- **`on pace for 117%`:** pace moved this window one mode. It would reach 117 % at its reset at this rate.
- **`enough left`:** near a reset, more is left than you are likely to use, so the window counts as open.
- **Roles:** each shows its model, then its effort. A role left out (usually the final check) is off.
- **`Heavy day` or `Quiet day`:** today is far from your usual by this time of day. The modes already allow for it.
- **Delegate sentence:** `Medium and large tasks: review in a subagent; ...` (`bigger`), `Every task: plan on the plan model, then review in a subagent.` (`always`), or none (`spawn_only`).
- **`Hard tasks: plan and review one effort level up.`:** hard work gets one level more effort on plan and review.
- **`Session model: if yours is dearer than the build model, ...`:** the top model is being saved. If your session runs on a dearer model than the build model, Claude hands builds to a subagent too and tells you once.
- **5h advice:** `No new parallel fan-outs.`, `5h nearly out: ...` or `5h limit reached: ...`.
- **Large-task sentence:** `Before a large task, ask the user once: ...` (`ask`), `For a large task, go on lean and say so in one line.` (`lean`) or `Do not start a large task: ...` (`wait`).
- **`Parallel agents: up to 4.`:** up to 4 subagents may run at once, for tasks that touch separate files. With no such sentence, Claude runs one subagent at a time. See "Go wide when there is room".
- **`2 other sessions, 3 agents running.`:** other active Claude Code sessions on this machine, and the subagents they run (for one, `1 other session, 1 agent running.`). It is context, not advice, so it is the first part left out when the line is long.
- **Pause question:** `5h at 96%: ask the user once: pause the subagents until 14:07, or let them run?` (`limit_auto_pause=ask`). It takes the place of the 5h advice, and while it shows, the large-task sentence is left out.
- **Pause on:** `5h at 96%: subagents must checkpoint and stop; start none. Resume after 14:07.` (`on`, or after your yes). The time is the reset plus a few minutes.
- **`5h limit has reset: resume the paused agents from their progress files.`:** agents were paused in this project. Claude starts fresh ones from their checkpoints.
- **`Context 68%: update the session record now.`:** with `records=on`, the context is nearly full. Claude updates the session records before Claude Code compacts.
- **`Fallback:`** the reading is old or missing, so Claude uses the safe default roles until a fresh one arrives.

## When something looks wrong

- **Start with `/model-budget:budget-doctor`.** It says what is wrong, with a fix for each problem. See "Check that it works".
- **The hooks never run, or report an error on every prompt:** `node` is not on the PATH that Claude Code starts with. Then there is no line and the pause does nothing. See [Troubleshooting](README.md#troubleshooting).
- **The line says `Fallback` for a long time:** the usage check is failing. Run `/model-budget:budget` and read "Last check failed". See [Troubleshooting](README.md#troubleshooting).
- **Claude told you about a bad setting:** the value fell back to its default. `/model-budget:budget` says which one. The next `config set` or `config init` fixes the file.
- **Two Budget lines, or no Fable limit:** both are in [Troubleshooting](README.md#troubleshooting).
- **Still unsure what a setting does:** see [Change models and limits](README.md#change-models-and-limits), or [How it decides](README.md#how-it-decides).
