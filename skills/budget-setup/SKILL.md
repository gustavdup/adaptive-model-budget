---
name: budget-setup
description: Set up or change the model budget (on or off, thresholds, model and effort per role, pace, parallel agents, pausing near the 5h limit, transcript reads, session records, early compaction, delegation, what to do when a limit is nearly out, optional background job). Run by the user as a slash command.
disable-model-invocation: true
allowed-tools:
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
  - Bash(node /*/agent-budget/scripts/budget.mjs config init)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" config init)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" config init)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" config init)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" config init)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" config init)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs config init)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" config init)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" config init)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" config init)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" config init)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" config init)
  - Bash(node /*/agent-budget/scripts/budget.mjs config set *)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" config set *)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" config set *)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" config set *)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" config set *)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" config set *)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs config set *)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" config set *)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" config set *)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" config set *)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" config set *)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" config set *)
  - Bash(node /*/agent-budget/scripts/budget.mjs job on)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" job on)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" job on)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" job on)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" job on)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" job on)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs job on)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" job on)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" job on)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" job on)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" job on)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" job on)
  - Bash(node /*/agent-budget/scripts/budget.mjs job off)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" job off)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" job off)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" job off)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" job off)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" job off)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs job off)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" job off)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" job off)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" job off)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" job off)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" job off)
  - Bash(node /*/agent-budget/scripts/budget.mjs records init)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" records init)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" records init)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" records init)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" records init)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" records init)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs records init)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" records init)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" records init)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" records init)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" records init)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" records init)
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
---

# Budget setup

Walk the user through the model-budget settings. Keep it short. The defaults work without any setup, so "keep the defaults" is always a fine answer. Re-running this edits the existing settings.

The script is: `node "${CLAUDE_PLUGIN_ROOT}/skills/agent-budget/scripts/budget.mjs"`. Below, it is called `budget`.

## Steps

1. Run `budget show` and show the user the output. It has the thresholds, pace, the model and effort tables, the other settings, and whether the background job is on. On a first run these are the defaults.
   - If it says "Model budget: off", ask first whether to turn it on again (`budget config set enabled=on`). If the user wants it off, stop there. `config set enabled=off` switches it off at any time.

2. Ask with AskUserQuestion, as multiple choice. One call takes at most 4 questions with at most 4 options each, and the user can always pick "Other" and type an answer. So ask in the rounds below. For each item, say plainly what yes (or each option) means, as written here.

   **Round 1: models and limits**
   - **Models.** "Keep these models?" The options are: keep, change some, or all Opus (no Fable). If they want changes, ask which mode and role in plain words. Then build `<mode>.<role>=<model>` pairs. The modes are open, steady, tight, out and exhausted, or `all` for all. The roles are plan, build, review, final_check and mechanical.
   - **Effort.** "Keep the subagent effort levels?" Show the effort table from `budget show`. The options are: keep, one level higher for plan and review, or change some. Build `effort.<mode>.<role>=<level>` pairs, using `all` for every mode when the level is the same. The levels are low, medium, high, xhigh and max.
   - **Pace.** "Move modes by how fast you are using each limit?" The options are: yes (the default) and no. With yes, a limit used fast for the time gone counts one mode tighter, and one used slowly near its reset counts one mode looser. No is `pace=off`.
   - **Limits.** "Keep the thresholds (steady 50 %, tight 75 %, out 90 %)?" The options are: keep, a bit earlier (40 / 65 / 85), a bit later (60 / 80 / 95), or custom.

   **Round 2: how Claude works with subagents**
   - **Delegation.** Ask when plan and review should go to subagents:
     - `bigger` (the default): a review subagent for medium tasks, and for large ones planning on the plan model too.
     - `always`: every task.
     - `spawn_only`: only when spawning anyway.
   - **When a limit is nearly out.** "A large task comes in while the 5h or weekly limit is nearly out. What should Claude do?" The options are: ask me (the default, `when_out=ask`: one question, go on lean or wait for the reset), go on lean without asking (`when_out=lean`), or do not start it (`when_out=wait`: Claude says when the limit resets). Small and medium tasks always go on.
   - **Parallel agents.** "How many subagents may run at once, at most?" The options are: 6 (the default), 3, 10, or 1 (one at a time). Say what it means: this is one cap for every Claude Code session on this machine together, not a cap per session. Agents running in another local session count against it. The Budget line then says "Parallel agents: up to N", sized from what is left of the 5h limit, and never more than this cap. With 1, the line never offers parallel agents. Any whole number from 1 to 12 works (`fanout=N`).
   - **Pause near the 5h limit.** "When the 5h limit is nearly used up, should running subagents pause until it resets?" The options are:
     - Ask me each time (the default, `limit_auto_pause=ask`): at the level, Claude asks once per 5h window whether to pause the subagents until the reset. If the user does not answer, nothing pauses.
     - Pause without asking (`limit_auto_pause=on`).
     - Never pause (`limit_auto_pause=off`): agents run on until Claude Code itself stops at the limit.
     Say what a pause means: each subagent's next tool calls are refused with a note to save its progress and stop, after a few last calls to do so. The main session is not blocked. After the reset, Claude starts fresh agents from their progress files. Say the level: 95 % of the 5h limit by default. The level used is the higher of this and the "out" threshold. If the user wants another level (Other, or "at 90 %"), set `limit_auto_pause_at=N`, a whole number from 80 to 99.

   **Round 3: what the plugin may read and keep**
   - **Transcripts.** "Let the plugin read token counts from Claude Code's transcripts on this machine? (recommended)" The options are: yes (recommended) and no (the default). Say plainly what yes means:
     - It reads only the time, the token counts and the model id of each reply in the transcripts under `~/.claude/projects` (or under `CLAUDE_CONFIG_DIR`, when that is set). It never reads, keeps, prints or sends any text, and nothing leaves the machine.
     - It uses them three ways. Weekly rhythm: once a day, a background check goes through the last 35 days, so pace fits the user from day one; it stores only 42 numbers, and stops once 2 weeks of the plugin's own readings exist. Agent cost: when a subagent ends, its own transcript is read (again at a later check if it had no counts yet), to learn what each kind of agent costs, which sizes "Parallel agents". It keeps a short list of what each kind of agent cost (dollars, minutes and tokens; no text). Other sessions: at each usage check, the ends of up to 12 recently changed transcripts are read, to see how fast other sessions on this machine are spending.
     - With no, the rhythm is learnt from the plugin's own readings over 2 to 3 weeks, the parallel agents number stays at a fixed 3 or 2, and other sessions are counted but their spend is not known. If it was on before, no deletes what it stored: the learnt rhythm and the measured agent costs.
     Yes is `transcripts=on`.
   - **Session records.** Ask only in a project folder: a git repo, or a folder that is neither the user's home folder nor a filesystem root (such as `/` or `C:\`). Never offer it from the home folder: registering home would make every project under it share home's records. Elsewhere, skip it and say records can be set up by running this setup from a project folder. "Keep session records for this project, so work survives a compaction?" The options are: no (the default) and yes. Say plainly what yes means:
     - It turns records on (`records=on`) and registers this project (`records init`). Name the folder that will be registered: the repo root (in a git worktree, the main checkout, not the worktree), or the current folder outside a repo. That makes a `.session/` folder there with three short files: `RESUME.md`, `session-state.md` and `decisions.md`. Files that exist are never overwritten. In a git repo, `.session/` is hidden from git through `.git/info/exclude`; `.gitignore` is never touched.
     - The plugin reads the token counts from the end (the last 256 KB) of this session's own transcript, to estimate how full the context is. Before Claude Code compacts, the Budget line asks Claude to update the records. After a compaction, a short part of the records (under about 1,800 characters) is put back into the context.
     - Only registered projects are read. Records in a cloned repo that tracks its own `.session/` files are never put into the context.
     - It covers this project only. For another project, run this setup again from there. There is no command to unregister a project yet: undoing it means removing the folder from `roots` in `~/.config/model-budget/records.json` by hand, or `records=off` for all projects.
   - **Background job.** Skip this on Windows: the job is not available there, and the hook refreshes the reading while you work. Elsewhere: "Check usage every 15 minutes in the background, even with no session open?" The options are: no (the default) and yes. Say what each means:
     - With no, the reading refreshes while you work, and after a long break the first prompt shows the fallback until the new reading arrives a few seconds later.
     - With yes, a launchd job (macOS) or a cron line (Linux) is installed.
   - **Agents outside git repos.** "Do you run Claude Code in folders that are not git repos, with subagents?" The options are: no (the default) and yes, allow the progress folder. Say why it is asked: subagents save their progress in a checkpoint folder. In a git repo that is the project's `.session/agents/`. Outside a repo it is `~/.config/model-budget/progress/`, which is outside the project, so Claude Code refuses those writes unless a rule allows them. Say plainly what yes means: two allow entries in the user's Claude Code settings file (`~/.claude/settings.json`), one to read and one to create or change files, let Claude and its subagents do that in that one folder, in every project, without asking. Nothing else is allowed.

   **Round 4: early compaction (one question)**
   - **Early compaction.** Ask only in a project folder, by the same rule as Session records (never the home folder or a filesystem root). "Compact this project's sessions earlier, at 75 % of the context, so less is lost?" The options are: no (the default) and yes. Say plainly what yes means: it adds `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` with the value `75` to this project's `.claude/settings.local.json`, a file that is normally not committed. It applies to this project only. Claude Code should then compact at about 75 % of the context instead of near the end. Say "should": it is a Claude Code setting that the plugin cannot check. It should apply from the next session.

3. Apply the answers:
   - Run `budget config init` first. It writes every setting out to `~/.config/model-budget/config.json`, keeping any the user already has, so the file is easy to edit by hand later.
   - Run `budget config set KEY=VALUE ...` with only the changed values, all in one call. If it prints an error, fix the values and ask again.
   - "All Opus" means `all.plan=opus all.review=opus all.final_check=none`.
   - Run `budget job on` or `budget job off` to match the job answer. Only run `job on` when the user said yes. Never on Windows.
   - Session records yes: run `budget records init` from the project folder after `config set records=on`. Show its output. Records no: leave `records` as it is; to turn records off for good, the value is `records=off`.
   - Agents outside git repos yes: add the entries with the Edit tool (or Write, only when the file does not exist yet), so the user sees the change and Claude Code asks before it is saved.
     - The file is `~/.claude/settings.json`, or `settings.json` in `CLAUDE_CONFIG_DIR` when that is set. Read it first. If it does not parse as JSON, change nothing and tell the user.
     - Add these two entries to `permissions.allow`, and nothing else: `Read(~/.config/model-budget/progress/**)` and `Edit(~/.config/model-budget/progress/**)`. Claude Code applies Edit rules to every tool that changes files, so the Edit entry covers the Write tool too: no separate Write entry is needed. If `MODEL_BUDGET_DIR` is set, use its `progress/**` path instead: on macOS and Linux as an absolute path that starts with `//` (for example `//srv/budget/progress/**`); on Windows, ask the user for the folder and say the rule form is not checked there.
     - Keep every other key and entry as it is. Never touch `deny`, `ask`, `hooks` or any other setting. If an entry is already there, add nothing.
   - Early compaction yes: edit the project's `.claude/settings.local.json` with the Edit tool. Read it first and keep everything in it. Add `"CLAUDE_AUTOCOMPACT_PCT_OVERRIDE": "75"` under `env`, adding `env` if it is missing. If the file does not exist, create it with Write, holding only that `env` entry. If it does not parse as JSON, change nothing and tell the user. After creating it in a git repo, check that git ignores it (`git check-ignore .claude/settings.local.json` prints the path when it does). If not, tell the user it would show up in `git status`, and offer to add `.claude/settings.local.json` to the repo's `.git/info/exclude` (or `.gitignore`, if the user prefers). Never put it in `~/.claude/settings.json` or any user-level file: there it would change every project and every subagent. If the user later wants it gone, remove that one entry.

4. Run `budget refresh --force` to prove the usage check works. Show the line it prints.
   - If it failed, show the reason. A common one is "could not find the claude command". The fix is to set `MODEL_BUDGET_CLAUDE` to the full path from `which claude` (`where claude` on Windows), in their shell profile or in the `env` section of `~/.claude/settings.json`, then restart Claude Code.

5. End with one line: the settings are saved in `~/.config/model-budget/config.json`, which they can also edit by hand, and the line will appear on every prompt. If something looks wrong later, `/model-budget:budget-doctor` checks the plugin.
