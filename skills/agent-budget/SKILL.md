---
name: agent-budget
description: Pick the model and effort for subagents from the Budget line, which shows how much of the user's Claude plan is left. Use for any task bigger than a quick fix or a question, and whenever you spawn subagents or split work into plan, build, review, final check or mechanical roles. Also use to pause or resume subagents near the 5h limit, to resume unfinished agent checkpoints, and when the user asks to set up, show or change their model budget.
allowed-tools:
  - Bash(node /*/agent-budget/scripts/budget.mjs)
  - Bash(node "/*/agent-budget/scripts/budget.mjs")
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs")
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs")
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs")
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs")
  - PowerShell(node /*/agent-budget/scripts/budget.mjs)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs")
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs")
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs")
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs")
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs")
  - Bash(node /*/agent-budget/scripts/budget.mjs show)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" show)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" show)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" show)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" show)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" show)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs show)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" show)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" show)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" show)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" show)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" show)
  - Bash(node /*/agent-budget/scripts/budget.mjs refresh --force)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" refresh --force)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" refresh --force)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" refresh --force)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" refresh --force)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" refresh --force)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs refresh --force)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" refresh --force)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" refresh --force)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" refresh --force)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" refresh --force)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" refresh --force)
  - Bash(node /*/agent-budget/scripts/budget.mjs config)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" config)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" config)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" config)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" config)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" config)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs config)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" config)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" config)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" config)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" config)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" config)
  - Bash(node /*/agent-budget/scripts/budget.mjs config show)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" config show)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" config show)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" config show)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" config show)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" config show)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs config show)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" config show)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" config show)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" config show)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" config show)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" config show)
  - Bash(node /*/agent-budget/scripts/budget.mjs progress-dir)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" progress-dir)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" progress-dir)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" progress-dir)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" progress-dir)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" progress-dir)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs progress-dir)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" progress-dir)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" progress-dir)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" progress-dir)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" progress-dir)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" progress-dir)
  - Bash(node /*/agent-budget/scripts/budget.mjs cost)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" cost)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" cost)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" cost)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" cost)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" cost)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs cost)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" cost)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" cost)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" cost)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" cost)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" cost)
  - Bash(node /*/agent-budget/scripts/budget.mjs pause on)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" pause on)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" pause on)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" pause on)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" pause on)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" pause on)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs pause on)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" pause on)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" pause on)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" pause on)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" pause on)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" pause on)
  - Bash(node /*/agent-budget/scripts/budget.mjs pause off)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" pause off)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" pause off)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" pause off)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" pause off)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" pause off)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs pause off)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" pause off)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" pause off)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" pause off)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" pause off)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" pause off)
---

# Agent budget

Each prompt carries one Budget line from the model-budget hook, like this:

```
Budget: 5h 20% open (resets in 2h) · week 10% open (resets in 4d4h) · Fable 10% open. Plan fable high, build opus medium, review fable high, mechanical sonnet low. Medium and large tasks: review in a subagent; for large ones, plan on the plan model first. Hard tasks: plan and review one effort level up.
```

Each role has a model and then an effort level for its subagents. The line already applies the user's settings, how fast each limit is being used, and the time left before it resets:

- "On pace for 140%" means the window would reach 140 % at its reset at this rate, so its mode was moved. Once there is enough history, pace follows the user's own weekly rhythm.
- "Enough left" means more of the limit is left than the user is likely to use before it resets, so it counts as open. Saving it would only waste it: treat it as any open limit.
- "Heavy day" or "Quiet day" means today is far from the user's usual by this time. The modes already allow for it.

Read the line and follow it. The aim is the best work the budget allows: spend freely while there is room, and save only when the line says a limit needs it. Decide for yourself and keep going. Ask the user only where this skill says to.

**The user's explicit instruction in the session always wins** over the line. If the user names a model, an effort level, or says not to use subagents, do that.

- **For one task** ("use fable for this review", "max effort on this one"): do it for that task, then go back to the line.
- **For the session** ("ignore the budget", "use fable for everything today", "no subagents", "stop asking me about limits"): it holds until the user changes it. Every prompt brings a new line, and the line does not know what the user said. Keep to the user's words on later prompts too.
- **"Ignore the budget"** means: pick models and effort as you would for the best result, or as the user says, and do not ask the large-task question or the pause question. If the pause question is on the line, run `pause off` once, as for no answer. If the line says subagents must checkpoint and stop, the pause still holds for subagents: tell the user once that `pause off` ends it. Do not argue or warn again. If a request is then refused for a usage limit, step 9 still applies.
- **For good** ("always plan with opus", "never ask me"): that is a settings change. Offer the `config set` command once (see "Setup, show and change"); do not change settings unasked.
- **Turn the budget off for good** ("turn the model budget off"): that is `config set enabled=off`. Offer it once, as with other settings.

## If the line says the budget is off

When the line starts "Budget: off", the user has switched the model budget off. Stop there: do not use the roles, sizes or advice in this skill, do not run the script, and pick models and effort as you normally would. Turn it on again only when the user asks: `config set enabled=on`.

## If there is no Budget line

This happens when the hook is not installed, or when only this skill was copied. Run:

```
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs"
```

This usually takes a few seconds, and at most about a minute. It refreshes the reading if it is over 15 minutes old and prints the line. If it fails, the line it prints says so and gives the fallback.

## Keep the line current

The line is as old as the prompt it came with. Run the same command again, and use the new line, when:

- **The line says "Fallback"** and the task is medium or large. The first prompt after a break often has a stale reading.
- **A turn runs long.** Before each new phase or fan-out, once about 15 minutes have passed since the line. Subagents spend fast, and no new prompt brings a new line.

A "Budget update" that arrives after a subagent call replaces the earlier line. Follow it from there on. Subagents already running may finish.

## Roles

- **plan**: work out the approach and write the plan.
- **build**: write the code.
- **review**: review the code and the tests.
- **final check**: one short second opinion at the end of a large task, on the plan and the review together. One subagent call, given summaries, not whole diffs. Skip it when the line names no final check.
- **mechanical**: search, docs passes, running tests and other gates, simple edits.

## What to do

1. **Decide the task size and how hard it is.** They are two different things.
   - Size:
     - **Small**: a quick fix, a question, or a read-and-explain.
     - **Medium**: one area, a few files, and a clear approach.
     - **Large**: a new feature, many files, or an approach that still needs working out.
   - Difficulty:
     - **Routine**: the steps are known and a mistake shows at once. Renames, moving code, docs, formatting, config, version bumps, the same small edit in many files.
     - **Normal**: everything else.
     - **Hard**: a mistake is easy to make and costly or slow to find. Concurrency, security, money, data loss or migrations, a bug with no known cause, subtle logic, a change that many other parts depend on.
   - Difficulty moves the size one step for step 2:
     - Hard counts one size up. A small hard task gets a review subagent. A medium hard task gets the plan step, and the final check when the line names one.
     - Routine counts one size down. A large routine task needs no plan subagent. A medium routine task needs no review subagent: run the tests instead.
   - **Hard tasks, when the line says "Hard tasks: plan and review one effort level up":** give the plan and review subagents the next effort level above the one the line names (high becomes xhigh; max stays max). Without that sentence, keep the line's effort: a limit is low, or the reading is not fresh.
   - **Routine tasks:** when you spawn a subagent to build one, use the mechanical model and effort.
   - **If the task changes under you,** change with it. A task that turns out bigger or harder than it looked gets the bigger flow from there on: add the review you had skipped. Say so in one line.
2. **Delegate as the line says.** The user chooses the delegate setting. When the line is full, the sentence comes in a shorter form that starts with the same words; it means the same.
   - "Medium and large tasks: review in a subagent; for large ones, plan on the plan model first" (the default, `bigger`):
     - Small: do it yourself, with no subagents.
     - Medium: build yourself, then spawn a review subagent on the review model. Skip the plan subagent and the final check.
     - Large: plan on the plan model, then build, then spawn a review subagent on the review model. Then one final check, if the line names one.
   - "Every task: plan on the plan model, then review in a subagent": treat every task that changes code as large.
   - No delegate sentence: only use the models when you spawn subagents anyway.
3. **Plan and build.**
   - Small and medium tasks, and anything under `spawn_only`: build yourself, on whatever model you run on. The user picked that model.
   - Large tasks: plan on the plan model and build on the build model. Do each yourself when you are running on that model, otherwise spawn a subagent on it.
   - **"Session model: if yours is dearer than the build model…":** the top model is being saved, so a session that runs on it is the big spender. If you run on a dearer model than the line's build model (fable is dearer than opus, opus than sonnet, sonnet than haiku), give medium builds to a subagent on the build model too, and routine work to the mechanical model. Small tasks stay with you: a subagent costs more than it saves there. Tell the user once, in one line, that switching the session to the build model (`/model`) would save the most. If you already run on the build model or a cheaper one, ignore the sentence.
   - Review always goes to a subagent when the line asks for one, even on the same model: fresh eyes are the point.
4. **Use the mechanical model** for search, gates and other routine subagents.
5. **Set `model` and `effort` on every subagent you spawn** to what the line names for its role. The models are `fable`, `opus`, `sonnet` and `haiku`. The effort levels are `low`, `medium`, `high`, `xhigh` and `max`. This skill is the instruction to set effort. Spawn a fresh subagent, not a fork: a fork runs on your own model and ignores `model`.
   - **Start every Agent description with its role tag:** `[plan]`, `[build]`, `[review]`, `[check]` (final check) or `[mech]` (mechanical), for example `[review] auth changes`. The tag is how the budget learns what each kind of agent costs. Only the tag is kept, never the rest of the description.
6. **Follow the advice in the line.** It comes after the delegate sentence and limits it:
   - "No new parallel fan-outs": do not start several subagents at once. One at a time is fine.
   - "5h nearly out: finish what is running; one subagent at a time, no plan or final check": plan yourself and skip the final check. A review subagent is still fine. A build or mechanical subagent only when its model is cheaper than yours; otherwise do that work yourself. The line's effort is already lower: use it as it is.
   - "5h nearly out, but it resets in …": the reset is close, so waiting beats cutting corners. Do the small steps yourself (read, plan, small edits) and start subagents once the reset has passed. Do not lower models or effort for it.
   - "5h limit reached": start no new subagents. When the line gives the reset time, say it to the user in one line.
   - "Parallel agents: up to 6.": start at most that many subagents at once. The number changes with the line. See "Fan-out" below.
   - **No "Parallel agents" sentence:** run one subagent at a time. That holds even when the line has no other advice: the sentence is missing when a limit is tight, the reading is not fresh, other sessions hold the cap, or the line was too long for it.
   - "5h at 96%: ask the user once: pause the subagents until 14:07, or let them run?": ask that one question and start no subagent until the user answers. Yes: run `pause on`. No, or no answer in the user's next message: run `pause off`. See "Pause near the 5h limit" below.
   - "5h at 96%: subagents must checkpoint and stop; start none. Resume after 14:07.": start no subagents. Running ones write their checkpoint and stop. Resume after the time given. Set the wake-up as "Pause near the 5h limit" says.
   - "5h limit has reset: resume the paused agents from their progress files.": for each progress file without `DONE`, start a fresh agent from it. Follow "Resume paused work" below.
   - "Context 68%: update the session record now.": use the `session-records` skill and update the session record before you go on.
   - "2 other sessions, 3 agents running.": other Claude Code sessions on this machine that were active in the last 15 minutes or still run an agent, and the agents running in them. Your own session and agents are not counted. They share the plan's limits, and the `fanout` cap counts agents in every local session. With this note and no "Parallel agents" sentence, run one subagent at a time. Other devices and claude.ai chats do not show here, only in the limits' %.
7. **Decide yourself; ask only when the line says so.** The line has already weighed the limits, their pace and their reset times. Do not ask the user about models, effort or cost on your own account. The line has one sentence for a large task while the 5h or weekly limit is nearly out. It follows the user's `when_out` setting:
   - "Before a large task, ask the user once: go on lean, or wait for the reset": ask one short question before you start a large task. Give the reset time from the line (both, when the 5h and the weekly limit are nearly out). Lean means the line as it stands: its models, its effort and its advice. Ask once per task, not again on later prompts. Small and medium tasks: just go on.
   - "For a large task, go on lean and say so in one line": do not ask. Follow the line and say in one line that limits are low.
   - "Do not start a large task: tell the user when the limit resets": say so in one line with the reset time, and stop there. Reading, planning and small tasks are still fine.
   - No such sentence: never ask. If limits look low to you anyway, say so in one line and carry on.
8. **Pass problems on.** When the line says to tell the user (settings problems, or checks that keep failing), or the script you ran says "Could not update the reading", tell the user once in one line, and offer to show the model budget: `/model-budget:budget` with the plugin, or the `show` command below with the skill alone. Only the model sees the line, so the user does not know otherwise. Do not repeat it on every prompt. One failed check with no instruction to tell needs no word: the next check usually works.
9. **If a request is refused for a usage limit**, use the next model down for that role (fable to opus, opus to sonnet). Say so in one line.

## Fan-out

When a task splits into parts that can run side by side:

- **How many at once:** the smaller of the line's "Parallel agents" number and the number of independent parts whose files do not overlap. Without the sentence, one at a time.
- **Shape:** batch small related parts into one agent. Give each shared file one owner; the others write requests into their notes file. Fix shared names and interfaces first, then run the wide wave, then a narrow integration wave. Agents run only their own tests; run the full suite once at the end.
- **Other kinds of agent:** the number is worked out for build agents. For search or other kinds, run `cost` and size the same way, never above the line's number.

The details, and the brief blocks to copy, are in [references/fan-out.md](references/fan-out.md). Read it before the first fan-out of three or more in a session.

## Checkpoints

**The checkpoint contract is the main safety net for long subagents.** An agent that saves its progress after every step can be resumed from any stop: a usage limit, a crash, a closed session or a budget pause. The budget's pause only makes the stop cleaner.

- **When:** build agents of a large task, every agent in a fan-out of three or more, and any agent likely to run over about 10 minutes. Not review, final check or search agents.
- **Where:** run `progress-dir` once (command below) and put the absolute folder it prints into every such brief. In a git repo it is `<repo root>/.session/agents/`, hidden from git through the repo's `info/exclude`. Outside a repo it is a folder under `~/.config/model-budget/progress/`.
- **What:** copy the brief block from [references/fan-out.md](references/fan-out.md) to the top of the brief. Each agent keeps `<id>-progress.md` (one line per step and a `next:` line) and `<id>-notes.md`, checks for a `PAUSE` file before each step, and ends with `DONE` or `STOPPED`.
- **Commits:** only an agent in its own worktree or branch commits after each step. In a shared working tree, agents do not commit. Nobody pushes unless the user said so. Prefer worktree isolation when the Agent tool offers it.
- **Refused writes:** some permission modes refuse a subagent's writes to the folder. When an agent reports that, write its progress lines into its progress file yourself, from its report.

## Pause near the 5h limit

The user's `limit_auto_pause` setting decides. With `ask` (the default) the line asks you to ask the user; with `on` the pause starts without a question; with `off` there is no pause and the line keeps the "5h nearly out" advice.

- **Asking.** Ask the one question from the line, with its time, once. Start no subagent until the user answers.
  - Yes: run `pause on`.
  - No: run `pause off`.
  - The user's next message does not answer it: take that as no and run `pause off`, so the question stops. Nobody pauses agents without the user's yes.
- **If `pause on` or `pause off` says a check is running,** run it once more. If it is refused because `limit_auto_pause` is `off`, tell the user in one line that the setting turns pausing off.
- **While paused** (the line says "subagents must checkpoint and stop"): start no subagents. Running subagents get a refused tool call with the reason "Budget pause", write their checkpoint and stop. Do not restart them before the reset.
- **The wake-up.** When the line has the pause sentence, or right after a yes, set one one-shot wake-up with the `CronCreate` tool, if this session has it, at the clock time on the line, with this prompt:

  ```
  Budget resume: the 5h limit has reset. Use the agent-budget skill, section "Resume paused work".
  ```

  Set it once per pause. It fires only while this session is open and idle. Without the tool, or if it never fires, the line's resume sentence on the next prompt covers it. Do not use cloud scheduling for this: a cloud agent cannot reach local work.
- A stored no holds for the rest of that 5h window, even with the setting `on`. `pause off` also ends a pause that is running.

## Resume paused work

Use this section after a "Budget resume" wake-up, when the line says "5h limit has reset", or when a session-start note says there are unfinished agent checkpoints (it reads "1 unfinished agent checkpoint" or "N unfinished agent checkpoints", with the folder).

1. Go on only if the user's task still needs the work. If it does not, tell the user in one line where the checkpoints are and stop there.
2. In the checkpoint folder, find each `*-progress.md` whose last line does not start with `DONE`.
3. Skip agents that are still running in this session: their files have no `DONE` yet either.
4. For each of the others, start a fresh agent on the same role, model and effort as the line now gives, with the resume brief from [references/fan-out.md](references/fan-out.md). Fan-out sizing applies: no more at once than the line allows.
5. A stopped agent's context is gone. Never wait for it to continue.

## What a plan costs

`cost` prints what each kind of agent (model and role) has cost so far, in API-equivalent dollars, and, once the budget's calibration is stable, as % of the 5h and weekly limits. It needs `transcripts=on`; otherwise it says it is off. Before a fan-out of three or more, you may run it and add up the agents you plan. Tell the user in one line only when every kind you plan shows `measured` and the output says `Calibration: stable`, for example: "This plan: about 30 % of the 5h limit (40 % used now), about 4 % of the week." Otherwise say nothing about cost. It is an estimate, never a promise.

## When the reading is stale or missing

The line then says "Fallback". Use the fallback roles and effort it lists. By default:

- Opus plans (high) and builds (medium).
- Fable reviews (high).
- Sonnet does mechanical work (low).

When the last reading was tighter than the fallback, and its window has not reset, the fallback is that tighter row instead. The line has already picked it.

For a medium or large task, first try for a fresh reading (see "Keep the line current"). Use the fallback when that fails too.

## Setup, show and change

When the user asks for these, run the script with the matching command. Show the output. `progress-dir`, `cost`, `pause on` and `pause off` are also for your own use, as the sections above say. Changing settings (`config set`, `init`, `reset`) asks the user for permission first: that is on purpose, because the settings are theirs.

```
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" show                  # reading, pace, thresholds, model and effort tables, job
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" config init           # write every setting out to config.json
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" config set KEY=VALUE  # change settings, see below
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" config reset          # back to the defaults
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" refresh --force       # check usage now
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" progress-dir          # print the checkpoint folder for this project
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" cost                  # measured cost per kind of agent
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" pause on              # only after the user said yes to the pause question
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" pause off             # after a no or no answer, or when the user wants the pause ended
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" job on|off|status     # optional 15-minute background check; only when the user asks
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" uninstall --yes       # only when the user asks and confirms: removes the job and all settings
```

These are the settings keys:

- `enabled`: `on` or `off`. Off switches the whole model budget off: no line to follow, no usage checks.
- `thresholds.steady`, `thresholds.tight` and `thresholds.out`: whole numbers from 1 to 99, rising in that order.
- `<mode>.<role>`:
  - The mode is `open`, `steady`, `tight`, `out`, `exhausted`, or `all` for all modes.
  - The role is `plan`, `build`, `review`, `final_check` or `mechanical`.
  - The model is `fable`, `opus`, `sonnet` or `haiku`. `final_check` can also be `none`.
- `effort.<mode>.<role>`: the same modes and roles, with `low`, `medium`, `high`, `xhigh` or `max`.
- `delegate`: `bigger`, `always` or `spawn_only`.
- `pace`: `on` or `off`.
- `transcripts`: `off` or `on`. On lets a background check read times, model names and token counts (never text) from Claude Code's transcripts: to learn the user's weekly rhythm, to measure what each kind of agent costs (`cost`, and the fan-out number), and to see how fast other local sessions spend. Only turn it on when the user asks.
- `when_out`: `ask`, `lean` or `wait`. What to do with a large task while the 5h or weekly limit is nearly out (step 7).
- `fanout`: a whole number from 1 to 12 (default 6). The most subagents running at once on this machine, in all local Claude Code sessions together. 1 means one at a time.
- `limit_auto_pause`: `ask` (the default), `on` or `off`. Whether subagents pause near the 5h limit: ask the user first, pause without asking, or never.
- `limit_auto_pause_at`: a whole number from 80 to 99 (default 95). The 5h % where the pause starts. `thresholds.out` counts if it is higher.
- `records`: `off` or `on`. Session records and compaction help, with the `session-records` skill. Setup offers it.

For example: `config set open.plan=opus all.mechanical=haiku effort.all.build=high thresholds.tight=80 when_out=lean`.

The settings are the user's own, in `~/.config/model-budget/config.json`. Every value is written out there, so the user can also edit the file by hand.
