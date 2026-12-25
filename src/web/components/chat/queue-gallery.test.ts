import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("card and review gallery examples put the shared queue in session notes", () => {
  const source = readFileSync(
    new URL("../../gallery-main.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /#queue-card-/);
  assert.match(source, /#queue-review-/);
  assert.match(
    source,
    /function SessionQueueGallery[\s\S]*notes=\{[\s\S]*<QueuedMessages/,
  );
});
