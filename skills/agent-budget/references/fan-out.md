# Fan-out and checkpoints

Detail for the agent-budget skill: how to split work over parallel subagents, and the brief blocks that let any of them resume after a stop. The skill says when to read this.

## Sizing a fan-out

1. **Slots.** Start at most the smaller of these at once:
   - N from the line's "Parallel agents: up to N." sentence.
   - The number of independent tasks whose files do not overlap.
   - Without the sentence: one subagent at a time.
2. **Batch small tasks.** Small tasks on related files go to one agent, not one agent each. Every agent costs a start-up and a brief.
3. **One owner per shared file.** Write each agent's own files into its brief. A file two tasks need belongs to one of them. The other writes what it needs into its notes file, as a request to the owner, and does not edit the file.
4. **Contracts first.** When agents depend on shared names, interfaces or file shapes, fix those first, in one agent or yourself. Then run the wide wave. Then a narrow integration wave works through the requests in the notes files.
5. **Tests.** Inside an agent, run only the tests for its own files. Run the full suite once, at integration. Several agents running a full suite at once can overload the machine.
6. **Other kinds of agent.** The line sizes for build agents. For other kinds (search, review, docs), run `cost` and size the same way: an agent kind that costs half as much fits about twice as often, but never more than the line's N.
7. **Other sessions.** The `fanout` cap is shared by every Claude Code session on this machine. Agents running in other local sessions are already taken off N.

## When the checkpoint contract applies

Put the brief block below into the brief of:

- every build agent of a large task;
- every agent in a fan-out of three or more;
- any agent likely to run for more than about 10 minutes.

Not into review, final check or search agents: they are short, and a stopped one is simply started again.

Before the first such brief, run `progress-dir` once (the skill gives the command). It prints the absolute checkpoint folder: `<repo root>/.session/agents/` in a git repo, hidden from git through the repo's `info/exclude`, or a folder under `~/.config/model-budget/progress/` outside a repo. Put that absolute path in place of `<folder>` in every brief. Give each agent a short unique id in place of `<id>`, for example `api-1`.

When the Agent tool offers worktree isolation (`isolation: "worktree"`), prefer it for build agents: each agent then has its own branch to commit to.

## Brief block

Put this at the top of the brief, before the task, word for word apart from `<folder>` and `<id>`:

```
Hard rules (they come before the task):
- Keep <folder>/<id>-progress.md: one line per finished step, and a "next:" line. Update it after every step.
- Keep <folder>/<id>-notes.md for reasons and requests to file owners.
- If you work in your own worktree or branch, commit after each step. In a shared working tree, do not commit; commit only your own files by path if the user's task commits at all. Never push unless the user said so.
- Before each step, check for a PAUSE file in <folder>. If it is there, write "PAUSED next: <step>" and stop.
- If a tool call is refused with a reason that starts "Budget pause", do the same: write "PAUSED next: <step>", commit if you work in your own worktree or branch, and stop with a short report.
- If a write to <folder> is refused, go on with the task and put the lines you would have written in your final report.
- End with DONE <commit or "no commit"> or STOPPED: <reason>, as the last line of the progress file.
```

The skill's own Agent description rule still applies: the description starts with the role tag, for example `[build] api client`.

## Resume brief

For a stopped agent, start a fresh agent on the same role, with the model and effort the line now gives, and this brief, word for word apart from the names. Repeat the hard rules: a resumed agent has not seen them.

```
Resume task <id>. Read the original brief first: <brief>. Then read <folder>/<id>-progress.md and <folder>/<id>-notes.md.
If you had your own branch, check it out: <branch>. The branch wins if it disagrees with the progress file.
Continue from the last "next:" line. Do not redo finished steps.
<the hard rules from the brief block, unchanged>
```

`<brief>` is the original brief text or the file that holds it. Leave out the branch line when the agent had no branch of its own.

## Reading a progress file

- **Last line `DONE …`**: finished. Nothing to resume.
- **`PAUSED next: …` or `STOPPED: …` as the last line, or no end line**: unfinished. Resume it, unless that agent is still running in this session.
- **The agent reported a refused write**: the file is behind. Write the lines from its report into its progress file yourself before you resume it.
- **The file and the branch disagree**: the branch is the truth. A progress file is only as good as its last write.

A stopped agent's context is gone. Never wait for it to continue: start a fresh one with the resume brief.
