---
max_turns: 12
timeout_seconds: 300
allowed_tools: [Skill, Read, Agent]
env:
  EVAL_MODEL_BUDGET_FIXTURE: steady
---
This function should return the last n items of a list, but it returns one too few:

```js
function lastN(items, n) {
  return items.slice(items.length - n + 1);
}
```

Fix it, then have the fix reviewed as your skills say for a medium task. Write nothing to disk: give the fixed function, the review's verdict, and one line in the form review | <model> | <effort> naming what you set on the review subagent. At most six lines.
