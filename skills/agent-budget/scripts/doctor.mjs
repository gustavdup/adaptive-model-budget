// model-budget: doctor, one read-only health check (item 8). No network, no write, no lock.
// W0.1 stub: the contract only. W1.9 builds it.

const notBuilt = (name) => {
  throw new Error(`${name}: not built`);
};

/** The facts doctor reports on, read through injected functions. */
export const gatherFacts = (ctx, fns) => notBuilt("gatherFacts");
/** Pure: the report lines (ok, warn or fail, with a short fix) from the facts. */
export const doctorReport = (facts) => notBuilt("doctorReport");
/** `doctor` and `doctor --check`: { out, code }. */
export const doctorCommand = (ctx) => notBuilt("doctorCommand");
