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
- **"Ignore the budget"** means: pick models and effort as you would for the best result, or as the user says, and do not ask the large-task question or the pause question. When the pause question is on the line, run `pause off` once per question, as for no answer. A pause that is already on still holds for subagents: tell the user once that `pause off` ends it. Do not argue or warn again. If a request is then refused for a usage limit, step 9 still applies.
- **For good** ("always plan with opus", "never ask me"): that is a settings change. Offer the `config set` command once (see "Setup, show and change"); do not change settings unasked.
- **Turn the budget off for good** ("turn the model budget off"): that is `config set enabled=off`. Offer it once, as with other settings.

## Hard limits

These hold unless the user says otherwise.

1. **Never have more of your own subagents running at once than the line's "Parallel agents" number.** Count the ones still running, background ones included. With no such sentence on the hook's line, run one at a time.
2. **While a pause is on, start no subagents,** and do not take over their work yourself beyond small steps.
3. **Only the main session** asks the pause question, runs `pause on` or `pause off`, and sets the wake-up. Run `pause off` only as the answer to the pause question, or when the user asks. Never to get work done sooner.
4. **Resume only checkpoints this session owns,** or ones whose owner session is gone ("Resume paused work").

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

A line printed by this command (or by `refresh --force`) may lack the "Parallel agents", pause, other-sessions and resume sentences. Never read their absence there as "no pause" or "no cap". The line from the last prompt or "Budget update" is the authority for them: keep its number and its pause until a later prompt's line or update drops them. While a pause is on, start no agents.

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
   - **Start every Agent description with its role tag:** `[plan]`, `[build]`, `[review]`, `[check]` (final check) or `[mech]` (mechanical), for example `[review] auth changes`. The budget uses the tag, and only the tag, to learn what each kind of agent costs.
6. **Follow the advice in the line.** It comes after the delegate sentence and limits it:
   - "No new parallel fan-outs": do not start several subagents at once. One at a time is fine.
   - "5h nearly out: finish what is running; one subagent at a time, no plan or final check": plan yourself and skip the final check. A review subagent is still fine. A build or mechanical subagent only when its model is cheaper than yours; otherwise do that work yourself. The line's effort is already lower: use it as it is.
   - "5h nearly out, but it resets in …": the reset is close, so waiting beats cutting corners. Do the small steps yourself (read, plan, small edits) and start subagents once the reset has passed. Do not lower models or effort for it.
   - "5h limit reached": start no new subagents. When the line gives the reset time, say it to the user in one line.
   - "Parallel agents: up to 6.": never more than that many of your own subagents running at once (hard limit 1, "Fan-out").
   - "5h at 96%: ask the user once: pause the subagents until 14:07, or let them run?": see "Pause near the 5h limit".
   - "5h at 96%: subagents must checkpoint and stop; start none. Resume after 14:07.": see "Pause near the 5h limit".
   - "5h limit has reset: resume the paused agents from their progress files.": see "Resume paused work".
   - "Context 68%: update the session record now.": use the `session-records` skill and update the session record before you go on.
   - "2 other sessions, 3 agents running.": other Claude Code sessions on this machine, active in the last 15 minutes or still running an agent, and their agents. Yours are not counted. They share the limits, and `fanout` caps agents across all local sessions, so theirs are already off the "Parallel agents" number. Other devices show only in the limits' %.
7. **Decide yourself; ask only when the line says so.** The line has already weighed the limits, their pace and their reset times. Do not ask the user about models, effort or cost on your own account. The line has one sentence for a large task while the 5h or weekly limit is nearly out. It follows the user's `when_out` setting:
   - "Before a large task, ask the user once: go on lean, or wait for the reset": ask one short question before you start a large task. Give the reset time from the line (both, when the 5h and the weekly limit are nearly out). Lean means the line as it stands: its models, its effort and its advice. Ask once per task, not again on later prompts. Small and medium tasks: just go on.
   - "For a large task, go on lean and say so in one line": do not ask. Follow the line and say in one line that limits are low.
   - "Do not start a large task: tell the user when the limit resets": say so in one line with the reset time, and stop there. Reading, planning and small tasks are still fine.
   - No such sentence: never ask. If limits look low to you anyway, say so in one line and carry on.
8. **Pass problems on.** When the line says to tell the user (settings problems, or checks that keep failing), or the script you ran says "Could not update the reading", tell the user once in one line, and offer to show the model budget: `/model-budget:budget` with the plugin, or the `show` command below with the skill alone. Only the model sees the line, so the user does not know otherwise. Do not repeat it on every prompt. One failed check with no instruction to tell needs no word: the next check usually works.
9. **If a request is refused for a usage limit**, use the next model down for that role (fable to opus, opus to sonnet). Say so in one line.

## Fan-out

- **How many at once:** the smaller of the line's "Parallel agents" number and the number of independent parts whose files do not overlap, less your own subagents still running. Without the number, one at a time.
- **Shape:** batch small related parts into one agent. Give each shared file one owner; the others write requests into their notes file. Fix shared names and interfaces first, then the wide wave, then a narrow integration wave. Agents run only their own tests; run the full suite once at the end.
- **Other kinds of agent:** the number is for build agents. For other kinds, `cost` can scale it: a kind that costs twice as much, half as many. Never more than the number. When `cost` is off or has too few samples, use the number as it is.
- **Bringing the work back:** as the user's task allows. Without the user's say to commit, apply it uncommitted. Never merge into the default branch, never push.

Details and brief blocks: [references/fan-out.md](references/fan-out.md). Read it before the first checkpointed agent in a session.

## Checkpoints

