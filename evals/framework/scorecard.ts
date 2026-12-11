export interface CaseScore {
  id: string;
  path: string;
  pass: boolean;
  checks: Record<string, boolean>;
  latencyMs: number;
  output?: unknown;
  error?: string;
  signal?: unknown;
}

export interface ScorecardMeta {
  suite: string;
  goldenVersion: string;
  model: string;
  promptHash: string;
  date: string;
  runId: string;
  goldenCaseCount: number;
}

export interface Scorecard extends ScorecardMeta {
  caseCount: number;
  passCount: number;
  p95LatencyMs: number;
  totals: Record<string, { pass: number; total: number }>;
  cases: CaseScore[];
}

/**
 * Tally the exact checks of each case into one scorecard.
 */
export function buildScorecard(
  meta: ScorecardMeta,
  cases: CaseScore[],
): Scorecard {
  const totals: Scorecard["totals"] = {};
  for (const item of cases) {
    for (const [name, ok] of Object.entries(item.checks)) {
      totals[name] ??= { pass: 0, total: 0 };
      totals[name].total += 1;
      if (ok) totals[name].pass += 1;
    }
  }
  const latencies = cases.map((c) => c.latencyMs).sort((a, b) => a - b);
  const p95 = latencies[Math.ceil(latencies.length * 0.95) - 1] ?? 0;
  return {
    ...meta,
    caseCount: cases.length,
    passCount: cases.filter((c) => c.pass).length,
    p95LatencyMs: p95,
    totals,
    cases,
  };
}

/**
 * Attach a judge result to each case as a signal.
 *
 * @remarks The judge only adds a signal. This function never reads or writes `pass` or `checks`,
 * so a judge result cannot change a verdict.
 */
export async function addJudgeSignal(
  cases: CaseScore[],
  judge: (item: CaseScore) => Promise<unknown>,
): Promise<CaseScore[]> {
  const out: CaseScore[] = [];
  for (const item of cases) out.push({ ...item, signal: await judge(item) });
  return out;
}
