import type { Scorecard } from "./scorecard.js";

export interface GateResult {
  verdict: "PASS" | "FAIL" | "INVALID";
  lines: string[];
}

/**
 * Compare a candidate run with the baseline. FAIL when an exact check passes on fewer cases.
 *
 * @remarks Only the cases in both runs count, so a run on some paths is a fair slice. A model
 * or prompt change is the change under test, so the gate reports it and does not reject it.
 */
export function compareScorecards(
  baseline: Scorecard,
  candidate: Scorecard,
): GateResult {
  if (baseline.suite !== candidate.suite) {
    return {
      verdict: "INVALID",
      lines: [`suite ${candidate.suite} is not ${baseline.suite}`],
    };
  }
  if (baseline.goldenVersion !== candidate.goldenVersion) {
    return {
      verdict: "INVALID",
      lines: [
        `golden version ${candidate.goldenVersion} is not ${baseline.goldenVersion}. Make a new baseline for the new golden version.`,
      ],
    };
  }
  const base = new Map(baseline.cases.map((c) => [c.id, c]));
  const common = candidate.cases.filter((c) => base.has(c.id));
  if (common.length === 0) {
    return { verdict: "INVALID", lines: ["no case is in both runs"] };
  }
  const lines = [
    `model ${baseline.model} -> ${candidate.model}`,
    `prompt ${baseline.promptHash} -> ${candidate.promptHash}`,
    `cases compared: ${common.length}`,
  ];
  let failed = false;
  const names = new Set(common.flatMap((c) => Object.keys(c.checks)));
  for (const name of [...names].sort()) {
    let before = 0;
    let after = 0;
    for (const c of common) {
      if (base.get(c.id)?.checks[name] === true) before += 1;
      if (c.checks[name] === true) after += 1;
    }
    const worse = after < before;
    if (worse) failed = true;
    lines.push(`${worse ? "WORSE" : "ok"} ${name}: ${before} -> ${after}`);
  }
  for (const c of common) {
    const was = base.get(c.id)?.pass === true;
    if (was && !c.pass) lines.push(`case now fails: ${c.id}`);
    if (!was && c.pass) lines.push(`case now passes: ${c.id}`);
  }
  return { verdict: failed ? "FAIL" : "PASS", lines };
}
