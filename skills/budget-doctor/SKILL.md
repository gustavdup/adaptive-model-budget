---
name: budget-doctor
description: Check that the model budget plugin works, one line per check, and explain any problem. Run by the user as a slash command.
disable-model-invocation: true
allowed-tools:
  - Bash(node /*/agent-budget/scripts/budget.mjs doctor)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" doctor)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" doctor)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" doctor)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" doctor)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" doctor)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs doctor)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" doctor)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" doctor)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" doctor)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" doctor)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" doctor)
  - Bash(node /*/agent-budget/scripts/budget.mjs doctor --check)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" doctor --check)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" doctor --check)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" doctor --check)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" doctor --check)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" doctor --check)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs doctor --check)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" doctor --check)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" doctor --check)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" doctor --check)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" doctor --check)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" doctor --check)
---

# Budget doctor

Run this and show the output to the user as it is, in a code block:

```
node "${CLAUDE_PLUGIN_ROOT}/skills/agent-budget/scripts/budget.mjs" doctor
```

Run the command exactly as written, with the path in double quotes, in the Bash tool or, on Windows, in the PowerShell tool. Do not add anything to it.

`doctor` only reads. It writes nothing, starts no usage check and uses no network. It is safe to run at any time.

The first line counts the checks. Each check after it starts with `ok`, `warn` or `fail`, and a `Fix:` where there is one. After the output:

- If every check is `ok`, say so in one line and stop.
- For each `warn` and `fail`, explain in one line what it means for the user and what to do. Use the `Fix:` text. Do not repeat the `ok` lines.
- Do not run any fix yourself. Offer the command, and run it only if the user says yes.

Common causes:

- **hooks: never.** The plugin's hooks have not run. The plugin may be disabled, Claude Code may need a restart, or the version may be older than 2.1.301. A skill copied on its own has no hooks: that is fine, but the line then comes only from `check`.
- **claude: fail.** The usage check cannot find or start Claude Code. The fix is `MODEL_BUDGET_CLAUDE` set to the full path of `claude` (on Windows, `claude.exe` or the npm `claude.cmd`).
- **reading: fail.** Three or more usage checks failed in a row. The claude check usually says why.
- **versions: warn.** The background job still has an older copy of the scripts. The next prompt copies the new ones over.
- **modes: warn.** Some files in the config folder can be read by other users. The fix is `chmod 700` on the folder and `chmod 600` on its files. Windows skips this check.
- **sessions: warn.** An agent in another session has run for close to 120 minutes. After that it no longer counts against the parallel cap.

## Live check

Offer this only when the user wants to know whether the usage check works now:

```
node "${CLAUDE_PLUGIN_ROOT}/skills/agent-budget/scripts/budget.mjs" doctor --check
```

It runs one usage check, as `refresh --force` does, and stores the new reading. It prints pass or fail and the three window percentages. It never prints the raw answer or any token. If it fails, show the reason and point to the claude check in `doctor`.
