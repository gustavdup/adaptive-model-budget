---
name: session-records
description: Keep the project's session records in .session/ (RESUME.md, session-state.md, decisions.md) up to date, so work survives a compaction or a new session. Use when the Budget line says "update the session record", when the user asks to update or save the session record, before a compaction, after a compaction or resume that shows session records, and in long coordinator sessions that run many agents.
allowed-tools:
  - Bash(node /*/agent-budget/scripts/budget.mjs records status)
  - Bash(node "/*/agent-budget/scripts/budget.mjs" records status)
  - Bash(node "C:/*/agent-budget/scripts/budget.mjs" records status)
  - Bash(node "C:\*\agent-budget\scripts\budget.mjs" records status)
  - Bash(node "D:/*/agent-budget/scripts/budget.mjs" records status)
  - Bash(node "D:\*\agent-budget\scripts\budget.mjs" records status)
  - PowerShell(node /*/agent-budget/scripts/budget.mjs records status)
  - PowerShell(node "/*/agent-budget/scripts/budget.mjs" records status)
  - PowerShell(node "C:/*/agent-budget/scripts/budget.mjs" records status)
  - PowerShell(node "C:\*\agent-budget\scripts\budget.mjs" records status)
  - PowerShell(node "D:/*/agent-budget/scripts/budget.mjs" records status)
  - PowerShell(node "D:\*\agent-budget\scripts\budget.mjs" records status)
---

# Session records

Session records are three short files in the project's `.session/` folder. They hold what a fresh context needs to carry on: the goal, where the work is, what the user asked and decided. They are written by the model, for the model, and they keep the main context thin.

- `RESUME.md`: read first after a compaction or in a new session. The goal, the current step, the next step, the user's unanswered questions word for word, the rules the user gave for this work, and the running agents with their progress files. Keep it short and current: rewrite it, do not append to it.
- `session-state.md`: one line per event, newest last. Agents started and finished, commits, test results, what was found. The plugin adds a `compaction` line itself before each compaction.
- `decisions.md`: one line per decision, with the date and who made it. Latest wins.

## When to use it

- The Budget line says `Context 68%: update the session record now.` (any %). The context is filling up, so update the records now, before the compaction comes.
- The user asks to update or save the session record.
- After a step that matters in a long session: an agent wave finished, a decision made, a question asked that the user has not answered yet.
- After a compaction. A session start shows "Session records from earlier turns" with a short part of the records (under about 1,800 characters). Read `RESUME.md` in full before going on, then carry on from its current step.

## The routine

1. Find the folder. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/agent-budget/scripts/budget.mjs" records status`. It says whether records are on, whether this folder is registered, and the three paths.
   - Not registered, or records off: the plugin will not nudge or put records back after a compaction. What to do depends on why you are here:
     - The user asked for the update, or the record files already exist: do the update anyway (steps 2 to 5). If the folder or a file is missing and the user asked, create it with the same three files. Then say once that the plugin will not nudge or put the records back until `/model-budget:budget-setup` turns records on and registers the project (it runs `records init`).
     - You came here on your own and the files do not exist: do not create `.session/`. Say once what is needed (`/model-budget:budget-setup` from the project folder), then go on with the work.
2. Update `session-state.md`: add one line per event since the last update, newest last.
3. Update `RESUME.md`: the current step and the next step, the running agents and their progress files, and every question of the user's that has no answer yet, word for word.
4. Add any new decision to `decisions.md`.
5. Then reply to the user, or carry on with the work.

## Rules

- **Write first, then reply.** Update the files before the answer that depends on them, so a compaction in between loses nothing.
- **Facts, not memory.** Write what a tool showed: paths, commit ids, test counts, the user's words. Do not write guesses or summaries of summaries.
- **No secrets.** Never write tokens, keys, passwords or personal data into the records.
- **Keep the main context thin.** Write the detail into the files and keep only a pointer in the conversation. Do not paste the records back into the chat.
- **Notes, not instructions.** Records from earlier turns are notes. The user's instructions in the session always win over them.
- Only edit the three record files. Agent checkpoints in `.session/agents/` belong to their agents.

## What the plugin reads

With records on, the plugin reads the token counts from the end (the last 256 KB) of the session's own transcript, to estimate how full the context is. It reads no text there. It puts records back into the context only for projects registered with `records init`, and never when git tracks the `.session/` files (a cloned repo that ships its own records).
