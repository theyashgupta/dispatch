export interface CaseRun<TOutput> {
  id: string;
  output?: TOutput;
  error?: string;
  latencyMs: number;
}

const OUTPUT_TAIL = 500;

/**
 * The error message, the exit code and output tails of a CLI error, and each `cause` below it.
 *
 * @remarks The `run` error of `exec.ts` has a message with only the command line. The reason
 * for a failed call is in its `stderr` or `stdout`.
 */
export function describeError(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null && parts.length < 5) {
    if (!(current instanceof Error)) {
      parts.push(
        typeof current === "string" ? current : JSON.stringify(current),
      );
      break;
    }
    const extra = current as Error & {
      code?: string | number;
      stderr?: unknown;
      stdout?: unknown;
    };
    const details = [current.message];
    if (extra.code !== undefined) details.push(`code ${String(extra.code)}`);
    for (const name of ["stderr", "stdout"] as const) {
      const text = extra[name];
      if (typeof text === "string" && text.trim() !== "") {
        details.push(`${name}: ${text.trim().slice(-OUTPUT_TAIL)}`);
      }
    }
    parts.push(details.join(" | "));
    current = current.cause;
  }
  return parts.join(" <- ");
}

/**
 * Run each case through `execute` on a fixed worker pool and return the runs in case order.
 *
 * @remarks An error becomes a failed case, so one failed call does not stop the run.
 */
export async function runCases<TCase extends { id: string }, TOutput>(
  cases: readonly TCase[],
  execute: (item: TCase) => Promise<TOutput>,
  concurrency = 4,
): Promise<CaseRun<TOutput>[]> {
  const runs: CaseRun<TOutput>[] = Array.from({ length: cases.length });
  let next = 0;
  async function worker(): Promise<void> {
    while (next < cases.length) {
      const index = next;
      next += 1;
      const item = cases[index];
      const start = performance.now();
      try {
        const output = await execute(item);
        runs[index] = {
          id: item.id,
          output,
          latencyMs: Math.round(performance.now() - start),
        };
      } catch (error) {
        runs[index] = {
          id: item.id,
          error: describeError(error),
          latencyMs: Math.round(performance.now() - start),
        };
      }
    }
  }
  const workers = Math.max(1, Math.min(concurrency, cases.length));
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return runs;
}
