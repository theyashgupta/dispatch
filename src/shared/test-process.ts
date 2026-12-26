/**
 * Tell if this process runs tests, so it must never resolve the live data folder.
 *
 * @remarks A runner child has `NODE_TEST_CONTEXT`, the runner in one process has the test flag in
 * execArgv, and a test file run directly has a `*.test.*` entry. The first signal alone missed the
 * other two and let a test write the live database.
 */
export function isTestProcess(): boolean {
  return (
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.execArgv.includes("--test") ||
    /\.test\.[cm]?[jt]sx?$/.test(process.argv[1] ?? "")
  );
}

function validScope(
  value: string | undefined,
): value is "none" | "own" | "all" {
  return value === "none" || value === "own" || value === "all";
}

export function sweepOverrideWarning(
  testing: boolean,
  override: string | undefined,
): string | null {
  if (testing || !validScope(override)) return null;
  const effects = {
    none: "sweeps off",
    own: "sweep only this instance",
    all: "sweep every Dispatch ttyd and tunnel in scope (this instance and legacy processes)",
  };
  return `DISPATCH_TEST_SWEEP=${override}: ${effects[override]}`;
}

/** Spawned test servers can lack the runner signals, so an explicit scope takes precedence. */
export function sweepScope(
  testing = isTestProcess(),
  override = process.env.DISPATCH_TEST_SWEEP,
): "none" | "own" | "all" {
  if (validScope(override)) return override;
  return testing ? "none" : "all";
}
