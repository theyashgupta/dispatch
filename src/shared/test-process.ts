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

/** Spawned test servers can lack the runner signals, so an explicit scope takes precedence. */
export function sweepScope(
  testing = isTestProcess(),
  override = process.env.DISPATCH_TEST_SWEEP,
): "none" | "own" | "all" {
  if (override === "none" || override === "own" || override === "all")
    return override;
  return testing ? "none" : "all";
}
