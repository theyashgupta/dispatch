import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("plain chat delegates queue actions and timeline to the shared chat", () => {
  const source = readFileSync(
    new URL("./ChatContainer.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /queue\.mutate|queueTimeline\(|useRemovedCopies\(/,
  );
  assert.match(source, /<QueuedMessages \{\.\.\.queueProps\}/);
});
