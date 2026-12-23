---
name: budget-uninstall
description: Remove the model budget background job and delete all its settings and readings. Run by the user as a slash command.
disable-model-invocation: true
allowed-tools:
  - Bash(node /*/agent-budget/scripts/budget.mjs uninstall)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" uninstall)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" uninstall)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" uninstall)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" uninstall)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" uninstall)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs uninstall)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" uninstall)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" uninstall)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" uninstall)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" uninstall)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" uninstall)
  - Bash(node /*/agent-budget/scripts/budget.mjs uninstall --yes)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" uninstall --yes)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" uninstall --yes)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" uninstall --yes)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" uninstall --yes)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" uninstall --yes)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs uninstall --yes)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" uninstall --yes)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" uninstall --yes)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" uninstall --yes)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" uninstall --yes)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" uninstall --yes)
  - Bash(git rev-parse --path-format=absolute --git-common-dir)
  - PowerShell(git rev-parse --path-format=absolute --git-common-dir)
  - Read(~/.config/model-budget/progress/**)
---

# Budget uninstall

The script is: `node "${CLAUDE_PLUGIN_ROOT}/skills/agent-budget/scripts/budget.mjs"`. Below, it is called `budget`.

1. Look for unfinished agent checkpoints first. Uninstall deletes some of them, and the user should know before saying yes. Change nothing in this step.
   - Run `budget uninstall` with no `--yes`. It changes nothing and names the config folder (`~/.config/model-budget` unless `MODEL_BUDGET_DIR` is set).
   - Config folder: list the `*-progress.md` files in every folder under `<config folder>/progress/`. These are checkpoints of agents that ran outside a git repo. Uninstall deletes them.
   - Current project: run `git rev-parse --path-format=absolute --git-common-dir`. If it answers, the project root is the folder that holds that `.git` (for a worktree, this is the main checkout). List the `*-progress.md` files in `<project root>/.session/agents/`. Uninstall keeps these.
   - A checkpoint is unfinished when its last non-empty line does not start with `DONE`. Use Glob and Read; never run `progress-dir` here, since it creates folders.
   - Do not look anywhere else, and do not open other files.

2. Tell the user what this does:
   - It removes the background job, if one is installed (launchd on macOS, the marked cron line on Linux).
   - It deletes the model-budget files in the config folder, including the settings, the usage history, the cost and session data it kept (with the list of projects registered for session records), and the `progress/` checkpoints for folders outside git repos.
   - Name each unfinished checkpoint found in step 1, by path, and say which are deleted (config folder) and which are kept (project). If there are none, say so in one line. An unfinished checkpoint in the config folder can still be resumed before uninstalling: say so, and that cancelling now is fine.
   - The `.session/` folders in projects are kept: session records and agent checkpoints there are the user's own files. So is the `.session/` line in each repo's `.git/info/exclude`.
   - If budget setup added them, these stay too, and the user can remove them by hand: the allow rules for `~/.config/model-budget/progress/**` in `~/.claude/settings.json`, and `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` in a project's `.claude/settings.local.json`.
   - It cannot be undone.

   Ask them to confirm with AskUserQuestion. The options are "Yes, remove it" and "Cancel".

3. Only if they confirm, run `budget uninstall --yes`.

4. Show the output. If the current project's `.session/agents/` holds a file named `PAUSE` that starts with "Budget pause until", say that agents following the checkpoint rule will stop at it, and offer to delete that one file. Tell them that to remove the plugin itself, they run `/plugin uninstall model-budget`. Until then, the hook will start a new reading on the next prompt.
