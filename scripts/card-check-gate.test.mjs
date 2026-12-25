import assert from "node:assert/strict";
import { test } from "node:test";
import { cardCheckGate } from "./card-check-gate.mjs";

const cases = [
  ["LOCAL-1", "typecheck", undefined, undefined, "run", "ship"],
  ["LOCAL-1", "lint:typed", undefined, undefined, "run", "ship"],
  ["LOCAL-1", "check", undefined, undefined, "run", "ship"],
  ["LOCAL-1", "test", undefined, undefined, "run", "ship"],
  ["LOCAL-1", "check", undefined, undefined, "refuse", "loop"],
  ["LOCAL-1", "typecheck", undefined, undefined, "refuse"],
  ["LOCAL-1", "lint:typed", undefined, undefined, "refuse"],
  ["LOCAL-1", "check", undefined, undefined, "refuse"],
  ["LOCAL-1", "test", undefined, undefined, "refuse"],
  ["LOCAL-1", "check", "true", "1", "refuse"],
  ["LOCAL-1", "test:file", undefined, undefined, "run"],
  ["LOCAL-1", "lint", undefined, undefined, "run"],
  ["LOCAL-1", "check:light", undefined, undefined, "run"],
  ["LOCAL-1", "lint:eslint-rest", undefined, undefined, "run"],
  [undefined, "check", undefined, undefined, "run"],
  ["", "test", undefined, undefined, "run"],
  ["LOCAL-1", "check", "1", undefined, "run"],
  ["LOCAL-1", "typecheck", undefined, "true", "run"],
  ["LOCAL-1", "lint:typed", undefined, "true", "run"],
  ["LOCAL-1", "check", undefined, "true", "run"],
  ["LOCAL-1", "test", undefined, "true", "run"],
];

for (const [card, script, override, ci, expected, checkClass] of cases) {
  const context = `card=${card} override=${override} CI=${ci}`;
  const name = `${expected} ${script} with ${context} class=${checkClass}`;
  test(name, () => {
    const message = cardCheckGate({
      DISPATCH_CARD_ID: card,
      DISPATCH_CHECK_CLASS: checkClass,
      npm_lifecycle_event: script,
      DISPATCH_ALLOW_HEAVY_CHECKS: override,
      CI: ci,
    });
    if (expected === "run") {
      assert.equal(message, null);
      return;
    }
    assert.match(message, /card session does not run heavy checks/);
    assert.match(message, /GitHub CI runs them/);
    assert.match(message, /DISPATCH_CHECK_CLASS=ship/);
    assert.match(message, /docs\/standards\/card-checks\.md/);
    assert.match(message, /npm run check:light/);
    assert.match(message, /npm run test:file -- <file>/);
  });
}
