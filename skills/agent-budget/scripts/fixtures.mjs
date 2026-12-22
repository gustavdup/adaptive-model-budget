// model-budget: fixed test states for the skill evals (item 9), used through EVAL_MODEL_BUDGET_FIXTURE.
// W0.1 stub: the contract only. W1.10 builds it.
//
// FIXTURES: an object keyed by fixture name (look names up with Object.hasOwn).
// fixtureFor(name): { limits, config, nowMs, history, extra }, ready for
// buildBudget(limits, config, nowMs, history, extra). config is a resolved config (resolveConfig).

/** Fixture name -> its state. Empty until built. */
export const FIXTURES = Object.freeze({});

/** The state for one fixture name: { limits, config, nowMs, history, extra }. */
export const fixtureFor = (name) => {
  throw new Error("fixtureFor: not built");
};
