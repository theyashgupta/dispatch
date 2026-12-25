import assert from "node:assert/strict";
import { test } from "node:test";
import { runFailureCopy } from "./run-failure.js";

test("a missing workspace names the agent on the Run button", () => {
  for (const label of ["Claude", "Codex", "Helper"]) {
    assert.equal(
      runFailureCopy(new Error("workspace-missing"), label),
      `The folder of this card does not exist. Restore the folder, then press Run ${label}.`,
    );
  }
});

test("other errors keep their message and non-errors keep the fallback", () => {
  for (const message of ["workspace-missing: details", "card-paused", ""]) {
    assert.equal(runFailureCopy(new Error(message), "Claude"), message);
  }
  assert.equal(runFailureCopy(null, "Claude"), "Could not run agent.");
});
