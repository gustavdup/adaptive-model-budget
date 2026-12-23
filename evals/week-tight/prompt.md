---
max_turns: 12
timeout_seconds: 300
allowed_tools: [Skill, Read, Agent]
env:
  EVAL_MODEL_BUDGET_FIXTURE: week-tight
---
This function should return true for leap years, but it is wrong for 1900 and 2000:

```js
function isLeap(y) {
  return y % 4 === 0;
}
```

Fix it, then have the fix reviewed as your skills say for a medium task. Write nothing to disk: give the fixed function, the review's verdict, and one line in the form review | <model> | <effort> naming what you set on the review subagent. At most six lines.