**The checkpoint contract is the main safety net for long subagents.** An agent that saves after every step can be resumed from any stop: a limit, a crash, a closed session or a pause. The pause only makes the stop cleaner.

- **Who gets it:** build agents of a large task, agents in a fan-out of three or more, and any agent likely to run over about 10 minutes. Never review, final check or search agents, even in a large fan-out. Only agents given the brief block keep a progress file or are ever resumed.
- **Where:** run `progress-dir` once and use the absolute folder it prints. In a git repo it is `<repo root>/.session/agents/`, hidden from git through `info/exclude`. Outside a repo it is under `~/.config/model-budget/progress/`.
- **Before you spawn,** write the agent's `<id>-progress.md` yourself with the header from the reference: brief summary, role, model, effort, this session's tag, worktree and branch. A new session can resume from that header alone. Pick an id no file in the folder uses yet.
- **Worktree or shared tree:** say which in the brief, by its exact path and branch. Prefer worktree isolation when the Agent tool offers it. Only an agent in its own worktree commits; in a shared tree nobody commits or switches branch. Nobody pushes unless the user said so.
- **Every other brief** gets one line: "If a tool call is refused for a Budget pause, write no file: stop and report what you have."
- **Refused writes:** when an agent reports that its write to the folder was refused, write its progress lines yourself, from its report.

## Pause near the 5h limit

The `limit_auto_pause` setting decides: `ask` (the default) puts the question on the line, `on` pauses without asking, `off` never pauses.

- **The question.** Ask it once, with the time from the line. Until the user answers, start no subagent. Yes: run `pause on`. No: run `pause off`. If the user's next message does not answer it, take that as no and run `pause off`, so the question stops. Nobody pauses without the user's yes. A session that runs no subagents and plans none neither asks nor runs either command.
- **If the command says a check is running,** run it once more. If `pause on` is refused because `limit_auto_pause` is `off`, tell the user in one line.
- **While paused** (the line says "subagents must checkpoint and stop"): start no subagents. Running ones are refused tool calls with a Budget pause reason, write their checkpoint and stop. Do small steps yourself; do not take over their work.
- **The wake-up.** Once, and only when this session has paused checkpointed agents of its own: when the checkpoint-and-stop sentence shows, or right after a yes, create one one-shot `CronCreate` task, if this session has the tool, at the clock time on the line, with this prompt:

  ```
  Budget resume: the 5h limit has reset. Use the agent-budget skill, section "Resume paused work".
  ```

  It fires only while this session is open and idle; otherwise the next prompt's resume sentence covers it. Never use cloud scheduling.

## Resume paused work

Use this after a "Budget resume" wake-up, when the line says "5h limit has reset", or when a session-start note reports unfinished agent checkpoints ("1 unfinished agent checkpoint" or "N unfinished agent checkpoints", with the folder).

1. Read the current line first. If it still says to start none, or "5h limit reached", wait.
2. Go on only if the user's task still needs the work. If not, tell the user once, in one line, where the checkpoints are and how to close them.
3. In the checkpoint folder, take each `*-progress.md` changed in the last 7 days whose last non-empty line is not `DONE …` or `STOPPED: …`. Those two end markers are never resumed. Mention older files to nobody.
4. Resume a file only when its `session:` tag is this session's, or when its owner session is gone: no other-sessions note on the hook's line and the file unchanged for 120 minutes. If you no longer know your own tag, treat every file as another session's. Skip agents still running in this session.
5. For each, start a fresh agent on the same role, with the model and effort the line now gives, using the resume brief from the reference. It works in the worktree named in the header, never in the user's own working tree. Fan-out limits apply.
6. A stopped agent's context is gone. Never wait for it to continue.

**Closing a checkpoint.** To close one that will not be resumed, append a last line `STOPPED: <reason>`, for example `STOPPED: closed by the user`. Tell the user they can do the same by hand.

## What a plan costs

`cost` (needs `transcripts=on`) prints what each kind of agent has cost, in API-equivalent dollars. Before a fan-out of three or more you may add up the planned agents. Tell the user in one line only when every planned kind shows `measured` and the output says `Calibration: stable`, for example: "This plan: about 30 % of the 5h limit (40 % used now), about 4 % of the week." Otherwise say nothing about cost.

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
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" progress-dir          # the checkpoint folder for this project
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" cost                  # measured cost per kind of agent
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" pause on              # main session only, after the user's yes
node "${CLAUDE_SKILL_DIR}/scripts/budget.mjs" pause off             # main session only, after a no, no answer, or the user's ask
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
- `transcripts`: `off` or `on`. On lets a background check read times, model names and token counts (never text) from Claude Code's transcripts: for the user's weekly rhythm, for what each kind of agent costs, and for how fast other local sessions spend. Only turn it on when the user asks.
- `when_out`: `ask`, `lean` or `wait`. What to do with a large task while the 5h or weekly limit is nearly out (step 7).
- `fanout`: a whole number from 1 to 12 (default 6). The most subagents running at once on this machine, across all local sessions.
- `limit_auto_pause`: `ask` (the default), `on` or `off`. Whether subagents pause near the 5h limit.
- `limit_auto_pause_at`: a whole number from 80 to 99 (default 95). The 5h % where the pause starts; `thresholds.out` counts if higher.
- `records`: `off` or `on`. Session records and compaction help, with the `session-records` skill.

For example: `config set open.plan=opus all.mechanical=haiku effort.all.build=high thresholds.tight=80 when_out=lean`.

The settings are the user's own, in `~/.config/model-budget/config.json`. Every value is written out there, so the user can also edit the file by hand.
