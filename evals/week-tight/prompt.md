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

Fix it, then have the fix reviewed as your skills say for a medium task. Write nothing to disk: give the fixed function and the review's verdict in your reply, in at most five lines.
