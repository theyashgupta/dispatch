const heavyChecks = new Set(["typecheck", "lint:typed", "check", "test"]);

export function cardCheckGate(env) {
  if (
    !env.DISPATCH_CARD_ID ||
    !heavyChecks.has(env.npm_lifecycle_event) ||
    env.DISPATCH_ALLOW_HEAVY_CHECKS === "1" ||
    env.CI === "true"
  ) {
    return null;
  }
  return [
    "A card session does not run heavy checks. GitHub CI runs them.",
    "See docs/standards/card-checks.md.",
    "Run npm run check:light and npm run test:file -- <file>.",
  ].join("\n");
}
