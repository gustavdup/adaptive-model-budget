# Fan-out and checkpoints

Detail for the agent-budget skill: how to split work over parallel subagents, and the brief blocks that let any of them resume after a stop.

## Sizing a fan-out

1. **Slots.** Never have more of your own subagents running at once than the smaller of:
   - N from the line's "Parallel agents: up to N." sentence, less your own subagents still running (background ones included). Without the sentence on the hook's line: one at a time.
   - The number of independent tasks whose files do not overlap.
2. **Batch small tasks.** Small tasks on related files go to one agent, not one agent each.
3. **One owner per shared file.** Write each agent's own files into its brief. A file two tasks need belongs to one of them. The other writes what it needs into its notes file, as a request to the owner.
4. **Contracts first.** Fix shared names, interfaces and file shapes first. Then the wide wave. Then a narrow integration wave works through the requests in the notes files.
5. **Tests.** Inside an agent, only the tests for its own files. The full suite once, at integration.
6. **Other kinds of agent.** N is for build agents. A kind that costs twice as much per `cost`: half as many. Never more than N. When `cost` is off or has too few samples, use N.
7. **Other sessions.** The `fanout` cap is shared by every Claude Code session on this machine. Their agents are already taken off N.
8. **Bringing the work back.** As the user's task allows. Without the user's say to commit, apply it uncommitted. Never merge into the default branch, never push.

## Who gets the checkpoint contract

- Every build agent of a large task.
- Every agent in a fan-out of three or more.
- Any agent likely to run for more than about 10 minutes.

Never review, final check or search agents, even inside a large fan-out: the exclusion wins. Only agents given the brief block keep a progress file or are ever resumed. Every other brief gets the one Budget pause line from the skill instead.

## Before you spawn

1. Run `progress-dir` once. It prints the absolute checkpoint folder: `<repo root>/.session/agents/` in a git repo, or a folder under `~/.config/model-budget/progress/` outside one. That is `<folder>`.
2. Pick this session's tag once, for example the clock time of the first brief (`s1405`), and use it in every header. That is `<tag>`. With session records on, write the tag into `RESUME.md`, so it survives a compaction.
3. Give each agent a short id that no file in the folder uses yet, for example `api-1`. That is `<id>`.
4. Decide the agent's tree. Prefer worktree isolation when the Agent tool offers it. Note the exact path and branch.
5. Write `<folder>/<id>-progress.md` yourself, with the header from the skill. If the brief is long, save it too, as `<folder>/<id>-brief.md`, and add a line `brief file: <path>`. A new session can resume from the header and that file alone.

## The blocks

The progress file header, the brief block, the one line for every other brief and the resume brief are in the skill itself, under "Brief blocks". Copy them from there word for word. Fill in only the slots it names.

## Reading a progress file

- **Last non-empty line `DONE …`:** finished.
- **Last line `STOPPED: …`:** closed. Never resumed. If the reason needs a decision, tell the user.
- **`PAUSED next: …`, or no end line:** unfinished. Resume it as the skill's "Resume paused work" says.
- **Changed more than 7 days ago:** leave it and do not mention it.
- **The agent reported a refused write:** the file is behind. Write the lines from its report into it yourself before you resume it.
- **The file and the branch disagree:** the branch is the truth.

To close a checkpoint that will not be resumed, append `STOPPED: <reason>` as the last line. The user can do the same by hand.
