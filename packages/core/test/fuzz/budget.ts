/**
 * Time budget of `pnpm test:fuzz`, in seconds per property: `FUZZ_SECONDS=600 pnpm test:fuzz`.
 * Short by default for pull requests; the scheduled CI run passes a long budget.
 */
export const FUZZ_MS = Number(process.env.FUZZ_SECONDS ?? "5") * 1000;

/** fast-check parameters that run until the budget is spent. */
export const budget = {
  numRuns: Number.MAX_SAFE_INTEGER,
  interruptAfterTimeLimit: FUZZ_MS,
  markInterruptAsFailure: false,
} as const;
